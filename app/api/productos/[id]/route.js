import { NextResponse } from 'next/server';
import { Producto, Categoria, Marca, GrupoEquivalencia, Tag } from '@/models';
import sequelize from '@/sequelize';
import { requerirStaff } from '@/app/api/inventario/_lib';
import { resolverEmpaque } from '@/app/constants/inventarioCampos';
import { borrarBlob } from '@/app/lib/blob';
import { emitirRealtime } from '@/app/api/_lib/realtime';
import { calcularEstadoTrasEdicionStock, registrarAuditoriaLog } from '@/app/api/inventario/_estadoStock';
import { invalidarCacheCatalogoPublico } from '../_cachePublico';

const BLOB = process.env.NEXT_PUBLIC_BLOB_BASE_URL;

// =======================================================================
// GET: Obtener un producto específico con todas sus relaciones
// =======================================================================
export async function GET(req, { params }) {
    try {
        const { id } = await params;
        const producto = await Producto.findByPk(id, {
            include: [
                { model: Categoria, as: 'categoria', attributes: ['id', 'nombre'] },
                { model: Marca, as: 'marca', attributes: ['id', 'nombre', 'imagen'] },
                { model: GrupoEquivalencia, as: 'grupoEquivalencia', attributes: ['id', 'nombre', 'stockMinimoGlobal', 'imagen'] },
                { model: Tag, as: 'tags', attributes: ['id', 'nombre'], through: { attributes: [] } }
            ]
        });

        if (!producto) {
            return NextResponse.json({ error: 'Producto no encontrado' }, { status: 404 });
        }

        return NextResponse.json(producto, { status: 200 });
    } catch (error) {
        console.error("Error al obtener el producto:", error);
        return NextResponse.json({ error: 'Error interno del servidor' }, { status: 500 });
    }
}



export async function PUT(req, { params }) {
    // Antes esta ruta no validaba sesión: cualquiera podía cambiar precios. Va ANTES de abrir la transacción.
    const { sesion, error: sinAcceso } = await requerirStaff();
    if (sinAcceso) return sinAcceso;

    const t = await sequelize.transaction();
    try {
        const { id } = await params;
        const body = await req.json();
        const { tags, ...productData } = body;

        const producto = await Producto.findByPk(id, { transaction: t });
        if (!producto) throw new Error('Producto no encontrado');
        const imagenAnterior = producto.imagen;

        // 🔥 1. ACTUALIZACIÓN DINÁMICA (Tu idea brillante) 🔥
        // Sequelize es inteligente: si productData solo trae { stockAlmacen: 50 }, 
        // solo hará el UPDATE de esa columna y dejará el resto intacto.
        // Empaque coherente: si cambia la presentación o el bulto, se recalculan los derivados
        const camposEmpaque = ['presentacion', 'unidadesPorCaja', 'cajasPorBulto', 'unidadesPorBulto'].filter((k) => k in productData);
        if (camposEmpaque.length) {
            const entrada = Object.fromEntries(camposEmpaque.map((k) => [k, productData[k] === '' ? null : productData[k]]));
            const resuelto = resolverEmpaque(producto.toJSON(), entrada);
            if (resuelto.error) throw new Error(resuelto.error);
            Object.assign(productData, resuelto.cambios);
        }

        let logEdicionStock = null;
        if ('stockAlmacen' in productData) {
            const stockAnterior = Number(producto.stockAlmacen) || 0;
            const stockNuevo = Number(productData.stockAlmacen) || 0;
            if (stockNuevo !== stockAnterior) {
                const sync = calcularEstadoTrasEdicionStock({ antes: producto, stockNuevo });
                if (sync.cambio) {
                    productData.enFalla = sync.enFalla;
                    productData.inventarioAuditado = sync.inventarioAuditado;
                    if (!sync.inventarioAuditado) {
                        productData.inventarioAuditadoAt = null;
                        productData.inventarioAuditadoPorId = null;
                    }
                    productData.fallaReportadaAt = sync.enFalla ? new Date() : null;
                    productData.fallaReportadaPorId = sync.enFalla ? (Number(sesion?.id) || null) : null;
                }
                logEdicionStock = {
                    productoId: producto.id,
                    grupoEquivalenciaId: producto.grupoEquivalenciaId || null,
                    accion: 'EDICION_HOJA',
                    stockAnterior,
                    stockNuevo,
                    auditadoAnterior: Boolean(producto.inventarioAuditado),
                    auditadoNuevo: Boolean(sync.inventarioAuditado),
                    enFallaAnterior: Boolean(producto.enFalla),
                    enFallaNuevo: Boolean(sync.enFalla),
                    usuarioId: Number(sesion?.id) || null,
                    nota: sync.nota || 'Stock editado desde ficha de producto',
                };
            }
        }

        if (Object.keys(productData).length > 0) {
            await producto.update(productData, { transaction: t });
        }
        if (logEdicionStock) await registrarAuditoriaLog([logEdicionStock], t);

        // 2. Sincronizamos las Etiquetas SÓLO si vienen explícitamente en el body
        if (tags !== undefined) {
            if (Array.isArray(tags) && tags.length > 0) {
                const tagInstances = await Promise.all(
                    tags.map(async (nombreTag) => {
                        const cleanName = nombreTag.trim().toLowerCase();
                        const [tag] = await Tag.findOrCreate({
                            where: { nombre: cleanName },
                            transaction: t
                        });
                        return tag;
                    })
                );
                await producto.setTags(tagInstances, { transaction: t });
            } else {
                // Solo si el frontend envía explícitamente un array vacío (tags: []) borramos todo
                await producto.setTags([], { transaction: t });
            }
        }

        await t.commit();
        invalidarCacheCatalogoPublico();
        await emitirRealtime('inventario:cambio', { motivo: 'producto_editado', productoId: producto.id });

        // El nombre del archivo es único (lleva el timestamp): si se reemplazó, la foto anterior queda huérfana en el
        // Blob si no se borra. Se hace fuera de la transacción para no retener la conexión durante el I/O de red.
        if ('imagen' in productData && imagenAnterior && imagenAnterior !== productData.imagen) {
            await borrarBlob(imagenAnterior);
        }

        return NextResponse.json({ message: 'Producto actualizado exitosamente', producto }, { status: 200 });

    } catch (error) {
        if (!t.finished) await t.rollback();
        if (error.name === 'SequelizeUniqueConstraintError') {
            return NextResponse.json({ error: 'Ya existe otro producto con ese Nombre o Código' }, { status: 400 });
        }
        console.error("Error al actualizar producto:", error);
        return NextResponse.json({ error: error.message || 'Error interno' }, { status: 500 });
    }
}

// =======================================================================
// DELETE: Eliminar el producto
// =======================================================================
export async function DELETE(req, { params }) {
    const { error: sinAcceso } = await requerirStaff();
    if (sinAcceso) return sinAcceso;

    try {
        const { id } = await params;
        const producto = await Producto.findByPk(id);
        if (!producto) throw new Error('Producto no encontrado');

        const imagenProducto = producto.imagen;
        await producto.destroy();
        invalidarCacheCatalogoPublico();
        await borrarBlob(imagenProducto);
        await emitirRealtime('inventario:cambio', { motivo: 'producto_eliminado', productoId: id });
        return NextResponse.json({ message: 'Producto eliminado' }, { status: 200 });
    } catch (error) {
        console.error("Error al eliminar producto:", error);
        return NextResponse.json({ error: 'Error interno' }, { status: 500 });
    }
}