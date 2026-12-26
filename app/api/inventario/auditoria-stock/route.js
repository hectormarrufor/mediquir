import { NextResponse } from 'next/server';
import { Op } from 'sequelize';
import { AuditoriaInventario, Categoria, Empleado, GrupoEquivalencia, Marca, Producto, User, sequelize } from '@/models';
import { puedeEditarInventario, requerirStaff } from '../_lib';
import { cargarGrupos } from '../_grupos';
import {
    ajustarStockAuditado,
    asegurarColumnasInventarioFallas,
    auditarProductos,
    marcarEnFalla,
    revertirAuditoria,
} from '../_estadoStock';
import { estaEnFalla, estadoAuditoriaProducto } from '@/app/constants/estadoInventario';
import { emitirRealtime } from '@/app/api/_lib/realtime';
import { notificarCabezas } from '@/app/handlers/notificar';
import { invalidarCacheCatalogoPublico } from '@/app/api/productos/_cachePublico';

export const dynamic = 'force-dynamic';

const MAX_MINUTOS_REVERTIR_VENDEDOR = 30;
const TAM_PAGINA = 25;

// IMPORTANTE: Esta ruta es accesible a TODOS los empleados (incluidos vendedores) para reportar fallas
// y registrar conteos físicos durante la campaña de inventario. NUNCA debe seleccionar ni devolver costos
// ni precios de venta (costoUsd, precio6, precio7).

const nombreUsuario = (u) => {
    if (!u) return null;
    if (u.empleado) return `${u.empleado.nombre || ''} ${u.empleado.apellido || ''}`.trim() || u.user;
    return u.user || null;
};

const like = (t) => `%${String(t).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

const ATRIBUTOS_SEGUROS = [
    'id', 'codigo', 'nombre', 'imagen', 'stockAlmacen',
    'inventarioAuditado', 'inventarioAuditadoAt', 'inventarioAuditadoPorId',
    'enFalla', 'fallaReportadaAt', 'fallaReportadaPorId',
    'presentacion', 'unidadesPorCaja', 'cajasPorBulto', 'unidadesPorBulto',
    'categoriaId', 'marcaId', 'grupoEquivalenciaId',
];

const INCLUDE_SEGURO = [
    { model: Marca, as: 'marca', attributes: ['id', 'nombre', 'imagen'] },
    { model: Categoria, as: 'categoria', attributes: ['id', 'nombre'] },
];

function serializarProducto(p) {
    const j = p.toJSON ? p.toJSON() : p;
    const stock = Number(j.stockAlmacen) || 0;
    const enFalla = estaEnFalla(j);
    const estadoAuditoria = estadoAuditoriaProducto(j);
    return {
        id: j.id,
        codigo: j.codigo,
        nombre: j.nombre,
        imagen: j.imagen || null,
        marca: j.marca?.nombre || null,
        marcaImagen: j.marca?.imagen || null,
        categoriaId: j.categoriaId || null,
        categoria: j.categoria?.nombre || null,
        grupoEquivalenciaId: j.grupoEquivalenciaId || null,
        stock,
        auditado: Boolean(j.inventarioAuditado),
        auditadoAt: j.inventarioAuditadoAt || null,
        enFalla,
        fallaReportadaAt: j.fallaReportadaAt || null,
        fallaReportadaPorId: j.fallaReportadaPorId || null,
        estadoAuditoria,
        presentacion: j.presentacion || 'unidad',
        unidadesPorCaja: j.unidadesPorCaja ? Number(j.unidadesPorCaja) : null,
        cajasPorBulto: j.cajasPorBulto ? Number(j.cajasPorBulto) : null,
        unidadesPorBulto: j.unidadesPorBulto ? Number(j.unidadesPorBulto) : null,
    };
}

async function calcularResumenGlobal() {
    const [[r]] = await sequelize.query(`
        WITH g AS (
            SELECT gr."id",
                   COALESCE(SUM(CASE WHEN COALESCE(p."enFalla", false) = true OR (p."inventarioAuditado" = true AND p."stockAlmacen" <= 0) THEN 0 ELSE p."stockAlmacen" END), 0) AS total,
                   COUNT(p."id")::int AS n,
                   COUNT(p."id") FILTER (WHERE COALESCE(p."enFalla", false) = true OR (p."inventarioAuditado" = true AND p."stockAlmacen" <= 0))::int AS n_falla,
                   COUNT(p."id") FILTER (WHERE COALESCE(p."enFalla", false) = false AND p."inventarioAuditado" = true AND p."stockAlmacen" > 0)::int AS n_aud,
                   COUNT(p."id") FILTER (WHERE COALESCE(p."enFalla", false) = false AND p."inventarioAuditado" = false)::int AS n_pend
            FROM "GruposEquivalencia" gr
            JOIN "Productos" p ON p."grupoEquivalenciaId" = gr."id"
            GROUP BY gr."id"
        ), g_est AS (
            SELECT CASE
                       WHEN n > 0 AND (n_falla = n OR (n_pend = 0 AND total <= 0)) THEN 'falla'
                       WHEN n > 0 AND n_pend = 0 AND n_aud > 0 AND total > 0 THEN 'auditado'
                       ELSE 'pendiente'
                   END AS est
            FROM g
        ), s AS (
            SELECT CASE
                       WHEN COALESCE("enFalla", false) = true OR ("inventarioAuditado" = true AND "stockAlmacen" <= 0) THEN 'falla'
                       WHEN "inventarioAuditado" = true THEN 'auditado'
                       ELSE 'pendiente'
                   END AS est
            FROM "Productos" WHERE "grupoEquivalenciaId" IS NULL
        )
        SELECT
            ((SELECT COUNT(*)::int FROM s) + (SELECT COUNT(*)::int FROM g_est)) AS total,
            ((SELECT COUNT(*)::int FROM s WHERE est = 'auditado') + (SELECT COUNT(*)::int FROM g_est WHERE est = 'auditado')) AS auditados,
            ((SELECT COUNT(*)::int FROM s WHERE est = 'pendiente') + (SELECT COUNT(*)::int FROM g_est WHERE est = 'pendiente')) AS pendientes,
            ((SELECT COUNT(*)::int FROM s WHERE est = 'falla') + (SELECT COUNT(*)::int FROM g_est WHERE est = 'falla')) AS "enFalla",
            (SELECT COUNT(*)::int FROM "Productos") AS "totalProductos",
            (SELECT COUNT(*)::int FROM "Productos" WHERE COALESCE("enFalla", false) = false AND "inventarioAuditado" = true AND "stockAlmacen" > 0) AS "productosAuditados",
            (SELECT COUNT(*)::int FROM "Productos" WHERE COALESCE("enFalla", false) = false AND "inventarioAuditado" = false) AS "productosPendientes",
            (SELECT COUNT(*)::int FROM "Productos" WHERE COALESCE("enFalla", false) = true OR ("inventarioAuditado" = true AND "stockAlmacen" <= 0)) AS "productosEnFalla"
    `);
    return r;
}

async function calcularAvancePorCategoria() {
    const filas = await sequelize.query(`
        WITH g AS (
            SELECT gr."id",
                   gr."categoriaId",
                   COALESCE(SUM(CASE WHEN COALESCE(p."enFalla", false) = true OR (p."inventarioAuditado" = true AND p."stockAlmacen" <= 0) THEN 0 ELSE p."stockAlmacen" END), 0) AS total,
                   COUNT(p."id")::int AS n,
                   COUNT(p."id") FILTER (WHERE COALESCE(p."enFalla", false) = true OR (p."inventarioAuditado" = true AND p."stockAlmacen" <= 0))::int AS n_falla,
                   COUNT(p."id") FILTER (WHERE COALESCE(p."enFalla", false) = false AND p."inventarioAuditado" = true AND p."stockAlmacen" > 0)::int AS n_aud,
                   COUNT(p."id") FILTER (WHERE COALESCE(p."enFalla", false) = false AND p."inventarioAuditado" = false)::int AS n_pend
            FROM "GruposEquivalencia" gr
            JOIN "Productos" p ON p."grupoEquivalenciaId" = gr."id"
            GROUP BY gr."id", gr."categoriaId"
        ), renglones AS (
            SELECT "categoriaId",
                   CASE
                       WHEN n > 0 AND (n_falla = n OR (n_pend = 0 AND total <= 0)) THEN 'falla'
                       WHEN n > 0 AND n_pend = 0 AND n_aud > 0 AND total > 0 THEN 'auditado'
                       ELSE 'pendiente'
                   END AS est
            FROM g
            UNION ALL
            SELECT "categoriaId",
                   CASE
                       WHEN COALESCE("enFalla", false) = true OR ("inventarioAuditado" = true AND "stockAlmacen" <= 0) THEN 'falla'
                       WHEN "inventarioAuditado" = true THEN 'auditado'
                       ELSE 'pendiente'
                   END AS est
            FROM "Productos" WHERE "grupoEquivalenciaId" IS NULL
        )
        SELECT r."categoriaId" AS id,
               COALESCE(c."nombre", 'Sin categoría') AS nombre,
               COUNT(*)::int AS total,
               COUNT(*) FILTER (WHERE r.est = 'auditado')::int AS auditados,
               COUNT(*) FILTER (WHERE r.est = 'falla')::int AS "enFalla",
               COUNT(*) FILTER (WHERE r.est = 'pendiente')::int AS pendientes
        FROM renglones r
        LEFT JOIN "Categorias" c ON c."id" = r."categoriaId"
        GROUP BY r."categoriaId", c."nombre"
        ORDER BY pendientes DESC, nombre ASC
    `, { type: sequelize.QueryTypes.SELECT });

    return filas.map((f) => {
        const total = Number(f.total) || 0;
        const revisados = (Number(f.auditados) || 0) + (Number(f.enFalla) || 0);
        return {
            id: f.id,
            nombre: f.nombre,
            total,
            auditados: Number(f.auditados) || 0,
            enFalla: Number(f.enFalla) || 0,
            pendientes: Number(f.pendientes) || 0,
            pctRevisado: total > 0 ? Math.round((revisados / total) * 1000) / 10 : 0,
        };
    });
}

async function mapaUsuariosPorId(ids) {
    const unicos = [...new Set((ids || []).map(Number).filter((x) => Number.isInteger(x) && x > 0))];
    if (!unicos.length) return new Map();
    const users = await User.findAll({
        where: { id: unicos },
        attributes: ['id', 'user'],
        include: [{ model: Empleado, as: 'empleado', attributes: ['nombre', 'apellido'] }],
    });
    return new Map(users.map((u) => [Number(u.id), nombreUsuario(u)]));
}

// GET /api/inventario/auditoria-stock
//   ?grupoId=ID                                -> devuelve un grupo con TODOS sus hermanos (para el modal de la hoja)
//   ?vista=grupos&q=...&categoriaId=...&estado=pendiente|auditado|falla|todos&pagina=1
//   ?vista=fallas&q=...&categoriaId=...        -> hoja de fallas activas (stock 0 / rojo)
//   ?vista=historial                           -> últimos 100 registros de AuditoriasInventario
export async function GET(request) {
    const { sesion, error } = await requerirStaff();
    if (error) return error;

    try {
        await asegurarColumnasInventarioFallas();
        const esEditor = await puedeEditarInventario(sesion);
        const usuarioId = Number(sesion.id);
        const sp = new URL(request.url).searchParams;

        // Modo modal: un grupo específico con todos sus hermanos frescos
        const grupoIdParam = Number(sp.get('grupoId')) || 0;
        if (grupoIdParam > 0) {
            const [gruposMap, hermanosRaw] = await Promise.all([
                cargarGrupos([grupoIdParam]),
                Producto.findAll({
                    where: { grupoEquivalenciaId: grupoIdParam },
                    attributes: ATRIBUTOS_SEGUROS,
                    include: INCLUDE_SEGURO,
                    order: [['nombre', 'ASC']],
                }),
            ]);
            const grupo = gruposMap.get(grupoIdParam);
            if (!grupo) return NextResponse.json({ error: 'Grupo no encontrado' }, { status: 404 });
            return NextResponse.json({
                grupo,
                productos: hermanosRaw.map(serializarProducto),
                esEditor,
                usuarioId,
            });
        }

        const vista = ['grupos', 'fallas', 'historial'].includes(sp.get('vista')) ? sp.get('vista') : 'grupos';
        const qTexto = String(sp.get('q') || '').trim().slice(0, 100);
        const categoriaId = Number(sp.get('categoriaId')) || null;

        // Modo historial de auditorías y fallas
        if (vista === 'historial') {
            const [resumen, logs] = await Promise.all([
                calcularResumenGlobal(),
                AuditoriaInventario.findAll({
                    include: [
                        {
                            model: Producto,
                            as: 'producto',
                            attributes: ['id', 'codigo', 'nombre'],
                            include: [{ model: Marca, as: 'marca', attributes: ['nombre'] }],
                        },
                        { model: GrupoEquivalencia, as: 'grupoEquivalencia', attributes: ['id', 'nombre'] },
                        {
                            model: User,
                            as: 'usuario',
                            attributes: ['id', 'user'],
                            include: [{ model: Empleado, as: 'empleado', attributes: ['nombre', 'apellido'] }],
                        },
                    ],
                    order: [['createdAt', 'DESC'], ['id', 'DESC']],
                    limit: 100,
                }),
            ]);
            const ahora = Date.now();
            const limiteMs = MAX_MINUTOS_REVERTIR_VENDEDOR * 60 * 1000;
            const ultimoPorProducto = new Map();
            logs.forEach((l) => {
                if (!ultimoPorProducto.has(l.productoId)) ultimoPorProducto.set(l.productoId, l.id);
            });
            return NextResponse.json({
                resumen,
                esEditor,
                usuarioId,
                historial: logs.map((l) => {
                    const esUltimo = ultimoPorProducto.get(l.productoId) === l.id;
                    const esReciente = ahora - new Date(l.createdAt).getTime() <= limiteMs;
                    const puedeRevertir = esUltimo && l.accion !== 'REVERTIR' && ['FALLA', 'AUDITORIA'].includes(l.accion)
                        && (esEditor || (Number(l.usuarioId) === usuarioId && esReciente));
                    return {
                        id: l.id,
                        productoId: l.productoId,
                        productoCodigo: l.producto?.codigo || null,
                        productoNombre: l.producto?.nombre || 'Producto eliminado',
                        marca: l.producto?.marca?.nombre || null,
                        grupoEquivalenciaId: l.grupoEquivalenciaId,
                        grupoNombre: l.grupoEquivalencia?.nombre || null,
                        accion: l.accion,
                        stockAnterior: Number(l.stockAnterior) || 0,
                        stockNuevo: Number(l.stockNuevo) || 0,
                        auditadoAnterior: Boolean(l.auditadoAnterior),
                        auditadoNuevo: Boolean(l.auditadoNuevo),
                        enFallaAnterior: Boolean(l.enFallaAnterior),
                        enFallaNuevo: Boolean(l.enFallaNuevo),
                        usuarioId: l.usuarioId,
                        usuarioNombre: nombreUsuario(l.usuario) || (l.accion === 'AGOTADO_VENTA' ? 'Sistema (Venta)' : '—'),
                        nota: l.nota || null,
                        createdAt: l.createdAt,
                        puedeRevertir,
                    };
                }),
            });
        }

        // Construir filtro de búsqueda seguro
        const and = [];
        qTexto.split(/\s+/).filter(Boolean).forEach((palabra) => {
            const pat = like(palabra);
            and.push({
                [Op.or]: [
                    { nombre: { [Op.iLike]: pat } },
                    { codigo: { [Op.iLike]: pat } },
                    { codigoBarras: { [Op.iLike]: pat } },
                    { codigoBarrasCaja: { [Op.iLike]: pat } },
                    { codigoBarrasBulto: { [Op.iLike]: pat } },
                    { '$marca.nombre$': { [Op.iLike]: pat } },
                    sequelize.literal(`EXISTS (SELECT 1 FROM "GruposEquivalencia" g WHERE g."id" = "Producto"."grupoEquivalenciaId" AND g."nombre" ILIKE ${sequelize.escape(pat)})`),
                ],
            });
        });
        if (categoriaId) and.push({ categoriaId });
        const whereProd = and.length ? { [Op.and]: and } : {};

        // Modo Hoja de Fallas (todo lo que está en 0 / rojo)
        if (vista === 'fallas') {
            const [resumen, categorias, gruposMap, coincidencias] = await Promise.all([
                calcularResumenGlobal(),
                Categoria.findAll({ attributes: ['id', 'nombre'], order: [['nombre', 'ASC']], raw: true }),
                cargarGrupos(),
                Producto.findAll({
                    where: {
                        ...whereProd,
                        [Op.or]: [
                            { enFalla: true },
                            { inventarioAuditado: true, stockAlmacen: { [Op.lte]: 0 } },
                        ],
                    },
                    attributes: ATRIBUTOS_SEGUROS,
                    include: INCLUDE_SEGURO,
                    order: [['fallaReportadaAt', 'DESC NULLS LAST'], ['nombre', 'ASC']],
                    subQuery: false,
                }),
            ]);

            const usersMap = await mapaUsuariosPorId(coincidencias.map((p) => p.fallaReportadaPorId));
            const gruposFalla = [];
            const marcasFallaEnGrupoActivo = [];
            const sueltosFalla = [];
            const porGrupo = new Map();

            for (const raw of coincidencias) {
                const p = serializarProducto(raw);
                p.fallaReportadaPor = usersMap.get(Number(p.fallaReportadaPorId)) || null;
                if (p.grupoEquivalenciaId && gruposMap.has(p.grupoEquivalenciaId)) {
                    const g = gruposMap.get(p.grupoEquivalenciaId);
                    if (g.estadoAuditoria === 'falla') {
                        if (!porGrupo.has(g.id)) porGrupo.set(g.id, { grupo: g, hijos: [] });
                        porGrupo.get(g.id).hijos.push(p);
                    } else {
                        marcasFallaEnGrupoActivo.push({ ...p, grupoNombre: g.nombre, stockGrupo: g.stockTotal });
                    }
                } else {
                    sueltosFalla.push(p);
                }
            }
            for (const item of porGrupo.values()) {
                const ultFecha = item.hijos
                    .map((h) => h.fallaReportadaAt)
                    .filter(Boolean)
                    .sort((a, b) => new Date(b) - new Date(a))[0] || null;
                const reporto = item.hijos.find((h) => h.fallaReportadaPor)?.fallaReportadaPor || null;
                gruposFalla.push({
                    ...item.grupo,
                    fallaReportadaAt: ultFecha,
                    fallaReportadaPor: reporto,
                    hijos: item.hijos,
                });
            }
            gruposFalla.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));

            return NextResponse.json({
                resumen,
                categorias,
                esEditor,
                usuarioId,
                gruposFalla,
                sueltosFalla,
                marcasFallaEnGrupoActivo,
            });
        }

        // Modo principal: vista=grupos (agrupado por GrupoEquivalencia + productos sueltos)
        const estado = ['pendiente', 'auditado', 'falla'].includes(sp.get('estado')) ? sp.get('estado') : 'todos';
        const forzarEstado = sp.get('forzarEstado') === '1';
        const pagina = Math.max(1, parseInt(sp.get('pagina'), 10) || 1);

        const [resumen, categorias, avanceCategorias, gruposMap, coincidencias] = await Promise.all([
            calcularResumenGlobal(),
            Categoria.findAll({ attributes: ['id', 'nombre'], order: [['nombre', 'ASC']], raw: true }),
            calcularAvancePorCategoria(),
            cargarGrupos(),
            Producto.findAll({
                where: whereProd,
                attributes: ['id', 'grupoEquivalenciaId'],
                include: [{ model: Marca, as: 'marca', attributes: [] }],
                subQuery: false,
                raw: true,
            }),
        ]);

        const idsGruposMatch = new Set();
        const idsSueltosMatch = new Set();
        for (const r of coincidencias) {
            if (r.grupoEquivalenciaId && gruposMap.has(Number(r.grupoEquivalenciaId))) {
                idsGruposMatch.add(Number(r.grupoEquivalenciaId));
            } else {
                idsSueltosMatch.add(Number(r.id));
            }
        }

        // Traemos productos completos para construir entradas sin partir ningún grupo
        const orCarga = [];
        if (idsGruposMatch.size) orCarga.push({ grupoEquivalenciaId: { [Op.in]: [...idsGruposMatch] } });
        if (idsSueltosMatch.size) orCarga.push({ id: { [Op.in]: [...idsSueltosMatch] } });

        const productosRaw = orCarga.length
            ? await Producto.findAll({
                where: { [Op.or]: orCarga },
                attributes: ATRIBUTOS_SEGUROS,
                include: INCLUDE_SEGURO,
                order: [['nombre', 'ASC']],
            })
            : [];

        const porGrupo = new Map();
        const entradas = [];
        for (const raw of productosRaw) {
            const p = serializarProducto(raw);
            if (p.grupoEquivalenciaId && gruposMap.has(p.grupoEquivalenciaId)) {
                if (!porGrupo.has(p.grupoEquivalenciaId)) porGrupo.set(p.grupoEquivalenciaId, []);
                porGrupo.get(p.grupoEquivalenciaId).push(p);
            } else {
                entradas.push({
                    tipo: 'producto',
                    id: `p-${p.id}`,
                    nombreOrden: p.nombre.toLowerCase(),
                    estadoAuditoria: p.estadoAuditoria,
                    producto: p,
                });
            }
        }
        for (const [gid, hijos] of porGrupo.entries()) {
            const grupo = gruposMap.get(gid);
            entradas.push({
                tipo: 'grupo',
                id: `g-${gid}`,
                nombreOrden: String(grupo.nombre || '').toLowerCase(),
                estadoAuditoria: grupo.estadoAuditoria,
                grupo,
                productos: hijos,
            });
        }

        // Al escribir en el buscador (o escanear), buscamos en TODOS los estados para no ocultar productos verdes que se acabaron físicamente
        const buscoEnTodos = Boolean(qTexto && estado !== 'todos' && !forzarEstado);
        const filtradas = (estado === 'todos' || buscoEnTodos) ? entradas : entradas.filter((e) => e.estadoAuditoria === estado);
        const prioridad = { pendiente: 0, falla: 1, auditado: 2 };
        filtradas.sort((a, b) => (estado === 'todos' || buscoEnTodos ? (prioridad[a.estadoAuditoria] - prioridad[b.estadoAuditoria]) : 0) || a.nombreOrden.localeCompare(b.nombreOrden, 'es'));

        const total = filtradas.length;
        const paginas = Math.max(1, Math.ceil(total / TAM_PAGINA));
        const paginaActual = Math.min(pagina, paginas);
        const entries = filtradas.slice((paginaActual - 1) * TAM_PAGINA, paginaActual * TAM_PAGINA);

        return NextResponse.json({
            resumen,
            categorias,
            avanceCategorias,
            buscoEnTodos,
            total,
            pagina: paginaActual,
            paginas,
            esEditor,
            usuarioId,
            entries,
        });
    } catch (e) {
        console.error('Auditoría de stock (GET):', e);
        return NextResponse.json({ error: 'No se pudo cargar la lista' }, { status: 500 });
    }
}

// POST /api/inventario/auditoria-stock
// Acciones:
//   - REPORTAR_FALLA   : { accion, grupoId? , productoId?, nota? }
//   - AUDITAR_GRUPO    : { accion, grupoId, conteos: [{ productoId, stockReal, esperado? }], forzar?, nota? }
//   - AUDITAR_PRODUCTO : { accion, productoId, stockReal, esperado?, forzar?, nota? } (o sin accion, compatibilidad)
//   - REVERTIR         : { accion, grupoId?, productoId?, nota? } (o { productoId, quitar: true }, compatibilidad)
export async function POST(request) {
    const { sesion, error } = await requerirStaff();
    if (error) return error;

    try {
        await asegurarColumnasInventarioFallas();
        const body = await request.json();
        const usuarioId = Number(sesion.id);
        const esEditor = await puedeEditarInventario(sesion);
        const accion = body.accion || (body.quitar ? 'REVERTIR' : 'AUDITAR_PRODUCTO');

        const t = await sequelize.transaction();
        let resultado;
        let notifFalla = null;
        let recargarGrupoId = null;
        try {
            if (accion === 'REPORTAR_FALLA') {
                const grupoId = body.grupoId ? Number(body.grupoId) : null;
                const productoId = body.productoId ? Number(body.productoId) : null;
                if (!grupoId && !productoId) {
                    await t.rollback();
                    return NextResponse.json({ error: 'Indica el grupo o el producto en falla' }, { status: 400 });
                }
                const afectados = await marcarEnFalla({
                    productoIds: productoId ? [productoId] : [],
                    grupoId,
                    usuarioId,
                    nota: body.nota || null,
                    transaction: t,
                });
                let nombreObjetivo = afectados[0]?.nombre || 'Producto';
                if (grupoId) {
                    const g = await GrupoEquivalencia.findByPk(grupoId, { attributes: ['nombre'], transaction: t });
                    if (g) nombreObjetivo = `${g.nombre} (${afectados.length} marca(s))`;
                }
                const reporto = [sesion.nombre, sesion.apellido].filter(Boolean).join(' ') || sesion.user || 'Un empleado';
                notifFalla = { nombreObjetivo, reporto };
                resultado = { success: true, accion, afectados: afectados.length };
            } else if (accion === 'AUDITAR_GRUPO') {
                const grupoId = Number(body.grupoId);
                if (!grupoId) {
                    await t.rollback();
                    return NextResponse.json({ error: 'Grupo inválido' }, { status: 400 });
                }
                const r = await auditarProductos({
                    conteos: body.conteos,
                    grupoId,
                    usuarioId,
                    nota: body.nota || null,
                    forzar: Boolean(body.forzar),
                    transaction: t,
                });
                if (r.conflicto) {
                    await t.rollback();
                    return NextResponse.json({
                        error: `Mientras contabas cambió el stock de ${r.cambios.length} marca(s). Revisa los valores actuales y confirma de nuevo.`,
                        cambio: true,
                        cambios: r.cambios,
                    }, { status: 409 });
                }
                recargarGrupoId = grupoId;
                resultado = { success: true, accion, grupo: null, auditados: r.productos.length };
            } else if (accion === 'AUDITAR_PRODUCTO') {
                const productoId = Number(body.productoId);
                if (!productoId) {
                    await t.rollback();
                    return NextResponse.json({ error: 'Producto inválido' }, { status: 400 });
                }
                const r = await auditarProductos({
                    conteos: [{ productoId, stockReal: body.stockReal, esperado: body.esperado }],
                    usuarioId,
                    nota: body.nota || null,
                    forzar: Boolean(body.forzar),
                    transaction: t,
                });
                if (r.conflicto) {
                    await t.rollback();
                    const c = r.cambios[0];
                    return NextResponse.json({
                        error: `Mientras contabas, el stock de "${c.nombre}" cambió de ${c.stockAnterior} a ${c.stockActual} (hubo una venta, un empaque o una compra). Si tu conteo ya considera eso, confirma de nuevo.`,
                        cambio: true,
                        stockActual: c.stockActual,
                        cambios: r.cambios,
                    }, { status: 409 });
                }
                const p = r.productos[0];
                resultado = {
                    success: true,
                    accion,
                    auditado: Boolean(p.inventarioAuditado),
                    enFalla: estaEnFalla(p),
                    estadoAuditoria: estadoAuditoriaProducto(p),
                    stock: Number(p.stockAlmacen),
                };
            } else if (accion === 'AJUSTAR_STOCK') {
                if (!esEditor) {
                    await t.rollback();
                    return NextResponse.json({ error: 'Solo administración o encargados de inventario pueden registrar ajustes por merma o daño.' }, { status: 403 });
                }
                const productoId = Number(body.productoId);
                if (!productoId) {
                    await t.rollback();
                    return NextResponse.json({ error: 'Producto inválido' }, { status: 400 });
                }
                const r = await ajustarStockAuditado({
                    productoId,
                    delta: body.delta,
                    motivo: body.motivo,
                    nota: body.nota || null,
                    usuarioId,
                    transaction: t,
                });
                resultado = {
                    success: true,
                    accion,
                    stockAnterior: r.stockAnterior,
                    stockNuevo: r.stockNuevo,
                    enFalla: r.enFalla,
                };
            } else if (accion === 'REVERTIR') {
                const grupoId = body.grupoId ? Number(body.grupoId) : null;
                const productoId = body.productoId ? Number(body.productoId) : null;
                if (!grupoId && !productoId) {
                    await t.rollback();
                    return NextResponse.json({ error: 'Indica el grupo o el producto a revertir' }, { status: 400 });
                }
                const afectados = await revertirAuditoria({
                    productoIds: productoId ? [productoId] : [],
                    grupoId,
                    usuarioId,
                    esEditorOAdmin: esEditor,
                    nota: body.nota || null,
                    transaction: t,
                });
                resultado = { success: true, accion, afectados: afectados.length };
            } else {
                await t.rollback();
                return NextResponse.json({ error: 'Acción no válida' }, { status: 400 });
            }

            await t.commit();
        } catch (errTx) {
            if (!t.finished) await t.rollback();
            if (errTx.status) return NextResponse.json({ error: errTx.message }, { status: errTx.status });
            throw errTx;
        }

        if (recargarGrupoId) {
            const [grupoActualizado] = (await cargarGrupos([recargarGrupoId])).values();
            resultado.grupo = grupoActualizado || null;
        }

        invalidarCacheCatalogoPublico();
        await emitirRealtime('inventario:cambio', { motivo: `auditoria_${accion.toLowerCase()}` });

        if (notifFalla) {
            notificarCabezas({
                title: 'Falla de inventario reportada 🔴',
                body: `${notifFalla.reporto} marcó en 0 (falla): ${notifFalla.nombreObjetivo}.`,
                url: '/superuser/inventario/auditar-stock?vista=fallas',
                tipo: 'Alerta',
            }).catch((e) => console.error('No se pudo avisar la falla:', e?.message));
        }

        return NextResponse.json(resultado);
    } catch (e) {
        console.error('Auditoría de stock (POST):', e);
        return NextResponse.json({ error: e.message || 'No se pudo guardar' }, { status: 500 });
    }
}
