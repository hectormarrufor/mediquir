import { after, NextResponse } from 'next/server';
import db, { PagoSms } from '@/models/index';
const { 
    sequelize, Venta, VentaDetalle, Producto, SalidaInventario, 
    MovimientoFinanciero, CategoriaFinanciera, Cliente, Marca, 
    Correlativo, Abono, CuentaPorCobrar, User, Empleado, GrupoEquivalencia, NotaFiscal
} = db;

import { aBolivares, aDolares } from '@/app/constants/facturacion';
import { rolDe } from '@/app/constants/roles';
import { requerirStaff } from '../../inventario/_lib';
import { crearYNotificar, notificarCabezas, notificarUsuario } from '@/app/handlers/notificar';
import { RetencionIva } from '@/models';
import { faltantesDeEmpaque, reiniciarEmpaque } from '../_empaque';
import { borrarFotosSobrantes } from '../_fotosEmpaque';
import { Op } from 'sequelize';
import { subirBlob } from '@/app/lib/blob';
import { registrarAbono, asegurarCuentaContado, ErrorAbono } from '../../_lib/abonos';
import { recalcularCobro, declararRetencion, MARCA_CIERRE } from '../../_lib/retencionesVenta';
import { eliminarVenta, borrarArchivosDeVenta } from '../_eliminar';
import { puedeCorregirFacturas } from '../../_lib/corregirFactura';
import { estaPorAprobar, puedeAprobar } from '../../_lib/aprobacion';
import { convertirAFactura, convertirNotaEntregaAFactura, ErrorConversion } from '../../_lib/convertirFactura';
import { tasaVigente, tasaDelDia } from '../../_lib/tasaBcv';
import { avisarCliente } from '../../_lib/avisosCliente';
import { confirmarPagoManual, cancelarPedidoTienda, asentarCobroTienda, ErrorPagoTienda } from '../../_lib/pagoTienda';
import { fechaCaracas, desdeInputFechaHora } from '@/app/constants/hora';
import { numerosAnteriores } from '@/app/constants/documentosAnteriores';
import { guardarChoferFrecuente } from '../choferes/route';
import { asegurarColumnasEmpaqueNotas, analizarEmpaqueConNotas, registrarSnapshotEmpaque } from '../../_lib/empaqueNotas';
import { marcarDiferencialPendiente } from '../../_lib/diferencialPendiente';
import { emitirRealtime } from '../../_lib/realtime';
import { normalizarAgenciaEnvio } from '@/app/constants/agencias';
import { estaEnFalla } from '@/app/constants/estadoInventario';
import { aplicarDescuentoVentaProducto, registrarAuditoriaLog } from '@/app/api/inventario/_estadoStock';
import { invalidarCacheCatalogoPublico } from '@/app/api/productos/_cachePublico';

// Error de reglas de logística (permisos, estados) con su código HTTP
class ErrorLogistica extends Error {
    constructor(mensaje, status = 400) { super(mensaje); this.status = status; }
}

// El vendedor solo toma empaques libres, firma sus tareas, asigna agencia o marca entregas; asignar a terceros y cobrar es de administración
const ACCIONES_VENDEDOR = ['TOMAR_EMPAQUE', 'FIRMAR_EMPAQUE', 'ACTUALIZAR_BULTOS', 'FIRMAR_ETIQUETADO', 'DATOS_ENVIO', 'ENTREGAR_CHOFER', 'DESPACHAR'];

// Descuenta el stock y deja las salidas como "Empacada". Solo las ventas que requieren empaque (pickup o chofer) descuentan aquí:
// las entregas en el momento (sitio) y las ventas web (ONLINE) ya descontaron al venderse.
async function ejecutarEmpaque(venta, t, empacadorId, analisis = null) {
    const cambioPorDet = new Map((analisis?.cambios || []).map((c) => [c.detalleId, c]));
    const logsAuditoria = [];

    if (venta.tipoVenta !== 'ONLINE' && venta.tipoEntrega !== 'sitio') {
        const empaqueItems = await db.VentaEmpaqueItem.findAll({ where: { ventaId: venta.id }, transaction: t });
        const empaquePorDet = new Map(empaqueItems.map((ei) => [ei.ventaDetalleId, ei]));
        const cantPorProducto = new Map();
        const repartoPorDetalle = new Map();

        // Precarga de hermanos para ítems "cualquierMarca" sin reparto explícito (atajo de administración EMPACAR)
        const gruposSinReparto = [...new Set(
            venta.detalles
                .filter((d) => !d.isFicticio && d.afectaInventario !== false && d.cualquierMarca && d.grupoEquivalenciaId && !empaquePorDet.get(d.id)?.repartoMarcas?.length)
                .map((d) => Number(d.grupoEquivalenciaId))
        )];
        const hermanosPorGrupo = new Map();
        if (gruposSinReparto.length) {
            const hRows = await Producto.findAll({
                where: { grupoEquivalenciaId: gruposSinReparto },
                transaction: t,
                lock: t.LOCK.UPDATE,
            });
            for (const h of hRows) {
                if (!hermanosPorGrupo.has(h.grupoEquivalenciaId)) hermanosPorGrupo.set(h.grupoEquivalenciaId, []);
                hermanosPorGrupo.get(h.grupoEquivalenciaId).push(h);
            }
        }

        const conseguidoAfuera = venta.revisionStock === 'RESUELTA';
        const sumar = (pid, c) => {
            if (!pid || c <= 0) return;
            cantPorProducto.set(Number(pid), (cantPorProducto.get(Number(pid)) || 0) + Number(c));
        };

        for (const item of venta.detalles) {
            if (item.isFicticio || item.afectaInventario === false || !item.productoId) continue;
            const cantEfectiva = cambioPorDet.has(item.id) ? cambioPorDet.get(item.id).restante : Number(item.cantidad);
            if (cantEfectiva <= 0) continue;

            if (item.cualquierMarca && item.grupoEquivalenciaId) {
                const rep = empaquePorDet.get(item.id)?.repartoMarcas;
                if (Array.isArray(rep) && rep.length > 0) {
                    const repLimpio = rep.map((r) => ({ productoId: Number(r.productoId), cantidad: Number(r.cantidad) || 0 })).filter((r) => r.productoId > 0 && r.cantidad > 0);
                    repartoPorDetalle.set(item.id, repLimpio);
                    for (const r of repLimpio) sumar(r.productoId, r.cantidad);
                    continue;
                }
                // Reparto automático si se empacó con atajo directo de administración
                const disponibles = (hermanosPorGrupo.get(Number(item.grupoEquivalenciaId)) || []).filter((h) => !estaEnFalla(h));
                if (!disponibles.length) {
                    if (conseguidoAfuera) { sumar(item.productoId, cantEfectiva); continue; }
                    throw new ErrorLogistica('Todas las marcas de este grupo están en falla (stock 0)', 409);
                }
                let restante = cantEfectiva;
                const asignado = [];
                const auditados = disponibles.filter((h) => h.inventarioAuditado).sort((a, b) => (Number(b.stockAlmacen) || 0) - (Number(a.stockAlmacen) || 0));
                const pendientes = disponibles.filter((h) => !h.inventarioAuditado);
                for (const h of auditados) {
                    if (restante <= 0) break;
                    const yaReservado = cantPorProducto.get(h.id) || 0;
                    const libre = Math.max(0, (Number(h.stockAlmacen) || 0) - yaReservado);
                    const tomar = Math.min(restante, libre);
                    if (tomar > 0) { asignado.push({ productoId: h.id, cantidad: tomar }); sumar(h.id, tomar); restante -= tomar; }
                }
                if (restante > 0 && pendientes.length > 0) {
                    asignado.push({ productoId: pendientes[0].id, cantidad: restante });
                    sumar(pendientes[0].id, restante);
                    restante = 0;
                }
                if (restante > 0) {
                    if (!conseguidoAfuera) {
                        throw new ErrorLogistica(`Sin existencia suficiente en el grupo (faltan ${restante} unidades)`, 409);
                    }
                    asignado.push({ productoId: disponibles[0].id, cantidad: restante });
                    sumar(disponibles[0].id, restante);
                }
                repartoPorDetalle.set(item.id, asignado);
                continue;
            }

            sumar(item.productoId, cantEfectiva);
        }

        if (cantPorProducto.size > 0) {
            const productos = await Producto.findAll({
                where: { id: [...cantPorProducto.keys()] },
                transaction: t,
                lock: t.LOCK.UPDATE,
            });
            const prodMap = new Map(productos.map((p) => [p.id, p]));
            const guardados = [];

            for (const [productoId, cantTotal] of cantPorProducto.entries()) {
                const productoDB = prodMap.get(productoId);
                if (!productoDB) continue;
                const resDesc = aplicarDescuentoVentaProducto({
                    producto: productoDB,
                    cantidad: cantTotal,
                    permitirParcial: conseguidoAfuera,
                    nota: `Agotado al empacar ${venta.numeroDocumento}`,
                    usuarioId: Number(empacadorId) || null,
                });
                if (!resDesc.ok) throw new ErrorLogistica(resDesc.error, 409);
                if (resDesc.log) logsAuditoria.push(resDesc.log);
                guardados.push(productoDB.save({ transaction: t }));
            }
            if (guardados.length) await Promise.all(guardados);
            if (logsAuditoria.length) await registrarAuditoriaLog(logsAuditoria, t);

            // Actualiza SalidasInventario para renglones repartidos entre marcas reales del grupo
            for (const item of venta.detalles) {
                const rep = repartoPorDetalle.get(item.id);
                if (!rep || !rep.length) continue;
                const existente = await SalidaInventario.findOne({
                    where: { ventaId: venta.id, productoId: item.productoId, estado: 'Pendiente' },
                    transaction: t,
                });
                const primero = rep[0];
                const p0 = prodMap.get(primero.productoId);
                if (existente) {
                    await existente.update({
                        productoId: primero.productoId,
                        cantidad: primero.cantidad,
                        costoAlMomento: Number(p0?.costoUsd) || 0,
                        estado: 'Empacada',
                        despachadoPorId: Number(empacadorId) || null,
                        justificacion: `Pedido B2B ${venta.numeroDocumento} (marca elegida al empacar)`,
                    }, { transaction: t });
                } else {
                    await SalidaInventario.create({
                        ventaId: venta.id, productoId: primero.productoId, cantidad: primero.cantidad,
                        costoAlMomento: Number(p0?.costoUsd) || 0, estado: 'Empacada',
                        despachadoPorId: Number(empacadorId) || null, solicitadoPorId: venta.vendedorId || null,
                        justificacion: `Pedido B2B ${venta.numeroDocumento} (marca elegida al empacar)`,
                    }, { transaction: t });
                }
                for (let idx = 1; idx < rep.length; idx++) {
                    const r = rep[idx];
                    const pr = prodMap.get(r.productoId);
                    await SalidaInventario.create({
                        ventaId: venta.id, productoId: r.productoId, cantidad: r.cantidad,
                        costoAlMomento: Number(pr?.costoUsd) || 0, estado: 'Empacada',
                        despachadoPorId: Number(empacadorId) || null, solicitadoPorId: venta.vendedorId || null,
                        justificacion: `Pedido B2B ${venta.numeroDocumento} (reparto grupo al empacar)`,
                    }, { transaction: t });
                }
            }
        }
    }
    await SalidaInventario.update(
        { estado: 'Empacada', despachadoPorId: Number(empacadorId) || null },
        { where: { ventaId: venta.id, estado: { [Op.ne]: 'Cancelada' } }, transaction: t }
    );
}

// Usuarios que pueden ser asignados a logística: deben existir y ser personal (no clientes)
async function validarPersonal(ids, t) {
    const unicos = [...new Set(ids.filter(Boolean).map(Number))];
    if (!unicos.length) return;
    const usuarios = await User.findAll({
        where: { id: unicos },
        attributes: ['id', 'empleadoId', 'clienteId'],
        transaction: t,
    });
    if (usuarios.length !== unicos.length || usuarios.some((u) => !u.empleadoId || u.clienteId)) {
        throw new ErrorLogistica('El empacador y el etiquetador deben ser personal de la empresa');
    }
}

// Al quedar empacado un pedido: el cliente del portal se entera y el etiquetador sabe que ya puede empezar (no puede etiquetar lo que no está empacado)
async function avisosDeEmpaque(venta) {
    try {
        if (venta.tipoVenta === 'MAYOR') await avisarCliente(venta, 'EMPACADO');
        if (venta.etiquetadorId) {
            await notificarUsuario(Number(venta.etiquetadorId), {
                title: 'Ya puedes etiquetar 🏷️', body: `El pedido ${venta.numeroDocumento} ya está empacado: etiqueta las cajas y firma.`,
                url: `/superuser/ventas/${venta.id}`, tipo: 'Info',
            });
        }
    } catch (e) {
        console.error('No se pudieron enviar los avisos del empaque:', e.message);
    }
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// ==========================================
// 🚀 GET: OBTENER DETALLE DE VENTA Y SU ENTORNO
// ==========================================
export async function GET(request, { params }) {
    const acceso = await requerirStaff();
    if (acceso.error) return acceso.error;
    try {
        await asegurarColumnasEmpaqueNotas();
        const { id } = await params;
        let whereClause = {};

        if (UUID_REGEX.test(id)) {
            whereClause.id = id;
        } else {
            whereClause.numeroDocumento = id;
        }

        const venta = await Venta.findOne({
            where: whereClause,
            include: [
                {
                    model: VentaDetalle,
                    as: 'detalles',
                    include: [
                        {
                            model: Producto,
                            as: 'producto',
                            attributes: ['nombre', 'codigo', 'imagen', 'stockAlmacen', 'porcentajeIva', 'grupoEquivalenciaId'],
                            include: [{ model: Marca, as: 'marca', attributes: ['nombre', 'imagen'] }, {model: GrupoEquivalencia, as: 'grupoEquivalencia', attributes: ['id', 'nombre', 'imagen']}]
                        },
                        {
                            model: GrupoEquivalencia,
                            as: 'grupoEquivalencia',
                            attributes: ['id', 'nombre', 'imagen'],
                            required: false,
                        },
                    ]
                },
                { model: Cliente, as: 'cliente', attributes: ['id', 'nombre', 'identificacion', 'direccion', 'telefono'] },
                { model: RetencionIva, as: 'retenciones' },
                { model: MovimientoFinanciero, as: 'movimientos',
                    include: [{ model: PagoSms, as: 'pagoSms' }]
                 },
                { model: SalidaInventario, as: 'salidasInventario' },
                { model: CuentaPorCobrar, as: 'cuentaPorCobrar' }, // 🔥 INCLUIDO PARA EL DASHBOARD
                { model: Abono, as: 'abonos' },                   // 🔥 INCLUIDO PARA EL DASHBOARD
                { 
                    model: User, 
                    as: 'vendedor', 
                    attributes: ['id', 'user'],
                    include: [{ model: Empleado, as: 'empleado', attributes: ['nombre', 'apellido'] }] 
                },
                { model: User, as: 'empacador', attributes: ['id', 'user'], include: [{ model: Empleado, as: 'empleado', attributes: ['nombre', 'apellido'] }] },
                { model: User, as: 'etiquetador', attributes: ['id', 'user'], include: [{ model: Empleado, as: 'empleado', attributes: ['nombre', 'apellido'] }] }
            ]
        });

        if (!venta) {
            return NextResponse.json({ error: 'Documento no encontrado' }, { status: 404 });
        }

        // Un vendedor solo ve lo suyo y sin datos financieros (movimientos, cuentas por cobrar, abonos, costos)
        if (rolDe(acceso.sesion) === 'vendedor') {
            const yo = Number(acceso.sesion.id);
            const esSuyo = [venta.vendedorId, venta.empacadorId, venta.etiquetadorId, venta.entregadoPorId].map(Number).includes(yo);
            const pendienteDespacho = Boolean(venta.empacadoAt) && !['Cancelado', 'Completado'].includes(venta.statusDespacho) && venta.tipoEntrega !== 'sitio';
            if (!esSuyo && !pendienteDespacho) {
                return NextResponse.json({ error: 'Documento no encontrado' }, { status: 404 });
            }
            const j = venta.toJSON();
            j.movimientos = [];
            j.cuentaPorCobrar = [];
            j.abonos = [];
            j.salidasInventario = (j.salidasInventario || []).map(({ costoAlMomento, ...resto }) => resto);
            j.aprobacionPendiente = venta.tipoDocumento === 'FACTURA' && await estaPorAprobar('VENTA', venta.id);
            j.empaqueNc = await analizarEmpaqueConNotas(venta.id);
            return NextResponse.json(j);
        }

        // Nota de entrega que pasó a factura: queda anulada en el historial y se enlaza a su(s) factura(s). Una factura puede venir de varias
        // notas ("NE-06610, NE-06614") y una nota larga puede repartirse en varias facturas
        if (venta.tipoDocumento === 'NOTA_ENTREGA' && venta.statusDespacho === 'Cancelado') {
            const num = venta.numeroDocumento;
            const facturas = await Venta.findAll({
                where: { tipoDocumento: 'FACTURA', [Op.or]: [{ numeroDocumentoAnterior: num }, { numeroDocumentoAnterior: { [Op.regexp]: `(^|, )${num.replace(/[^A-Za-z0-9-]/g, '')}(,|$)` } }] },
                attributes: ['id', 'numeroDocumento'], order: [['numeroDocumento', 'ASC']],
            });
            if (facturas.length) {
                const lista = facturas.map((f) => ({ id: f.id, numero: f.numeroDocumento }));
                return NextResponse.json({ ...venta.toJSON(), reemplazadaPor: lista[0], reemplazadaPorTodas: lista });
            }
        }
        // Vendedor externo (a comisión) de la venta: el de su línea de comisión
        const [vendedorExterno] = await sequelize.query(
            `SELECT vc.nombre, cv.porcentaje::float AS porcentaje FROM "ComisionesVenta" cv JOIN "VendedoresComision" vc ON vc.id = cv."vendedorId"
              WHERE cv."ventaId" = :v AND cv.concepto = 'FACTURA' ORDER BY cv.id LIMIT 1`,
            { replacements: { v: venta.id }, type: sequelize.QueryTypes.SELECT },
        );
        // Corregir o eliminar la factura o nota de entrega (solo usuario 1 y jolexi); si está impresa o tiene otros impedimentos, el modal lo explica
        const puedeCorregir = ['FACTURA', 'NOTA_ENTREGA'].includes(venta.tipoDocumento) && venta.statusDespacho !== 'Cancelado' && await puedeCorregirFacturas(acceso.sesion);
        // Factura de un vendedor por aprobar: no se imprime hasta que jolexi (o el usuario 1) la apruebe
        const aprobacionPendiente = venta.tipoDocumento === 'FACTURA' && await estaPorAprobar('VENTA', venta.id);
        const puedeAprobarla = aprobacionPendiente && await puedeAprobar(acceso.sesion);
        const empaqueNc = await analizarEmpaqueConNotas(venta.id);
        const ventaJson = venta.toJSON();
        const gruposIds = [...new Set((ventaJson.detalles || []).map((d) => Number(d.grupoEquivalenciaId || d.producto?.grupoEquivalenciaId)).filter(Boolean))];
        if (gruposIds.length) {
            const hermanos = await Producto.findAll({
                where: { grupoEquivalenciaId: gruposIds },
                attributes: ['grupoEquivalenciaId', 'stockAlmacen', 'enFalla', 'inventarioAuditado'],
                raw: true,
            });
            const stockPorGrupo = new Map();
            for (const h of hermanos) {
                const gid = Number(h.grupoEquivalenciaId);
                const s = estaEnFalla(h) ? 0 : (Number(h.stockAlmacen) || 0);
                stockPorGrupo.set(gid, (stockPorGrupo.get(gid) || 0) + s);
            }
            ventaJson.detalles = ventaJson.detalles.map((d) => {
                const gid = Number(d.grupoEquivalenciaId || d.producto?.grupoEquivalenciaId);
                return gid ? { ...d, stockGrupo: stockPorGrupo.get(gid) ?? 0 } : d;
            });
        }
        return NextResponse.json({ ...ventaJson, ...(vendedorExterno ? { vendedorExterno } : {}), puedeCorregir, aprobacionPendiente, puedeAprobar: puedeAprobarla, empaqueNc });
    } catch (error) {
        console.error('Error obteniendo detalle de venta:', error);
        return NextResponse.json({ error: 'Error interno del servidor', detalle: error.message }, { status: 500 });
    }
}

// ==========================================
// 📦 PUT: GESTIÓN LOGÍSTICA (EMPACAR, DESPACHAR Y ABONAR)
// ==========================================
export async function PUT(request, { params }) {
    const acceso = await requerirStaff();
    if (acceso.error) return acceso.error;
    const rol = rolDe(acceso.sesion);
    const yo = Number(acceso.sesion.id);

    await asegurarColumnasEmpaqueNotas();
    const t = await sequelize.transaction();

    try {
        const { id } = await params;
        const body = await request.json();
        let { accion, empacadorId, etiquetadorId, quienRetira, fechaHoraRetiro, costoFlete } = body;

        const venta = await Venta.findByPk(id, {
            include: [{ model: VentaDetalle, as: 'detalles' }],
            transaction: t
        });

        if (!venta) {
            await t.rollback();
            return NextResponse.json({ error: 'Venta no encontrada' }, { status: 404 });
        }

        if (rol === 'vendedor' && !ACCIONES_VENDEDOR.includes(accion)) {
            await t.rollback();
            return NextResponse.json({ error: 'Tu rol no permite realizar esta acción sobre este pedido' }, { status: 403 });
        }

        const cerrada = ['Cancelado', 'Completado'].includes(venta.statusDespacho);
        if (venta.revisionStock === 'PENDIENTE' && ['TOMAR_EMPAQUE', 'ASIGNAR', 'EMPACAR', 'FIRMAR_EMPAQUE', 'FIRMAR_ETIQUETADO', 'DESPACHAR', 'ABONAR', 'COBRAR_TIENDA'].includes(accion)) {
            throw new ErrorLogistica('Este pedido está en revisión de existencias: confírmalo (o ajústalo) antes de continuar', 409);
        }

        // Compra de la tienda con pago por verificar: no se prepara ni se despacha hasta confirmar que el dinero existe
        if (venta.verificacionPago === 'POR_VERIFICAR' && ['TOMAR_EMPAQUE', 'ASIGNAR', 'EMPACAR', 'FIRMAR_EMPAQUE', 'FIRMAR_ETIQUETADO', 'DESPACHAR', 'ABONAR', 'COBRAR_TIENDA'].includes(accion)) {
            throw new ErrorLogistica('El pago de este pedido está por verificar: confírmalo en el banco (o recházalo) antes de continuar', 409);
        }

        // Número de control de la factura (dato fiscal para el libro de ventas)
        if (accion === 'NUMERO_CONTROL') {
            if (venta.tipoDocumento !== 'FACTURA') throw new ErrorLogistica('Solo las facturas llevan número de control');
            // El control de la forma libre lo asigna el sistema al imprimir por primera vez; solo la factura de talonario trae el suyo escrito a mano
            if (!venta.facturaTalonario) throw new ErrorLogistica('El número de control se asigna solo, al imprimir la factura por primera vez', 409);
            venta.numeroControl = String(body.numeroControl || '').trim().slice(0, 30) || null;
            await venta.save({ transaction: t });
            await t.commit();
            return NextResponse.json({ success: true });
        }

        // Pago por verificar: administración lo confirmó en el banco (sin SMS) o comprobó que el pago no existe. Solo administradores.
        if (accion === 'CONFIRMAR_PAGO' || accion === 'RECHAZAR_PAGO') {
            if (rol !== 'admin') throw new ErrorLogistica('Solo un administrador puede resolver un pago por verificar', 403);
            if (venta.verificacionPago !== 'POR_VERIFICAR') throw new ErrorLogistica('Este pedido no tiene un pago por verificar', 409);
            if (accion === 'CONFIRMAR_PAGO') {
                await confirmarPagoManual({ venta, referencia: body.referencia, transaction: t });
                await t.commit();
                await emitirRealtime('ventas:cambio', { motivo: 'pago_tienda', ventaId: venta.id, afectaCxc: true });
                return NextResponse.json({ success: true, message: 'Pago confirmado: el pedido quedó pagado y el ingreso asentado' });
            }
            await cancelarPedidoTienda({ venta, estado: 'RECHAZADO', nota: String(body.nota || 'Pago no encontrado en el banco: pedido cancelado').slice(0, 300), transaction: t });
            await t.commit();
            await emitirRealtime('ventas:cambio', { motivo: 'pago_tienda_rechazado', ventaId: venta.id, afectaCxc: true });
            return NextResponse.json({ success: true, message: 'Pedido cancelado: el pago no existía y el stock volvió al inventario' });
        }

        // Recibo V- -> factura F- (el cliente la pidió después de comprar). Solo administración; la fecha de emisión es hoy
        if (accion === 'CONVERTIR_A_FACTURA') {
            if (rol !== 'admin') throw new ErrorLogistica('Solo un administrador puede convertir un recibo en factura', 403);
            // Mientras convivan los dos sistemas la factura se copia con el número, el control y la fecha que ya tiene en el sistema anterior (opcionales)
            const datosCopia = { numeroManual: body.numeroFactura || null, numeroControl: body.numeroControl || null, fecha: body.fecha || null };
            let r;
            if (venta.tipoDocumento === 'NOTA_ENTREGA') {
                const fechaCopia = datosCopia.fecha ? String(datosCopia.fecha) : null;
                let tasaHoy;
                if (fechaCopia && fechaCopia < fechaCaracas()) {
                    tasaHoy = await tasaDelDia(fechaCopia, { transaction: t });
                    if (!tasaHoy) throw new ErrorConversion(`No hay tasa BCV registrada para el ${fechaCopia.split('-').reverse().join('/')}`, 409);
                } else {
                    tasaHoy = await tasaVigente({ transaction: t });
                }
                r = await convertirNotaEntregaAFactura({ venta, tasaHoy, transaction: t, ...datosCopia });
            } else {
                r = await convertirAFactura({ venta, transaction: t, ...datosCopia });
            }
            await t.commit();
            await emitirRealtime('ventas:cambio', { motivo: 'convertida_factura', ventaId: venta.id, afectaCxc: true });
            return NextResponse.json({ success: true, ...r });
        }

        // ==========================================================
        // 🙋 TOMAR_EMPAQUE: un empleado de ventas toma un pedido libre y queda como empacador y etiquetador
        // ==========================================================
        if (accion === 'TOMAR_EMPAQUE') {
            const vLock = await Venta.findByPk(venta.id, { transaction: t, lock: t.LOCK.UPDATE });
            if (['Cancelado', 'Completado'].includes(vLock.statusDespacho)) throw new ErrorLogistica('Este pedido ya está cerrado', 409);
            if (vLock.empacadoAt) throw new ErrorLogistica('Este pedido ya fue empacado', 409);
            const analisis = await analizarEmpaqueConNotas(vLock.id, t);
            if (analisis?.anuladaTotalParaEmpaque) throw new ErrorLogistica('Esta factura fue anulada totalmente por nota de crédito y ya no se empaca', 409);
            if (vLock.empacadorId && Number(vLock.empacadorId) !== yo) {
                throw new ErrorLogistica('Otro compañero ya tomó este pedido para empacarlo', 409);
            }
            await validarPersonal([yo, yo], t);
            const recienTomado = !vLock.empacadorId;
            vLock.empacadorId = yo;
            vLock.etiquetadorId = yo;
            vLock.asignadoAt = vLock.asignadoAt || new Date();
            await vLock.save({ transaction: t });

            const usuario = await User.findByPk(yo, { include: [{ model: Empleado, as: 'empleado', attributes: ['nombre'] }], transaction: t });
            const nombreEmpleado = usuario?.empleado?.nombre || usuario?.nombre || 'Un vendedor';
            await t.commit();

            const ventaIdRef = vLock.id;
            const numDocRef = vLock.numeroDocumento;
            after(async () => {
                const tareas = [emitirRealtime('empaque:cambio', { motivo: 'tomado', ventaId: ventaIdRef })];
                if (recienTomado) {
                    tareas.push(
                        notificarCabezas({
                            title: 'Empaque iniciado 📦',
                            body: `${nombreEmpleado} empezó a empacar y etiquetar el pedido ${numDocRef}.`,
                            url: `/superuser/ventas/${ventaIdRef}`,
                            tipo: 'Info',
                        }).catch((e) => console.error('No se pudo avisar a administración al tomar empaque:', e?.message))
                    );
                }
                await Promise.allSettled(tareas);
            });
            return NextResponse.json({ success: true, id: vLock.id, message: 'Pedido asignado a ti para empacar y etiquetar' });
        }

        // ==========================================================
        // 📋 ASIGNAR: la administración indica quién empaca y quién etiqueta (no toca el stock)
        // ==========================================================
        if (accion === 'ASIGNAR') {
            if (cerrada) throw new ErrorLogistica('Este pedido ya está cerrado', 409);
            const analisis = await analizarEmpaqueConNotas(venta.id, t);
            if (!venta.empacadoAt && analisis?.anuladaTotalParaEmpaque) throw new ErrorLogistica('Esta factura fue anulada totalmente por nota de crédito y ya no se empaca', 409);
            if (venta.empacadoAt && Number(empacadorId) !== Number(venta.empacadorId)) throw new ErrorLogistica('El empaque ya fue firmado: no se puede cambiar al empacador', 409);
            if (venta.etiquetadoAt && Number(etiquetadorId) !== Number(venta.etiquetadorId)) throw new ErrorLogistica('El etiquetado ya fue firmado: no se puede cambiar al etiquetador', 409);
            if (!empacadorId || !etiquetadorId) throw new ErrorLogistica('Indica quién empaca y quién etiqueta');

            await validarPersonal([empacadorId, etiquetadorId], t);
            const cambioEmpacador = Number(venta.empacadorId) !== Number(empacadorId);
            const cambioEtiquetador = Number(venta.etiquetadorId) !== Number(etiquetadorId);
            // La evidencia (renglones verificados y fotos) es de una sola persona: si cambia el empacador se empieza de cero
            if (cambioEmpacador && venta.empacadorId) await reiniciarEmpaque(venta, t);
            venta.empacadorId = Number(empacadorId);
            venta.etiquetadorId = Number(etiquetadorId);
            venta.asignadoAt = new Date();
            await venta.save({ transaction: t });
            await t.commit();
            await emitirRealtime('empaque:cambio', { motivo: 'asignado', ventaId: venta.id });

            try {
                const url = `/superuser/ventas/${venta.id}`;
                if (cambioEmpacador) await notificarUsuario(Number(empacadorId), { title: 'Tienes un pedido por empacar 📦', body: `Pedido ${venta.numeroDocumento}: empácalo paso a paso desde tu teléfono; al terminar quedas como responsable.`, url: `${url}/empacar`, tipo: 'Info' });
                if (cambioEtiquetador) await notificarUsuario(Number(etiquetadorId), { title: 'Tienes un pedido por etiquetar 🏷️', body: `Pedido ${venta.numeroDocumento}: etiqueta las cajas cuando estén empacadas y firma.`, url, tipo: 'Info' });
            } catch (e) {
                console.error('No se pudo notificar la asignación:', e.message);
            }
            return NextResponse.json({ success: true, message: 'Personal asignado' });
        }

        // ==========================================================
        // ✍️ FIRMAR_EMPAQUE: solo el empacador asignado. Descuenta el stock (mayor) y deja constancia con fecha y hora
        // ==========================================================
        if (accion === 'FIRMAR_EMPAQUE') {
            if (Number(venta.empacadorId) !== yo) throw new ErrorLogistica('Este empaque no está asignado a ti', 403);
            if (venta.empacadoAt) throw new ErrorLogistica('Ya firmaste este empaque', 409);
            if (cerrada) throw new ErrorLogistica('Este pedido ya está cerrado', 409);
            const ncCount = await NotaFiscal.count({
                where: { ventaId: venta.id, origen: 'VENTA', tipo: 'CREDITO', estado: 'EMITIDA' },
                transaction: t,
            });
            const analisis = ncCount > 0
                ? await analizarEmpaqueConNotas(venta.id, t)
                : { cambios: [], notas: [], anuladaTotalParaEmpaque: false };
            if (analisis?.anuladaTotalParaEmpaque) throw new ErrorLogistica('Esta factura fue anulada totalmente por nota de crédito y ya no se empaca', 409);

            const faltantes = await faltantesDeEmpaque(venta, t, analisis);
            if (faltantes.length) throw new ErrorLogistica(faltantes[0], 409);

            const bultos = Number(body.bultosEmpaque);
            if (!Number.isInteger(bultos) || bultos < 1 || bultos > 9999) {
                throw new ErrorLogistica('Indica en cuántos bultos quedó la mercancía (mínimo 1)', 400);
            }

            await ejecutarEmpaque(venta, t, yo, analisis);
            venta.statusDespacho = 'Empacado';
            venta.empacadoAt = new Date();
            venta.empaqueVerificado = true;
            venta.bultosEmpaque = bultos;
            if (body.quienRetira && String(body.quienRetira).trim()) {
                venta.quienRetira = normalizarAgenciaEnvio(body.quienRetira).slice(0, 120);
                if (venta.clienteId && venta.tipoEntrega === 'delivery') {
                    await Cliente.update(
                        { agenciaEnvioHabitual: venta.quienRetira },
                        { where: { id: venta.clienteId }, transaction: t }
                    ).catch(() => null);
                }
            }
            const empacador = await User.findByPk(yo, { include: [{ model: Empleado, as: 'empleado', attributes: ['nombre'] }], transaction: t });
            const nombreEmpacador = empacador?.empleado?.nombre || empacador?.nombre || 'Un vendedor';
            await Promise.all([
                venta.save({ transaction: t }),
                registrarSnapshotEmpaque(venta, t, analisis),
            ]);
            await t.commit();
            invalidarCacheCatalogoPublico();

            const snapshotVenta = {
                id: venta.id,
                numeroDocumento: venta.numeroDocumento,
                tipoVenta: venta.tipoVenta,
                clienteId: venta.clienteId,
                etiquetadorId: venta.etiquetadorId,
                fotoCajaAbiertaUrl: venta.fotoCajaAbiertaUrl,
                fotoCajaSelladaUrl: venta.fotoCajaSelladaUrl,
            };
            after(async () => {
                await Promise.allSettled([
                    emitirRealtime('empaque:cambio', { motivo: 'empacado', ventaId: snapshotVenta.id }),
                    borrarFotosSobrantes(snapshotVenta).catch((e) => console.error('No se pudieron borrar las fotos repetidas:', e?.message)),
                    avisosDeEmpaque(snapshotVenta),
                    notificarCabezas({
                        title: 'Empaque culminado 📦✅',
                        body: `${nombreEmpacador} terminó de empacar el pedido ${snapshotVenta.numeroDocumento}.`,
                        url: `/superuser/ventas/${snapshotVenta.id}`,
                        tipo: 'Info',
                    }).catch((e) => console.error('No se pudo avisar a administración al culminar empaque:', e?.message)),
                ]);
            });
            return NextResponse.json({ success: true, message: 'Empaque firmado' });
        }

        if (accion === 'ACTUALIZAR_BULTOS') {
            const puedeEditar = rol !== 'vendedor' || [venta.empacadorId, venta.etiquetadorId].map(Number).includes(yo);
            if (!puedeEditar) throw new ErrorLogistica('No tienes permiso para editar los bultos de este pedido', 403);
            if (!venta.empacadoAt) throw new ErrorLogistica('El pedido aún no ha sido empacado', 409);
            const bultos = Number(body.bultosEmpaque);
            if (!Number.isInteger(bultos) || bultos < 1 || bultos > 9999) {
                throw new ErrorLogistica('Indica una cantidad válida de bultos (mínimo 1)', 400);
            }
            venta.bultosEmpaque = bultos;
            await venta.save({ transaction: t });
            await t.commit();
            await emitirRealtime('empaque:cambio', { motivo: 'bultos_actualizados', ventaId: venta.id });
            return NextResponse.json({ success: true, bultosEmpaque: bultos });
        }

        // ==========================================================
        // 🏷️ FIRMAR_ETIQUETADO: solo el etiquetador asignado, y después de que el empaque esté firmado
        // ==========================================================
        if (accion === 'FIRMAR_ETIQUETADO') {
            if (Number(venta.etiquetadorId) !== yo) throw new ErrorLogistica('Este etiquetado no está asignado a ti', 403);
            if (venta.etiquetadoAt) throw new ErrorLogistica('Ya firmaste este etiquetado', 409);
            if (cerrada) throw new ErrorLogistica('Este pedido ya está cerrado', 409);
            if (!venta.empacadoAt) throw new ErrorLogistica('Primero debe firmarse el empaque', 409);

            venta.etiquetadoAt = new Date();
            await venta.save({ transaction: t });
            await t.commit();
            await emitirRealtime('empaque:cambio', { motivo: 'etiquetado', ventaId: venta.id });

            try {
                await notificarCabezas({ title: 'Pedido listo para despachar ✅', body: `El pedido ${venta.numeroDocumento} ya está empacado y etiquetado.`, url: `/superuser/ventas/${venta.id}` });
            } catch (e) {
                console.error('No se pudo avisar a administración:', e.message);
            }
            return NextResponse.json({ success: true, message: 'Etiquetado firmado' });
        }

        // ==========================================================
        // 🔥 EMPACAR (atajo de administración): asigna y empaca en un solo paso. El empaque queda a nombre del empacador indicado.
        // ==========================================================
        if (accion === 'EMPACAR') {
            if (cerrada) throw new ErrorLogistica('Este pedido ya está cerrado', 409);
            if (venta.empacadoAt) throw new ErrorLogistica('Este pedido ya fue empacado', 409);
            const analisis = await analizarEmpaqueConNotas(venta.id, t);
            if (analisis?.anuladaTotalParaEmpaque) throw new ErrorLogistica('Esta factura fue anulada totalmente por nota de crédito y ya no se empaca', 409);
            if (!empacadorId || !etiquetadorId) throw new ErrorLogistica('Indica quién empaca y quién etiqueta');
            await validarPersonal([empacadorId, etiquetadorId], t);

            await ejecutarEmpaque(venta, t, empacadorId, analisis);
            venta.statusDespacho = 'Empacado';
            venta.empacadorId = Number(empacadorId);
            venta.etiquetadorId = Number(etiquetadorId);
            venta.asignadoAt = venta.asignadoAt || new Date();
            venta.empacadoAt = new Date();
            await venta.save({ transaction: t });
            await registrarSnapshotEmpaque(venta, t);

            await t.commit();
            invalidarCacheCatalogoPublico();
            await emitirRealtime('empaque:cambio', { motivo: 'empacado', ventaId: venta.id });
            await avisosDeEmpaque(venta);
            return NextResponse.json({ success: true, message: 'Caja armada, personal asignado y stock descontado' });
        }

        // ==========================================================
        // 🚚 DATOS_ENVIO: quién retira el pedido (empresa de transporte o chofer) y el flete que se le cobra al cliente.
        // Se puede fijar en cualquier momento antes del despacho. El flete se suma al total de la factura (sin IVA) y a lo que debe el cliente.
        // ==========================================================
        if (accion === 'DATOS_ENVIO') {
            if (cerrada) throw new ErrorLogistica('Este pedido ya está cerrado', 409);
            if (venta.tipoEntrega === 'pickup' || venta.tipoEntrega === 'sitio') throw new ErrorLogistica('Este pedido es retiro en tienda: no lleva transporte ni flete', 409);
            if (venta.tipoVenta === 'ONLINE' && venta.tipoEntrega === 'flete') throw new ErrorLogistica('Envío nacional por Zoom con cobro a destino: el flete no forma parte de esta venta', 409);

            const nuevaAgencia = normalizarAgenciaEnvio(body.quienRetira).slice(0, 120) || null;

            if (rol === 'vendedor') {
                if (![venta.vendedorId, venta.empacadorId, venta.etiquetadorId].some((x) => Number(x) === yo)) {
                    throw new ErrorLogistica('Este pedido no es tuyo', 403);
                }
                if (!nuevaAgencia) throw new ErrorLogistica('Indica la agencia de envíos que va a retirar el pedido');
            } else {
                const flete = Math.round(Number(body.costoFlete ?? venta.costoFlete ?? 0) * 100) / 100;
                if (!Number.isFinite(flete) || flete < 0) throw new ErrorLogistica('El flete debe ser un monto igual o mayor a 0');
                const actual = Number(venta.costoFlete) || 0;

                if (flete !== actual) {
                    if (venta.statusPago === 'Pagado') throw new ErrorLogistica('Esta factura ya está pagada: el flete no se puede cambiar', 409);
                    const totalAntes = Number(venta.totalFinal) || 0;
                    venta.costoFlete = flete;
                    venta.totalFinal = Math.round((Number(venta.subtotal) + Number(venta.montoIva) + flete) * 100) / 100;
                    const cxc = await CuentaPorCobrar.findOne({ where: { ventaId: venta.id }, transaction: t });
                    // El monto de la cuenta puede traer notas de débito: se mueve solo la diferencia del flete, no se reescribe entero
                    if (cxc) {
                        cxc.montoTotal = Math.round((Number(cxc.montoTotal) + (Number(venta.totalFinal) - totalAntes)) * 100) / 100;
                        await cxc.save({ transaction: t });
                    }
                    await venta.save({ transaction: t });
                    await recalcularCobro(venta, t); // el saldo vuelve a ser total - abonos (retención incluida)
                }
            }
            const transporteAntes = venta.quienRetira;
            venta.quienRetira = nuevaAgencia;
            await venta.save({ transaction: t });
            if (venta.quienRetira && venta.clienteId && venta.tipoEntrega === 'delivery') {
                await Cliente.update(
                    { agenciaEnvioHabitual: venta.quienRetira },
                    { where: { id: venta.clienteId }, transaction: t }
                ).catch(() => null);
            }
            await t.commit();
            await emitirRealtime('ventas:cambio', { motivo: 'datos_envio', ventaId: venta.id, afectaCxc: true });
            // El cliente se entera cuando ya hay empresa de transporte (o cambia)
            if (venta.quienRetira && venta.quienRetira !== transporteAntes && venta.tipoVenta === 'MAYOR') await avisarCliente(venta, 'TRANSPORTE');
            return NextResponse.json({ success: true, totalFinal: venta.totalFinal, quienRetira: venta.quienRetira });
        }

        // ==========================================================
        // 🔥 ACCIÓN 2: DESPACHAR (Chofer, Fecha/Hora, y Gasto de Flete)
        // ==========================================================
        // ENTREGAR_CHOFER: el despacho de siempre + la evidencia de la entrega (datos del chofer, su firma dibujada y la confirmación
        // de que se le dio la factura). Lo puede hacer el vendedor del pedido desde su panel, o administración.
        if (accion === 'DESPACHAR' || accion === 'ENTREGAR_CHOFER') {
            if (venta.statusDespacho === 'Completado') throw new ErrorLogistica('Este pedido ya fue despachado', 409);
            if (venta.statusDespacho === 'Cancelado') throw new ErrorLogistica('Este pedido está cancelado', 409);
            const analisisDespacho = await analizarEmpaqueConNotas(venta.id, t);
            if (analisisDespacho?.bloqueaDespacho) throw new ErrorLogistica('Este pedido recibió una nota de crédito después de empacarse. Resuelve el ajuste de la caja antes de despacharlo.', 409);
            if (analisisDespacho?.estadoEfectivo === 'DESARMADO') throw new ErrorLogistica('La caja de este pedido fue desarmada por nota de crédito y no se despacha.', 409);
            if (!venta.empacadoAt && analisisDespacho?.anuladaTotalParaEmpaque) throw new ErrorLogistica('Esta factura fue anulada totalmente por nota de crédito.', 409);

            if (accion === 'DESPACHAR' && rol === 'vendedor') {
                if (venta.tipoEntrega !== 'pickup') throw new ErrorLogistica('Este pedido lo retira un chofer: usa la entrega al chofer con sus datos y firma', 409);
                if (!venta.empacadoAt) throw new ErrorLogistica('El pedido debe estar empacado antes de despacharlo', 409);
                const usuario = await User.findByPk(yo, { include: [{ model: Empleado, as: 'empleado', attributes: ['nombre', 'apellido'] }], transaction: t });
                venta.entregadoPorId = yo;
                venta.entregadoPorNombre = (usuario?.empleado
                    ? `${usuario.empleado.nombre || ''} ${usuario.empleado.apellido || ''}`.trim()
                    : (usuario?.user || [acceso.sesion.nombre, acceso.sesion.apellido].filter(Boolean).join(' '))
                ).slice(0, 120) || 'Personal Mediquir';
                costoFlete = 0;
            }

            if (accion === 'ENTREGAR_CHOFER') {
                if (venta.tipoEntrega === 'pickup' || venta.tipoEntrega === 'sitio') throw new ErrorLogistica('Este pedido es retiro del cliente en tienda: no lo retira un chofer', 409);
                if (rol === 'vendedor') {
                    if (![venta.empacadorId, venta.etiquetadorId, venta.vendedorId].some((x) => Number(x) === yo)) throw new ErrorLogistica('Este pedido no es tuyo', 403);
                    if (!venta.empacadoAt) throw new ErrorLogistica('El pedido debe estar empacado antes de entregarlo', 409);
                }
                const limpia = (x, max) => String(x ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
                const choferNombre = limpia(body.choferNombre, 120);
                const choferCedula = limpia(body.choferCedula, 30);
                const choferEmpresa = limpia(body.choferEmpresa, 120);
                if (choferNombre.length < 3) throw new ErrorLogistica('Falta el nombre del chofer');
                if (choferCedula.length < 5) throw new ErrorLogistica('Falta la cédula del chofer');
                if (choferEmpresa.length < 2) throw new ErrorLogistica('Falta la empresa o agencia del chofer');
                if (body.facturaEntregada !== true) throw new ErrorLogistica('Debes confirmar que le entregas la factura al chofer');
                const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(body.firma || ''));
                if (!m) throw new ErrorLogistica('Falta la firma del chofer');
                const bytes = Buffer.from(m[1], 'base64');
                if (bytes.length < 200) throw new ErrorLogistica('La firma está en blanco');
                if (bytes.length > 1024 * 1024) throw new ErrorLogistica('La firma es demasiado grande');
                const blob = await subirBlob(`entregas/${venta.numeroDocumento}/firma-chofer-${Date.now()}.png`, bytes, { contentType: 'image/png', addRandomSuffix: true });
                await guardarChoferFrecuente({ nombre: choferNombre, cedula: choferCedula, empresa: choferEmpresa }, t).catch(() => null);
                venta.choferNombre = choferNombre;
                venta.choferCedula = choferCedula;
                venta.choferEmpresa = choferEmpresa;
                venta.firmaChoferUrl = blob.url;
                venta.facturaEntregadaChofer = true;
                venta.entregadoPorId = yo;
                venta.entregadoPorNombre = [acceso.sesion.nombre, acceso.sesion.apellido].filter(Boolean).join(' ').slice(0, 120) || null;
                quienRetira = `${choferNombre} (C.I. ${choferCedula}) · ${choferEmpresa}`.slice(0, 255);
                fechaHoraRetiro = null; // la hora de la entrega es la del momento
                if (rol === 'vendedor') costoFlete = 0; // el gasto del flete lo asienta administración
            }
            venta.statusDespacho = 'Completado';
            venta.quienRetira = quienRetira || (venta.tipoEntrega === 'pickup' ? 'Retirado por el cliente en tienda' : null);
            venta.fechaHoraRetiro = fechaHoraRetiro ? desdeInputFechaHora(fechaHoraRetiro) : new Date(); // lo escrito en el formulario es hora de Caracas
            venta.etiquetadoAt = venta.etiquetadoAt || venta.fechaHoraRetiro;
            // El flete que se le cobra al cliente (venta.costoFlete) se fija en DATOS_ENVIO; aquí solo se asienta lo que pagó la empresa
            // Compra de la tienda: el delivery que pagó el cliente es dinero de la empresa de transporte (no fue ingreso), así que no hay gasto:
            // solo se anota lo que cobró de verdad (costoFleteReal) para compararlo con lo que se le cobró al cliente
            const esTienda = venta.tipoVenta === 'ONLINE';
            if (esTienda) {
                const real = Number(costoFlete);
                venta.costoFleteReal = venta.tipoEntrega === 'delivery' && Number.isFinite(real) && real >= 0 ? Math.round(real * 100) / 100 : null;
            }
            await venta.save({ transaction: t });

            // Marcamos las salidas de inventario como Entregadas
            await SalidaInventario.update(
                { estado: 'Entregada' },
                { where: { ventaId: venta.id }, transaction: t }
            );

            // GESTIÓN FINANCIERA DEL FLETE (GASTO)
            const fleteNum = Number(costoFlete) || 0;
            if (fleteNum > 0 && !esTienda) {
                let catFlete = await CategoriaFinanciera.findOne({ where: { nombre: 'Gasto por Fletes' }, transaction: t });
                if (!catFlete) catFlete = await CategoriaFinanciera.create({ nombre: 'Gasto por Fletes', tipo: 'GASTO' }, { transaction: t });

                const tasa = Number(venta.tasaCambio) || 1.00;
                let montoUsd = 0;
                let montoVes = 0;

                if (venta.moneda === 'USD') {
                    montoUsd = fleteNum;
                    montoVes = aBolivares(fleteNum, tasa);
                } else {
                    montoVes = fleteNum;
                    montoUsd = tasa > 0 ? aDolares(fleteNum, tasa) : 0;
                }

                await MovimientoFinanciero.create({
                    tipo: 'GASTO',
                    fecha: fechaCaracas(),
                    metodoPago: 'Efectivo / Transferencia',
                    referencia: `Flete Despacho ${venta.numeroDocumento}`,
                    montoUsd: Number(montoUsd.toFixed(2)),
                    tasaBcvAplicada: tasa,
                    montoVes: Number(montoVes.toFixed(2)),
                    descripcion: `Pago de flete a chofer (${quienRetira}) por despacho de venta ${venta.numeroDocumento}`,
                    categoriaId: catFlete.id,
                    ventaId: venta.id
                }, { transaction: t });
            }

            // Compra de la tienda: la diferencia entre lo cobrado al cliente y lo que cobró el delivery es movimiento de tesorería (no va a los
            // libros): cobró de menos -> GASTO "Faltante de Delivery"; cobró de más -> INGRESO "Sobrante de Delivery"
            if (esTienda && venta.costoFleteReal !== null) {
                const dif = Math.round((Number(venta.costoFlete || 0) - Number(venta.costoFleteReal)) * 100) / 100;
                if (dif !== 0) {
                    const sobrante = dif > 0;
                    const nombreCat = sobrante ? 'Sobrante de Delivery' : 'Faltante de Delivery';
                    let cat = await CategoriaFinanciera.findOne({ where: { nombre: nombreCat }, transaction: t });
                    if (!cat) cat = await CategoriaFinanciera.create({ nombre: nombreCat, tipo: sobrante ? 'INGRESO' : 'GASTO' }, { transaction: t });
                    const tasa = Number(venta.tasaCambio) || 1;
                    const monto = Math.abs(dif);
                    const montoUsd = venta.moneda === 'USD' ? monto : aDolares(monto, tasa);
                    const montoVes = venta.moneda === 'USD' ? aBolivares(monto, tasa) : monto;
                    await MovimientoFinanciero.create({
                        tipo: sobrante ? 'INGRESO' : 'GASTO',
                        fecha: fechaCaracas(),
                        metodoPago: 'Ajuste de delivery',
                        referencia: `Delivery ${venta.numeroDocumento}`,
                        montoUsd: Number(montoUsd.toFixed(2)),
                        tasaBcvAplicada: tasa,
                        montoVes: Number(montoVes.toFixed(2)),
                        descripcion: `${sobrante ? 'Se cobró de más' : 'Se cobró de menos'} por delivery en ${venta.numeroDocumento}: cobrado ${Number(venta.costoFlete || 0).toFixed(2)}, cobró el delivery ${Number(venta.costoFleteReal).toFixed(2)} (${venta.quienRetira || 'sin agencia'})`,
                        categoriaId: cat.id,
                        ventaId: venta.id,
                    }, { transaction: t });
                }
            }

            await t.commit();
            const snapshotDesp = {
                id: venta.id,
                numeroDocumento: venta.numeroDocumento,
                tipoVenta: venta.tipoVenta,
                clienteId: venta.clienteId,
                tipoEntrega: venta.tipoEntrega,
            };
            after(async () => {
                const tareas = [emitirRealtime('empaque:cambio', { motivo: 'despachado', ventaId: snapshotDesp.id })];
                if (snapshotDesp.tipoVenta === 'MAYOR') {
                    tareas.push(avisarCliente(snapshotDesp, 'DESPACHADO').catch(() => null));
                }
                await Promise.allSettled(tareas);
            });
            return NextResponse.json({ success: true, message: esTienda ? 'Despacho registrado' : 'Despacho registrado y gasto de flete asentado' });
        }

        // ==========================================================
        // 🔥 ACCIÓN 3: ABONAR (Pagos parciales o totales de CxC)
        // ==========================================================
        // ==========================================================
        // 🏪 COBRAR_TIENDA: compra de la tienda reservada para pagar en el local (retiro sin pago online). Se cobra el total al retirar.
        // Antes no había cómo marcarla pagada: quedaba como deuda para siempre y el ingreso nunca entraba a caja.
        // ==========================================================
        if (accion === 'COBRAR_TIENDA') {
            if (venta.tipoVenta !== 'ONLINE') throw new ErrorLogistica('Solo las compras de la tienda se cobran así', 409);
            if (venta.statusDespacho === 'Cancelado') throw new ErrorLogistica('Este pedido está cancelado', 409);
            if (venta.statusPago === 'Pagado') throw new ErrorLogistica('Este pedido ya está pagado', 409);
            const metodoPago = String(body.metodoPago || '').trim().slice(0, 40);
            if (!metodoPago) throw new ErrorLogistica('Indica cómo pagó el cliente');
            venta.statusPago = 'Pagado';
            await venta.save({ transaction: t });
            await asentarCobroTienda({ venta, referencia: String(body.referencia || '').trim().slice(0, 60) || null, metodoPago, detalle: 'cobrado en tienda', transaction: t });
            await t.commit();
            await emitirRealtime('ventas:cambio', { motivo: 'cobro_tienda', ventaId: venta.id, afectaCxc: true });
            return NextResponse.json({ success: true, message: 'Cobro registrado: el pedido quedó pagado' });
        }

        if (accion === 'ABONAR') {
            const { montoAbono, metodoPago, referencia, monedaAbono, tasaCambioAbono, retencion, cierraFactura, diferencialPendiente } = body;

            // Mismo registro que usan el vínculo de pagos móviles y el pago del cliente B2B: baja el saldo y asienta el ingreso
            // repartido entre "Ingreso por Cobranza" e "IVA Recaudado"
            let abonoRegistrado;
            try {
                // Pedido de contado aún sin cobrar (p. ej. B2B): se le abre una cuenta que vence hoy y el pago sigue como un abono más
                if (venta.tipoVenta !== 'ONLINE') await asegurarCuentaContado({ venta, transaction: t });
                // El cliente retuvo el 75 % del IVA: se declara primero y la deuda ya lo descuenta (igual que en el modal de cuentas por cobrar)
                if (retencion) await declararRetencion({ venta, porcentaje: 75, transaction: t });
                abonoRegistrado = await registrarAbono({
                    venta, monto: montoAbono, moneda: monedaAbono,
                    tasa: Number(tasaCambioAbono) > 0 ? Number(tasaCambioAbono) : Number(venta.tasaCambio),
                    metodoPago, referencia, transaction: t,
                });
            } catch (e) {
                if (e instanceof ErrorAbono) throw new ErrorLogistica(e.message, e.status);
                throw e;
            }

            // «El cliente dice que con este pago cierra la factura»: marca el abono; si aun así queda deuda, va a la lista de seguimiento
            if (cierraFactura) {
                const ultimo = await Abono.findOne({ where: { ventaId: venta.id, metodoPago: { [Op.ne]: 'Retención IVA' } }, order: [['id', 'DESC']], transaction: t });
                if (ultimo) await ultimo.update({ notas: [ultimo.notas, MARCA_CIERRE].filter(Boolean).join(' ') }, { transaction: t });
            }
            if (diferencialPendiente && venta.tipoDocumento === 'FACTURA') {
                const tasaUsada = Number(tasaCambioAbono) > 0 ? Number(tasaCambioAbono) : Number(venta.tasaCambio);
                await marcarDiferencialPendiente({ ventaId: venta.id, pendiente: true, tasaRef: tasaUsada, transaction: t });
            }
            await t.commit();
            await emitirRealtime('ventas:cambio', { motivo: 'abono', ventaId: venta.id, afectaCxc: true });
            if (venta.tipoVenta === 'MAYOR') {
                await avisarCliente(venta, 'PAGO_RECIBIDO', { abonoUsd: abonoRegistrado.abonoUsd, liquidada: abonoRegistrado.liquidada, saldoRestante: abonoRegistrado.saldoRestante, monedaCuenta: abonoRegistrado.monedaCuenta, tasa: Number(venta.tasaCambio) });
            }
            return NextResponse.json({ success: true, message: 'Abono registrado y saldo actualizado exitosamente.', abonoId: abonoRegistrado?.abono?.id ?? null, abonoUsd: abonoRegistrado?.abonoUsd ?? null });
        }

        await t.rollback();
        return NextResponse.json({ error: 'Acción no válida' }, { status: 400 });

    } catch (error) {
        if (!t.finished) await t.rollback();
        if (error instanceof ErrorLogistica || error instanceof ErrorConversion || error instanceof ErrorPagoTienda) return NextResponse.json({ error: error.message }, { status: error.status });
        console.error('Error procesando PUT de venta:', error);
        return NextResponse.json({ error: 'Error interno', detalle: error.message }, { status: 500 });
    }
}

// ==========================================
// 🗑️ DELETE: ELIMINAR ÚLTIMA VENTA Y REVERTIR
// ==========================================
export async function DELETE(request, { params }) {
    const acceso = await requerirStaff();
    if (acceso.error) return acceso.error;
    if (rolDe(acceso.sesion) === 'vendedor') return NextResponse.json({ error: 'Tu rol no permite eliminar ventas' }, { status: 403 });

    const t = await sequelize.transaction();

    try {
        const { id } = await params;

        const ventaAMatar = await Venta.findByPk(id, {
            include: [{ model: VentaDetalle, as: 'detalles' }],
            transaction: t
        });

        if (!ventaAMatar) {
            await t.rollback();
            return NextResponse.json({ error: 'Venta no encontrada' }, { status: 404 });
        }

        // Regla de oro: Verificar si es la última venta registrada
        const ultimaVenta = await Venta.findOne({
            order: [['createdAt', 'DESC']],
            transaction: t
        });

        if (!ultimaVenta || ultimaVenta.id !== ventaAMatar.id) {
            await t.rollback();
            return NextResponse.json({
                error: 'Seguridad del Sistema: Solo se permite eliminar la última venta registrada.'
            }, { status: 400 });
        }

        // Elimina la venta con TODO lo que cuelga de ella: inventario, notas de crédito y débito, retenciones, abonos, cuenta por cobrar,
        // movimientos, evidencia de empaque y notificaciones; libera el pago móvil enlazado y retrocede los correlativos
        const { archivos, controles, resumen } = await eliminarVenta({ venta: ventaAMatar, transaction: t });

        await t.commit();
        await emitirRealtime('ventas:cambio', { motivo: 'eliminada', ventaId: ventaAMatar.id, afectaCxc: true });

        // Archivos del Blob (comprobantes de retención y fotos de empaque): fuera de la transacción para no retenerla durante la red
        let archivosBorrados = 0;
        try {
            // Las carpetas de los documentos anteriores solo si sus fotos pasaron a esta venta (una factura de varias notas no se las lleva)
            const conFotos = Boolean(ventaAMatar.fotoCajaAbiertaUrl || ventaAMatar.fotoCajaSelladaUrl);
            archivosBorrados = await borrarArchivosDeVenta([ventaAMatar.numeroDocumento, ...(conFotos ? numerosAnteriores(ventaAMatar.numeroDocumentoAnterior) : [])], archivos);
        } catch (e) {
            console.error('No se pudieron borrar los archivos del Blob de la venta eliminada:', archivos, e.message);
        }

        const partes = [];
        if (resumen.notas) partes.push(`${resumen.notas} nota(s) de crédito o débito`);
        if (resumen.retenciones) partes.push('su retención de IVA');
        if (archivosBorrados) partes.push(`${archivosBorrados} archivo(s) del Blob`);
        return NextResponse.json({
            success: true,
            message: `La última venta fue eliminada con todo su rastro${partes.length ? ` (${partes.join(', ')})` : ''} y los correlativos retrocedieron.${controles.length ? ` Los números de control ya asignados (${controles.join(', ')}) no retroceden solos: ajústalos en Numeración fiscal si esa forma no se gastó.` : ''}`,
            ...resumen, archivosBorrados, controles,
        }, { status: 200 });

    } catch (error) {
        if (!t.finished) await t.rollback();
        console.error('Error al eliminar la última venta:', error);
        return NextResponse.json({ error: 'Error interno al procesar la eliminación', detalle: error.message }, { status: 500 });
    }
}