import { NextResponse } from 'next/server';
import sequelize from '@/sequelize';
import { requerirNoVendedor } from '../../_lib/acceso';
import { puedeAprobar } from '../../_lib/aprobacion';
import { DESDE_CONTROL } from '../../_lib/numeracion';
import {
    asegurarColumnasEmpaqueNotas,
    analizarEmpaquesBatch,
    sqlExcluirPorEmpacar,
    sqlExcluirDesarmado,
    sqlFacturaAnuladaTotalNc,
    sqlCantidadEfectivaDetalle,
    sqlNcActiva,
    sqlNcAfectaCxc,
} from '../../_lib/empaqueNotas';

export const dynamic = 'force-dynamic';

const USD = `(CASE WHEN v."moneda" = 'BS' THEN v."totalFinal" / NULLIF(v."tasaCambio", 0) ELSE v."totalFinal" END)`;
const SALDO_USD = (t) => `(CASE WHEN ${t}."moneda" = 'BS' THEN ${t}."saldoPendiente" / NULLIF(${t}."tasaCambio", 0) ELSE ${t}."saldoPendiente" END)`;
const DIA = `(v."createdAt" AT TIME ZONE 'America/Caracas')::date`;
const HOY = `(now() AT TIME ZONE 'America/Caracas')::date`;
const IVA_USD = `(CASE WHEN v."moneda" = 'BS' THEN v."montoIva" / NULLIF(v."tasaCambio", 0) ELSE v."montoIva" END)`;

const TTL_RESUMEN_MS = 30_000;
let cacheResumen = { t: 0, payload: null };

// Pulso del negocio para el panel de inicio: ventas de hoy y de la semana, deudas, pedidos pendientes y stock bajo
export async function GET() {
    const acceso = await requerirNoVendedor();
    if (acceso.error) return acceso.error;

    const puedeAprobarDocs = await puedeAprobar(acceso.sesion);

    if (cacheResumen.payload && Date.now() - cacheResumen.t < TTL_RESUMEN_MS) {
        return NextResponse.json({
            ...cacheResumen.payload,
            conteos: {
                porAprobar: puedeAprobarDocs ? cacheResumen.payload.conteos.porAprobar : 0,
                porImprimir: cacheResumen.payload.conteos.porImprimir,
            },
        });
    }

    try {
        await asegurarColumnasEmpaqueNotas();
        const q = (sql, replacements) => sequelize.query(sql, { replacements, type: sequelize.QueryTypes.SELECT });
        const activas = `v."statusDespacho" <> 'Cancelado'`;
        const excluirPorEmpacar = sqlExcluirPorEmpacar('v');
        const excluirDesarmado = sqlExcluirDesarmado('v');
        const anuladaTotal = sqlFacturaAnuladaTotalNc('v');
        const cantEf = sqlCantidadEfectivaDetalle('d');
        const ncModifica = `EXISTS (
            SELECT 1 FROM "NotaFiscalDetalles" nd
            JOIN "NotasFiscales" n2 ON n2."id" = nd."notaId"
            JOIN "VentaDetalles" d2 ON d2."id" = nd."ventaDetalleId"
            WHERE d2."ventaId" = v."id" AND ${sqlNcActiva('n2')} AND ${sqlNcAfectaCxc('n2')}
        )`;

        const [[ventas], serie, [cobrar], [pagar], [pedidos], porEmpacarLista, stockBajo, [fallasRow], [tienda], [iva], [alertas], [deliveryRow], [porImprimirRow]] = await Promise.all([
            q(`SELECT
                COALESCE(SUM(${USD}) FILTER (WHERE ${DIA} = ${HOY}), 0)::float AS "hoyTotal",
                COUNT(*) FILTER (WHERE ${DIA} = ${HOY})::int AS "hoyVentas",
                COALESCE(SUM(${USD}) FILTER (WHERE ${DIA} = ${HOY} - 1), 0)::float AS "ayerTotal",
                COALESCE(SUM(${USD}) FILTER (WHERE date_trunc('month', ${DIA}) = date_trunc('month', ${HOY})), 0)::float AS "mesTotal",
                COUNT(*) FILTER (WHERE date_trunc('month', ${DIA}) = date_trunc('month', ${HOY}))::int AS "mesVentas"
               FROM "Ventas" v WHERE ${activas} AND ${DIA} >= date_trunc('month', ${HOY} - 31)::date`),
            q(`SELECT to_char(d::date, 'YYYY-MM-DD') AS dia, COALESCE(s.total, 0)::float AS total
               FROM generate_series(${HOY} - 6, ${HOY}, interval '1 day') d
               LEFT JOIN (SELECT ${DIA} AS dia, SUM(${USD}) AS total FROM "Ventas" v WHERE ${activas} GROUP BY 1) s ON s.dia = d::date ORDER BY 1`),
            q(`SELECT COALESCE(SUM(${SALDO_USD('c')}), 0)::float AS total,
                COUNT(*) FILTER (WHERE c."fechaVencimiento" < ${HOY})::int AS vencidas,
                COALESCE(SUM(${SALDO_USD('c')}) FILTER (WHERE c."fechaVencimiento" < ${HOY}), 0)::float AS "montoVencido"
               FROM "CuentasPorCobrar" c WHERE c."estado" <> 'Pagado' AND c."saldoPendiente" > 0`),
            q(`SELECT COALESCE(SUM(${SALDO_USD('c')}), 0)::float AS total,
                COUNT(*) FILTER (WHERE c."fechaVencimiento" < ${HOY})::int AS vencidas,
                COUNT(*) FILTER (WHERE c."fechaVencimiento" BETWEEN ${HOY} AND ${HOY} + 7)::int AS "porVencer"
               FROM "CuentasPorPagar" c WHERE c."estado" <> 'Pagado' AND c."saldoPendiente" > 0`),
            q(`SELECT
                COUNT(*) FILTER (WHERE v."statusDespacho" IN ('Pendiente', 'Empacado', 'Parcial') AND v."tipoEntrega" <> 'sitio' AND ${excluirDesarmado} AND (v."empacadoAt" IS NOT NULL OR NOT (${anuladaTotal})))::int AS "porDespachar",
                COUNT(*) FILTER (WHERE v."statusDespacho" NOT IN ('Cancelado', 'Completado') AND v."empacadoAt" IS NOT NULL AND v."tipoEntrega" <> 'sitio' AND ${excluirDesarmado})::int AS "empacadosPorDespachar",
                COUNT(*) FILTER (WHERE v."statusDespacho" NOT IN ('Cancelado', 'Completado') AND v."empacadoAt" IS NULL AND v."tipoEntrega" <> 'sitio' AND ${excluirPorEmpacar})::int AS "porEmpacar",
                COUNT(*) FILTER (WHERE v."statusDespacho" = 'Pendiente' AND v."tipoEntrega" <> 'sitio' AND v."empacadorId" IS NULL AND v."empacadoAt" IS NULL AND ${excluirPorEmpacar})::int AS "sinAsignar"
               FROM "Ventas" v`),
            q(`SELECT v."id", v."numeroDocumento" AS numero, v."createdAt" AS fecha, v."tipoEntrega",
                      COALESCE(c."nombre", 'Cliente al detal') AS cliente,
                      v."empacadorId", v."empaqueIniciadoAt" AS "iniciadoAt",
                      COALESCE(e."nombre" || ' ' || e."apellido", u."user") AS empacador,
                      (SELECT COUNT(*)::int FROM "VentaDetalles" d WHERE d."ventaId" = v."id" AND ${cantEf} > 0) AS renglones,
                      (SELECT COALESCE(SUM(${cantEf}), 0)::int FROM "VentaDetalles" d WHERE d."ventaId" = v."id") AS articulos,
                      ${ncModifica} AS "modificadoPorNc"
               FROM "Ventas" v
               LEFT JOIN "Clientes" c ON c."id" = v."clienteId"
               LEFT JOIN "Usuarios" u ON u."id" = v."empacadorId"
               LEFT JOIN "Empleados" e ON e."id" = u."empleadoId"
               WHERE v."statusDespacho" NOT IN ('Cancelado', 'Completado')
                 AND v."empacadoAt" IS NULL
                 AND v."tipoEntrega" <> 'sitio'
                 AND (v."revisionStock" IS NULL OR v."revisionStock" <> 'PENDIENTE')
                 AND (v."verificacionPago" IS NULL OR v."verificacionPago" <> 'POR_VERIFICAR')
                 AND ${excluirPorEmpacar}
               ORDER BY v."createdAt" ASC
               LIMIT 30`),
            q(`SELECT id, nombre, stock, minimo, tipo FROM (
                 SELECT p."id"::text AS id, p."nombre",
                        (CASE WHEN p."enFalla" THEN 0 ELSE p."stockAlmacen" END)::float AS stock,
                        p."stockMinimo"::float AS minimo,
                        'producto' AS tipo
                 FROM "Productos" p
                 WHERE p."grupoEquivalenciaId" IS NULL AND p."stockMinimo" > 0
                   AND (CASE WHEN p."enFalla" THEN 0 ELSE p."stockAlmacen" END) <= p."stockMinimo"
                 UNION ALL
                 SELECT ('g-' || g."id") AS id, g."nombre",
                        COALESCE(SUM(CASE WHEN p."enFalla" OR (p."inventarioAuditado" AND p."stockAlmacen" <= 0) THEN 0 ELSE p."stockAlmacen" END), 0)::float AS stock,
                        g."stockMinimoGlobal"::float AS minimo,
                        'grupo' AS tipo
                 FROM "GruposEquivalencia" g
                 JOIN "Productos" p ON p."grupoEquivalenciaId" = g."id"
                 WHERE g."stockMinimoGlobal" > 0
                 GROUP BY g."id", g."nombre", g."stockMinimoGlobal"
                 HAVING COALESCE(SUM(CASE WHEN p."enFalla" OR (p."inventarioAuditado" AND p."stockAlmacen" <= 0) THEN 0 ELSE p."stockAlmacen" END), 0) <= g."stockMinimoGlobal"
               ) x
               ORDER BY (x.stock / NULLIF(x.minimo, 0)) ASC LIMIT 200`),
            q(`SELECT COUNT(*)::int AS total FROM "Productos" p WHERE p."enFalla" = true OR (p."inventarioAuditado" = true AND p."stockAlmacen" <= 0)`),
            // Tienda online: compras de hoy y recibos (V-) del mes que todavía no son factura
            q(`SELECT COALESCE(SUM(${USD}) FILTER (WHERE ${DIA} = ${HOY}), 0)::float AS "hoyTotal",
                COUNT(*) FILTER (WHERE ${DIA} = ${HOY})::int AS "hoyCompras",
                COUNT(*) FILTER (WHERE v."tipoDocumento" = 'VENTA_RAPIDA' AND date_trunc('month', ${DIA}) = date_trunc('month', ${HOY}))::int AS "recibosMes"
               FROM "Ventas" v WHERE v."tipoVenta" = 'ONLINE' AND ${activas}`),
            // IVA de las facturas emitidas este mes (la fecha de emisión manda: una factura convertida cuenta en el mes en que se emite)
            q(`SELECT COALESCE(SUM(${IVA_USD}), 0)::float AS "mes" FROM "Ventas" v
               WHERE v."tipoDocumento" = 'FACTURA' AND ${activas}
                 AND date_trunc('month', (COALESCE(v."fechaEmision", v."createdAt") AT TIME ZONE 'America/Caracas')::date) = date_trunc('month', ${HOY})`),
            // Pedidos B2B en revisión de existencias y retenciones de IVA que esperan al cliente o a administración
            q(`SELECT
                (SELECT COUNT(*) FROM "Ventas" v WHERE v."revisionStock" = 'PENDIENTE' AND ${activas})::int AS "enRevision",
                (SELECT COUNT(*) FROM "Ventas" v WHERE v."verificacionPago" = 'POR_VERIFICAR' AND ${activas})::int AS "porVerificar",
                (SELECT COUNT(*) FROM "IntentosPago" i WHERE i."resultado" IN ('NO_ENCONTRADO', 'MONTO', 'BLOQUEADO') AND i."createdAt" >= now() - interval '24 hours')::int AS "intentosFallidos",
                (SELECT COUNT(*) FROM "RetencionesIva" r WHERE r."tipo" = 'VENTA' AND r."estado" = 'PENDIENTE')::int AS "retencionesPendientes",
                (SELECT COUNT(*) FROM "RetencionesIva" r WHERE r."tipo" = 'VENTA' AND r."estado" = 'POR_REVISAR')::int AS "retencionesPorRevisar"`),
            // Diferencias de delivery (consolida la llamada de DeliveryDiferenciasCard en el resumen)
            q(`SELECT COUNT(*)::int AS pedidos,
                COALESCE(SUM(CASE WHEN v."moneda" = 'BS' THEN v."costoFlete" / NULLIF(v."tasaCambio", 0) ELSE v."costoFlete" END), 0)::float AS cobrado,
                COALESCE(SUM(CASE WHEN v."moneda" = 'BS' THEN v."costoFleteReal" / NULLIF(v."tasaCambio", 0) ELSE v."costoFleteReal" END), 0)::float AS real,
                COALESCE(SUM(GREATEST((CASE WHEN v."moneda" = 'BS' THEN v."costoFlete" / NULLIF(v."tasaCambio", 0) ELSE v."costoFlete" END) - (CASE WHEN v."moneda" = 'BS' THEN v."costoFleteReal" / NULLIF(v."tasaCambio", 0) ELSE v."costoFleteReal" END), 0)), 0)::float AS sobrante,
                COALESCE(SUM(GREATEST((CASE WHEN v."moneda" = 'BS' THEN v."costoFleteReal" / NULLIF(v."tasaCambio", 0) ELSE v."costoFleteReal" END) - (CASE WHEN v."moneda" = 'BS' THEN v."costoFlete" / NULLIF(v."tasaCambio", 0) ELSE v."costoFlete" END), 0)), 0)::float AS faltante,
                COUNT(*) FILTER (WHERE ROUND(((CASE WHEN v."moneda" = 'BS' THEN v."costoFlete" / NULLIF(v."tasaCambio", 0) ELSE v."costoFlete" END) - (CASE WHEN v."moneda" = 'BS' THEN v."costoFleteReal" / NULLIF(v."tasaCambio", 0) ELSE v."costoFleteReal" END))::numeric, 2) > 0)::int AS "pedidosDeMas",
                COUNT(*) FILTER (WHERE ROUND(((CASE WHEN v."moneda" = 'BS' THEN v."costoFlete" / NULLIF(v."tasaCambio", 0) ELSE v."costoFlete" END) - (CASE WHEN v."moneda" = 'BS' THEN v."costoFleteReal" / NULLIF(v."tasaCambio", 0) ELSE v."costoFleteReal" END))::numeric, 2) < 0)::int AS "pedidosDeMenos"
               FROM "Ventas" v
               WHERE v."tipoVenta" = 'ONLINE' AND v."costoFleteReal" IS NOT NULL AND v."statusDespacho" <> 'Cancelado'`),
            // Documentos sin número de control pendientes de imprimir
            q(`SELECT (
                (SELECT COUNT(*) FROM "Ventas" v WHERE v."tipoDocumento" = 'FACTURA' AND v."facturaTalonario" = false AND v."numeroControl" IS NULL AND v."statusDespacho" <> 'Cancelado' AND v."createdAt" >= :desde)
                + (SELECT COUNT(*) FROM "NotasFiscales" n WHERE n."origen" = 'VENTA' AND n."estado" = 'EMITIDA' AND n."numeroControl" IS NULL AND n."createdAt" >= :desde)
               )::int AS total`, { desde: DESDE_CONTROL }),
        ]);

        let totalPorAprobar = 0;
        try {
            const [aprobRow] = await q(`SELECT (
                (SELECT COUNT(*) FROM "Ventas" v WHERE v."aprobacionEstado" = 'PENDIENTE' AND v."tipoDocumento" = 'FACTURA')
                + (SELECT COUNT(*) FROM "NotasFiscales" n WHERE n."aprobacionEstado" = 'PENDIENTE' AND n."origen" = 'VENTA')
            )::int AS total`);
            totalPorAprobar = aprobRow?.total || 0;
        } catch {
            totalPorAprobar = 0;
        }

        const empacadosIds = await q(
            `SELECT v."id" FROM "Ventas" v
             WHERE v."statusDespacho" NOT IN ('Cancelado', 'Completado')
               AND v."empacadoAt" IS NOT NULL
               AND v."tipoEntrega" <> 'sitio'
               AND ${excluirDesarmado}
               AND (v."empaqueNcEstado" = 'PENDIENTE' OR EXISTS (SELECT 1 FROM "NotasFiscales" n WHERE n."ventaId" = v."id" AND ${sqlNcActiva('n')}))`
        );
        const empacadosAnalisis = empacadosIds.length ? await analizarEmpaquesBatch(empacadosIds.map((x) => x.id)) : new Map();
        let empacadosConNcPendiente = 0;
        for (const a of empacadosAnalisis.values()) if (a?.bloqueaDespacho) empacadosConNcPendiente++;

        const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
        const delivery = deliveryRow ? {
            pedidos: deliveryRow.pedidos || 0,
            cobrado: r2(deliveryRow.cobrado),
            real: r2(deliveryRow.real),
            sobrante: r2(deliveryRow.sobrante),
            faltante: r2(deliveryRow.faltante),
            neto: r2((deliveryRow.sobrante || 0) - (deliveryRow.faltante || 0)),
            pedidosDeMas: deliveryRow.pedidosDeMas || 0,
            pedidosDeMenos: deliveryRow.pedidosDeMenos || 0,
            pedidosExactos: (deliveryRow.pedidos || 0) - (deliveryRow.pedidosDeMas || 0) - (deliveryRow.pedidosDeMenos || 0),
        } : { pedidos: 0, cobrado: 0, real: 0, sobrante: 0, faltante: 0, neto: 0, pedidosDeMas: 0, pedidosDeMenos: 0, pedidosExactos: 0 };

        const cambio = ventas.ayerTotal > 0 ? ((ventas.hoyTotal - ventas.ayerTotal) / ventas.ayerTotal) * 100 : null;
        const payload = {
            ventas: { ...ventas, cambioVsAyer: cambio },
            serie,
            porCobrar: cobrar, porPagar: pagar, pedidos: { ...pedidos, empacadosConNcPendiente, listaPorEmpacar: porEmpacarLista }, tienda, ivaMes: iva.mes, alertas,
            stockBajo: { total: stockBajo.length, agotados: stockBajo.filter((p) => p.stock <= 0).length, fallas: fallasRow?.total || 0, top: stockBajo.slice(0, 5) },
            conteos: { porAprobar: totalPorAprobar, porImprimir: porImprimirRow?.total || 0 },
            delivery,
        };
        cacheResumen = { t: Date.now(), payload };
        return NextResponse.json({
            ...payload,
            conteos: {
                porAprobar: puedeAprobarDocs ? totalPorAprobar : 0,
                porImprimir: porImprimirRow?.total || 0,
            },
        });
    } catch (error) {
        console.error('Resumen del panel:', error);
        return NextResponse.json({ error: 'No se pudo cargar el resumen' }, { status: 500 });
    }
}
