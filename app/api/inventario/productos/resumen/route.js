import { NextResponse } from 'next/server';
import { sequelize } from '@/models';
import { requerirStaff } from '../../_lib';

// GET /api/inventario/productos/resumen  -> indicadores globales (una sola consulta)
// Un grupo de equivalencia cuenta UNA vez (su stock es la suma de los hermanos y su mínimo es el del grupo);
// los productos sueltos cuentan con su propio mínimo.
// Semáforo:
//   - enFalla (rojo): grupos con todos sus hijos en falla/0, o sueltos en falla/0
//   - auditados (verde): grupos sin pendientes y stock > 0, o sueltos auditados y stock > 0
//   - pendientes (naranja): grupos con al menos un hijo sin auditar, o sueltos sin auditar
export async function GET() {
    try {
        const { error } = await requerirStaff();
        if (error) return error;

        const [[r]] = await sequelize.query(`
            WITH g AS (
                SELECT gr."id",
                       gr."stockMinimoGlobal" AS minimo,
                       COALESCE(SUM(CASE WHEN COALESCE(p."enFalla", false) = true OR (p."inventarioAuditado" = true AND p."stockAlmacen" <= 0) THEN 0 ELSE p."stockAlmacen" END), 0) AS total,
                       COUNT(p."id")::int AS n,
                       COUNT(p."id") FILTER (WHERE COALESCE(p."enFalla", false) = true OR (p."inventarioAuditado" = true AND p."stockAlmacen" <= 0))::int AS n_falla,
                       COUNT(p."id") FILTER (WHERE COALESCE(p."enFalla", false) = false AND p."inventarioAuditado" = true AND p."stockAlmacen" > 0)::int AS n_aud,
                       COUNT(p."id") FILTER (WHERE COALESCE(p."enFalla", false) = false AND p."inventarioAuditado" = false)::int AS n_pend
                FROM "GruposEquivalencia" gr
                JOIN "Productos" p ON p."grupoEquivalenciaId" = gr."id"
                GROUP BY gr."id", gr."stockMinimoGlobal"
            ), g_est AS (
                SELECT *,
                       CASE
                           WHEN n > 0 AND (n_falla = n OR (n_pend = 0 AND total <= 0)) THEN 'falla'
                           WHEN n > 0 AND n_pend = 0 AND n_aud > 0 AND total > 0 THEN 'auditado'
                           ELSE 'pendiente'
                       END AS est
                FROM g
            ), s AS (
                SELECT *,
                       CASE
                           WHEN COALESCE("enFalla", false) = true OR ("inventarioAuditado" = true AND "stockAlmacen" <= 0) THEN 'falla'
                           WHEN "inventarioAuditado" = true THEN 'auditado'
                           ELSE 'pendiente'
                       END AS est
                FROM "Productos" WHERE "grupoEquivalenciaId" IS NULL
            )
            SELECT
              (SELECT COUNT(*)::int FROM "Productos") AS total,
              ((SELECT COUNT(*)::int FROM s) + (SELECT COUNT(*)::int FROM g_est)) AS "totalEntradas",
              (SELECT COALESCE(SUM("stockAlmacen" * "costoUsd"), 0)::float FROM "Productos") AS valor,
              ((SELECT COUNT(*)::int FROM s WHERE est = 'falla') + (SELECT COUNT(*)::int FROM g_est WHERE est = 'falla')) AS "enFalla",
              ((SELECT COUNT(*)::int FROM s WHERE est = 'falla') + (SELECT COUNT(*)::int FROM g_est WHERE est = 'falla')) AS agotados,
              ((SELECT COUNT(*)::int FROM s WHERE est = 'auditado') + (SELECT COUNT(*)::int FROM g_est WHERE est = 'auditado')) AS auditados,
              ((SELECT COUNT(*)::int FROM s WHERE est = 'pendiente') + (SELECT COUNT(*)::int FROM g_est WHERE est = 'pendiente')) AS pendientes,
              ((SELECT COUNT(*)::int FROM s WHERE est <> 'falla' AND "stockMinimo" > 0 AND "stockAlmacen" > 0 AND "stockAlmacen" <= "stockMinimo")
                + (SELECT COUNT(*)::int FROM g_est WHERE est <> 'falla' AND minimo > 0 AND total > 0 AND total <= minimo)) AS bajos,
              (SELECT COUNT(*)::int FROM "Productos" WHERE "porcentajeDescuento" > 0) AS ofertas,
              (SELECT COUNT(*)::int FROM g_est) AS grupos,
              (SELECT COUNT(*)::int FROM "Productos" WHERE COALESCE("enFalla", false) = true OR ("inventarioAuditado" = true AND "stockAlmacen" <= 0)) AS "productosEnFalla",
              (SELECT COUNT(*)::int FROM "Productos" WHERE COALESCE("enFalla", false) = false AND "inventarioAuditado" = true AND "stockAlmacen" > 0) AS "productosAuditados",
              (SELECT COUNT(*)::int FROM "Productos" WHERE COALESCE("enFalla", false) = false AND "inventarioAuditado" = false) AS "productosPendientes"
        `);
        return NextResponse.json(r);
    } catch (err) {
        console.error('Error en resumen de inventario:', err);
        return NextResponse.json({ error: 'Error al calcular el resumen' }, { status: 500 });
    }
}
