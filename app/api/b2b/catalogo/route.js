import { NextResponse } from 'next/server';
import { Op } from 'sequelize';
import { Categoria, Cliente, GrupoEquivalencia, Marca, Producto, Tag } from '@/models';
import { buscarProductos } from '@/app/helpers/busquedaProductos';
import { requerirCliente } from '../../_lib/acceso';
import { precioParaCliente } from '@/app/constants/facturacion';
import { presentacionesDe } from '@/app/constants/presentaciones';
import { whereNoEnFalla } from '@/app/api/inventario/_estadoStock';

export const dynamic = 'force-dynamic';

const TAMANO_PAGINA = 24;
const entero = (v, def) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : def);

function formatearProductoB2B(j, tarifa) {
    const precio = precioParaCliente(j, tarifa);
    return {
        id: j.id,
        codigo: j.codigo,
        nombre: j.nombre,
        imagen: j.imagen,
        marca: j.marca,
        categoria: j.categoria,
        grupoEquivalenciaId: j.grupoEquivalenciaId || null,
        grupoEquivalencia: j.grupoEquivalencia,
        presentacion: j.presentacion,
        unidadesPorCaja: j.unidadesPorCaja,
        unidadesPorBulto: j.unidadesPorBulto,
        presentaciones: presentacionesDe(j),
        disponible: Math.max(0, Math.floor(Number(j.stockAlmacen) || 0)),
        porcentajeIva: Number(j.porcentajeIva) || 0,
        precio,
    };
}

function armarTarjetaGrupo(gid, hijos, grpMeta) {
    const ordenados = [...hijos].sort((a, b) => (b.disponible - a.disponible) || (a.precio - b.precio) || a.nombre.localeCompare(b.nombre, 'es'));
    const precios = ordenados.map((h) => h.precio);
    const precioMin = Math.min(...precios);
    const precioMax = Math.max(...precios);
    const ivas = [...new Set(ordenados.map((h) => h.porcentajeIva))];
    const bases = [...new Set(ordenados.map((h) => h.presentacion || 'unidad'))];
    const mismoPrecio = Math.abs(precioMax - precioMin) < 0.001;
    const permiteCualquierMarca = mismoPrecio && ivas.length === 1 && bases.length === 1;

    let presentacionesGrupo = [];
    if (permiteCualquierMarca) {
        const ref = ordenados[0];
        const base = ref.presentaciones?.[0] || { clave: 'UNIDAD', etiqueta: 'Unidad', singular: 'unidad', plural: 'unidades', unidades: 1 };
        presentacionesGrupo.push(base);
        const uCaja = Number(ref.unidadesPorCaja) || 0;
        if (uCaja > 0 && ordenados.every((h) => (Number(h.unidadesPorCaja) || 0) === uCaja)) {
            const pCaja = ref.presentaciones?.find((x) => x.clave === 'CAJA');
            if (pCaja) presentacionesGrupo.push(pCaja);
        }
        const uBulto = Number(ref.unidadesPorBulto) || 0;
        if (uBulto > 1 && ordenados.every((h) => (Number(h.unidadesPorBulto) || 0) === uBulto)) {
            const pBulto = ref.presentaciones?.find((x) => x.clave === 'BULTO');
            if (pBulto) presentacionesGrupo.push(pBulto);
        }
    }

    const totalDisponible = ordenados.reduce((acc, h) => acc + h.disponible, 0);
    return {
        tipo: 'grupo',
        id: `g-${gid}`,
        grupoEquivalenciaId: gid,
        nombre: grpMeta?.nombre || ordenados[0].grupoEquivalencia?.nombre || ordenados[0].nombre,
        imagen: grpMeta?.imagen || ordenados.find((h) => h.imagen)?.imagen || null,
        categoria: ordenados[0].categoria,
        disponible: totalDisponible,
        permiteCualquierMarca,
        precio: precioMin,
        precioMin,
        precioMax,
        porcentajeIva: ivas.length === 1 ? ivas[0] : ordenados[0].porcentajeIva,
        presentaciones: permiteCualquierMarca ? presentacionesGrupo : (ordenados[0].presentaciones || []),
        hijos: ordenados,
    };
}

// Catálogo con la tarifa que administración le configuró al cliente (Precio 6 por defecto, o Precio 7). Nunca devuelve costos ni la otra tarifa.
// Agrupa productos equivalentes (≥2 marcas disponibles sin falla) cuando no se filtra por una marca específica.
export async function GET(request) {
    const acceso = await requerirCliente();
    if (acceso.error) return acceso.error;

    try {
        const cliente = await Cliente.findByPk(acceso.clienteId, { attributes: ['tarifaPrecio'] });
        const tarifa = cliente?.tarifaPrecio || 'precio6';
        const { searchParams } = new URL(request.url);
        const q = (searchParams.get('q') || '').trim().slice(0, 80);
        const categoriaId = entero(searchParams.get('categoriaId'), null);
        const marcaId = entero(searchParams.get('marcaId'), null);
        const pagina = entero(searchParams.get('page'), 1);

        // Excluye productos en falla (stock confirmado 0) y exige algún precio definido
        const where = {
            [Op.and]: [
                { [Op.or]: [{ precio6: { [Op.gt]: 0 } }, { precio7: { [Op.gt]: 0 } }, { costoUsd: { [Op.gt]: 0 } }] },
                whereNoEnFalla(),
            ],
        };
        if (categoriaId) where.categoriaId = categoriaId;
        if (marcaId) where.marcaId = marcaId;

        const atributos = ['id', 'codigo', 'nombre', 'imagen', 'presentacion', 'unidadesPorCaja', 'cajasPorBulto', 'unidadesPorBulto', 'stockAlmacen', 'porcentajeIva', 'precio6', 'precio7', 'costoUsd', 'grupoEquivalenciaId'];
        const incluir = [
            { model: Categoria, as: 'categoria', attributes: ['id', 'nombre'] },
            { model: Marca, as: 'marca', attributes: ['id', 'nombre', 'imagen'] },
            { model: GrupoEquivalencia, as: 'grupoEquivalencia', attributes: ['id', 'nombre', 'imagen'] },
        ];

        const todosRaw = await Producto.findAll({
            where,
            attributes: atributos,
            include: q ? [...incluir, { model: Tag, as: 'tags', attributes: ['id', 'nombre'], through: { attributes: [] } }] : incluir,
            order: [['nombre', 'ASC']],
        });
        const todosJson = todosRaw.map((p) => p.toJSON());

        let itemsCatalogo;
        if (marcaId) {
            // Filtrando por una marca concreta: no se agrupan hermanos de otras marcas
            const base = q
                ? buscarProductos(todosJson, q, { desempate: (p) => (Number(p.stockAlmacen) > 0 ? 1 : 0) })
                : todosJson;
            itemsCatalogo = base.map((j) => formatearProductoB2B(j, tarifa));
        } else {
            let candidatos = todosJson;
            let ordenGrupos = null;
            if (q) {
                const encontrados = buscarProductos(todosJson, q, { desempate: (p) => (Number(p.stockAlmacen) > 0 ? 1 : 0) });
                const gruposEncontrados = new Set(encontrados.map((p) => p.grupoEquivalenciaId).filter(Boolean));
                const idsEncontrados = new Set(encontrados.map((p) => p.id));
                // Garantiza que cada grupo encontrado incluya TODOS sus hermanos disponibles (para stock real del grupo y selector de marcas)
                let hermanosExtra = [];
                if (gruposEncontrados.size > 0) {
                    const extraRaw = await Producto.findAll({
                        where: {
                            [Op.and]: [
                                { grupoEquivalenciaId: { [Op.in]: [...gruposEncontrados] } },
                                { [Op.or]: [{ precio6: { [Op.gt]: 0 } }, { precio7: { [Op.gt]: 0 } }, { costoUsd: { [Op.gt]: 0 } }] },
                                whereNoEnFalla(),
                            ],
                        },
                        attributes: atributos,
                        include: incluir,
                    });
                    hermanosExtra = extraRaw.map((p) => p.toJSON()).filter((j) => !idsEncontrados.has(j.id));
                }
                candidatos = [...encontrados, ...hermanosExtra];
                ordenGrupos = new Map();
                encontrados.forEach((p, idx) => {
                    const k = p.grupoEquivalenciaId ? `g-${p.grupoEquivalenciaId}` : `p-${p.id}`;
                    if (!ordenGrupos.has(k)) ordenGrupos.set(k, idx);
                });
            }

            const porGrupo = new Map();
            const metaGrupo = new Map();
            const sueltos = [];
            for (const j of candidatos) {
                const prodFmt = formatearProductoB2B(j, tarifa);
                if (!(prodFmt.precio > 0)) continue;
                const gid = j.grupoEquivalenciaId;
                if (gid) {
                    if (!porGrupo.has(gid)) porGrupo.set(gid, []);
                    porGrupo.get(gid).push(prodFmt);
                    if (j.grupoEquivalencia) metaGrupo.set(gid, j.grupoEquivalencia);
                } else {
                    sueltos.push(prodFmt);
                }
            }

            itemsCatalogo = [...sueltos];
            for (const [gid, hijos] of porGrupo.entries()) {
                if (hijos.length >= 2) {
                    itemsCatalogo.push(armarTarjetaGrupo(gid, hijos, metaGrupo.get(gid)));
                } else {
                    itemsCatalogo.push(hijos[0]);
                }
            }

            if (ordenGrupos) {
                itemsCatalogo.sort((a, b) => {
                    const ka = a.tipo === 'grupo' ? `g-${a.grupoEquivalenciaId}` : (a.grupoEquivalenciaId ? `g-${a.grupoEquivalenciaId}` : `p-${a.id}`);
                    const kb = b.tipo === 'grupo' ? `g-${b.grupoEquivalenciaId}` : (b.grupoEquivalenciaId ? `g-${b.grupoEquivalenciaId}` : `p-${b.id}`);
                    return (ordenGrupos.get(ka) ?? 99999) - (ordenGrupos.get(kb) ?? 99999);
                });
            } else {
                itemsCatalogo.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
            }
        }

        const count = itemsCatalogo.length;
        const productos = itemsCatalogo.slice((pagina - 1) * TAMANO_PAGINA, pagina * TAMANO_PAGINA);

        // Filtros disponibles (solo en la primera página, el resto no los necesita)
        let filtros;
        if (pagina === 1) {
            const [categorias, marcas] = await Promise.all([
                Categoria.findAll({ attributes: ['id', 'nombre'], order: [['nombre', 'ASC']] }),
                Marca.findAll({ attributes: ['id', 'nombre'], order: [['nombre', 'ASC']] }),
            ]);
            filtros = { categorias, marcas };
        }

        return NextResponse.json({ productos, total: count, pagina, paginas: Math.max(1, Math.ceil(count / TAMANO_PAGINA)), filtros });
    } catch (error) {
        console.error('B2B catálogo:', error);
        return NextResponse.json({ error: 'No se pudo cargar el catálogo' }, { status: 500 });
    }
}
