import { sequelize } from '@/models';
import { estaBajoMinimo, estadoAuditoriaGrupo } from '@/app/constants/estadoInventario';

// Estado de un conjunto de existencias frente a su mínimo:
//   agotado: no queda nada · bajo: hay, pero en o por debajo del mínimo · ok: por encima del mínimo
export const estadoDe = (stock, minimo) => {
    const s = Number(stock) || 0;
    if (s <= 0) return 'agotado';
    return s <= (Number(minimo) || 0) ? 'bajo' : 'ok';
};

// Agregados de los grupos de equivalencia: el stock que importa es la SUMA de los hermanos y el
// mínimo que importa es el del grupo (stockMinimoGlobal), no el de cada producto.
// Incluye el semáforo de auditoría/fallas:
//   - nFalla: productos marcados en falla (o auditados con stock <= 0)
//   - nAuditados: productos auditados con stock > 0
//   - nPendientes: productos sin auditar y no en falla
// Devuelve un Map(id -> grupo). Con `ids` solo consulta esos grupos.
export async function cargarGrupos(ids) {
    const lista = ids ? [...new Set(ids)].map(Number).filter(Number.isInteger) : null;
    if (lista && lista.length === 0) return new Map();
    const filtro = lista ? `WHERE g."id" IN (${lista.join(',')})` : '';

    const filas = await sequelize.query(
        `SELECT g."id", g."nombre", g."imagen", g."stockMinimoGlobal", g."categoriaId", c."nombre" AS "categoria",
                COALESCE(SUM(CASE WHEN COALESCE(p."enFalla", false) = true OR (p."inventarioAuditado" = true AND p."stockAlmacen" <= 0) THEN 0 ELSE p."stockAlmacen" END), 0)::float AS "stockTotal",
                COUNT(p."id")::int AS "nProductos",
                COUNT(p."id") FILTER (WHERE COALESCE(p."enFalla", false) = true OR (p."inventarioAuditado" = true AND p."stockAlmacen" <= 0))::int AS "nFalla",
                COUNT(p."id") FILTER (WHERE COALESCE(p."enFalla", false) = false AND p."inventarioAuditado" = true AND p."stockAlmacen" > 0)::int AS "nAuditados",
                COUNT(p."id") FILTER (WHERE COALESCE(p."enFalla", false) = false AND p."inventarioAuditado" = false)::int AS "nPendientes",
                MAX(p."updatedAt") AS "actualizado"
         FROM "GruposEquivalencia" g
         LEFT JOIN "Productos" p ON p."grupoEquivalenciaId" = g."id"
         LEFT JOIN "Categorias" c ON c."id" = g."categoriaId"
         ${filtro}
         GROUP BY g."id", c."nombre"`,
        { type: 'SELECT' }
    );

    return new Map(filas.map((g) => {
        const stockMinimoGlobal = Number(g.stockMinimoGlobal) || 0;
        const stockTotal = Number(g.stockTotal) || 0;
        const nProductos = Number(g.nProductos) || 0;
        const nFalla = Number(g.nFalla) || 0;
        const nAuditados = Number(g.nAuditados) || 0;
        const nPendientes = Number(g.nPendientes) || 0;
        const estadoAuditoria = estadoAuditoriaGrupo({ nProductos, nAuditados, nFalla, nPendientes, stockTotal });
        const parcial = estadoAuditoria === 'pendiente' && (nAuditados + nFalla) > 0;
        const bajoMinimo = estaBajoMinimo(stockTotal, stockMinimoGlobal, estadoAuditoria);
        return [
            g.id,
            {
                ...g,
                stockTotal,
                stockMinimoGlobal,
                nProductos,
                nFalla,
                nAuditados,
                nPendientes,
                estadoAuditoria,
                parcial,
                bajoMinimo,
                estado: estadoDe(stockTotal, stockMinimoGlobal),
            },
        ];
    }));
}
