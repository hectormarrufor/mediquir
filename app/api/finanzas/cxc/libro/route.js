import { NextResponse } from 'next/server';
import sequelize from '@/sequelize';
import { requerirNoVendedor } from '../../../_lib/acceso';
import { listarGrupos } from '../../../_lib/cxcGrupos';
import { MARCA_CIERRE } from '../../../_lib/retencionesVenta';
import { asegurarEsquemaTransferencias } from '../../../_lib/cuentasDestino';

export const dynamic = 'force-dynamic';

const iso = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const usd = (v, moneda, tasa) => (moneda === 'BS' ? r2(Number(v) / (Number(tasa) || 1)) : r2(v));

// Cuentas por cobrar como las lleva la administradora en Excel: una fila por documento con su monto, lo abonado, el saldo, el vencimiento, la observación,
// sus abonos y el vendedor a comisión. ?pagadas=1 incluye también las ya cobradas.
export async function GET(request) {
    const acceso = await requerirNoVendedor();
    if (acceso.error) return acceso.error;
    try {
        await asegurarEsquemaTransferencias();
        const pagadas = new URL(request.url).searchParams.get('pagadas') === '1';
        const q = (sql, replacements) => sequelize.query(sql, { type: sequelize.QueryTypes.SELECT, replacements });
        const filtro = pagadas ? '' : `WHERE c.estado <> 'Pagado'`;
        const filtroSub = pagadas ? '' : `WHERE estado <> 'Pagado'`;
        const [cuentas, abonos, comisiones, manuales] = await Promise.all([
            q(`SELECT c.id, c."ventaId", c."clienteId", c."montoTotal"::float AS monto, c."saldoPendiente"::float AS saldo, c.moneda::text AS moneda, c."tasaCambio"::float AS tasa,
                    c."fechaVencimiento" AS vence, c.estado::text AS estado, c.observacion, c."notaId", v."numeroDocumento" AS documento, v."tipoDocumento"::text AS "tipoDoc",
                    (COALESCE(v."fechaEmision", v."createdAt") AT TIME ZONE 'America/Caracas')::date AS emision, cl.nombre AS cliente, cl.identificacion AS rif,
                    v."montoIva"::float AS "ivaVenta", v.moneda::text AS "monedaVenta", v."tasaCambio"::float AS "tasaVenta", v."totalFinal"::float AS "totalVenta",
                    (SELECT r.estado FROM "RetencionesIva" r WHERE r."ventaId" = c."ventaId" LIMIT 1) AS "retEstado",
                    (SELECT r."ivaRetenido"::float FROM "RetencionesIva" r WHERE r."ventaId" = c."ventaId" LIMIT 1) AS "retBs",
                    (SELECT r."tasaCambio"::float FROM "RetencionesIva" r WHERE r."ventaId" = c."ventaId" LIMIT 1) AS "retTasa",
                    (SELECT a."montoUsd"::float FROM "RetencionesIva" r JOIN "Abonos" a ON a.id = r."abonoId" WHERE r."ventaId" = c."ventaId" LIMIT 1) AS "retUsdAbono",
                    EXISTS (SELECT 1 FROM "Abonos" a WHERE a."ventaId" = c."ventaId" AND a.notas LIKE '%${MARCA_CIERRE}%') AS "cierreDeclarado"
               FROM "CuentasPorCobrar" c JOIN "Ventas" v ON v.id = c."ventaId" JOIN "Clientes" cl ON cl.id = c."clienteId"
               ${filtro} ORDER BY cl.nombre, c."fechaVencimiento", v."numeroDocumento"`),
            q(`SELECT a.id, a."ventaId", a."fechaPago" AS fecha, a."montoUsd"::float AS monto, a."metodoPago" AS metodo, a.referencia, a.notas,
                      a."cuentaDestinoId", a."cuentaDestinoNombre", a."transferenciaId"
                 FROM "Abonos" a
               WHERE a."ventaId" IN (SELECT "ventaId" FROM "CuentasPorCobrar" ${filtroSub}) ORDER BY a."fechaPago", a.id`),
            q(`SELECT cv."ventaId", ve.nombre FROM "ComisionesVenta" cv JOIN "VendedoresComision" ve ON ve.id = cv."vendedorId" WHERE cv."ventaId" IS NOT NULL AND cv.concepto = 'FACTURA'`),
            q(`SELECT m.*, c.nombre AS "clienteNombre", c.identificacion AS rif FROM "CuentasManuales" m LEFT JOIN "Clientes" c ON c.id = m."clienteId" ORDER BY m.id`),
        ]);
        // Notas de crédito y de débito vigentes de esas facturas: en el libro la nota de crédito se ve como un abono, y la de
        // débito tiene que verse igual (es dinero que el cliente pasa a deber). Se muestran junto a los abonos de cada documento.
        const ventaIdsNotas = [...new Set(cuentas.map((c) => c.ventaId).filter(Boolean))];
        const notas = ventaIdsNotas.length ? await q(`SELECT n.id, n."ventaId", n.tipo, n."numeroDocumento" AS numero, n.fecha::text AS fecha, n.motivo,
                    n."totalFinal"::float AS total, n.moneda::text AS moneda, n."tasaCambio"::float AS tasa,
                    COALESCE(n."esDiferencial", false) AS diferencial
               FROM "NotasFiscales" n
              WHERE n."ventaId" IN (:ventaIdsNotas) AND n.origen = 'VENTA' AND n.estado = 'EMITIDA'
              ORDER BY n.fecha, n."createdAt"`, { ventaIdsNotas }) : [];
        const enUsd = (n) => r2(n.moneda === 'USD' ? Number(n.total) : Number(n.total) / (Number(n.tasa) || 1));
        const notasPorVenta = new Map();
        const notaPorId = new Map();
        for (const n of notas) {
            const fila = { id: n.id, tipo: n.tipo, numero: n.numero, fecha: iso(n.fecha), motivo: n.motivo || '', monto: enUsd(n), diferencial: Boolean(n.diferencial) };
            (notasPorVenta.get(n.ventaId) || notasPorVenta.set(n.ventaId, []).get(n.ventaId)).push(fila);
            notaPorId.set(n.id, fila);
        }
        const abonosPorVenta = new Map();
        for (const a of abonos) (abonosPorVenta.get(a.ventaId) || abonosPorVenta.set(a.ventaId, []).get(a.ventaId)).push({ ...a, fecha: iso(a.fecha) });
        const vendedorPorVenta = new Map();
        for (const c of comisiones) vendedorPorVenta.set(c.ventaId, c.nombre);
        const hoy = new Date().toISOString().slice(0, 10);
        const filas = cuentas.map((c) => {
            const monto = usd(c.monto, c.moneda, c.tasa);
            const saldo = usd(c.saldo, c.moneda, c.tasa);
            const vence = iso(c.vence);
            // Retención de IVA que se esperaría (75 %) a la tasa de la factura, en dólares: con ella el abono sabe si «parece que el cliente retuvo»
            const ivaUsd = c.monedaVenta === 'BS' ? Number(c.ivaVenta) / (Number(c.tasaVenta) || 1) : Number(c.ivaVenta);
            const retEsperada = c.tipoDoc === 'FACTURA' && ivaUsd > 0 ? r2(ivaUsd * 0.75) : 0;
            // Retención de IVA, SIEMPRE en las facturas (para confirmar si el cliente pagó reteniendo o no): la que el cliente ya hizo (declarada o
            // con comprobante) o, si no la ha hecho, la calculada (75 % del IVA a la tasa de la factura). Con ella, el total en $ y en Bs con y sin retención.
            const esFactura = c.tipoDoc === 'FACTURA';
            const totalBs = c.monedaVenta === 'BS' ? r2(c.totalVenta) : r2(Number(c.totalVenta) * (Number(c.tasaVenta) || 1));
            const ivaBs = c.monedaVenta === 'BS' ? Number(c.ivaVenta) : Number(c.ivaVenta) * (Number(c.tasaVenta) || 1);
            const real = c.retBs !== null && c.retBs !== undefined;
            const retBs = real ? r2(c.retBs) : esFactura ? r2(ivaBs * 0.75) : null;
            const retUsd = real ? (c.retUsdAbono !== null && c.retUsdAbono !== undefined ? r2(c.retUsdAbono) : r2(retBs / (Number(c.retTasa) || Number(c.tasaVenta) || 1))) : esFactura ? retEsperada : null;
            const notasFila = notasPorVenta.get(c.ventaId) || [];
            const notaOrigen = c.notaId ? (notaPorId.get(c.notaId) || null) : null;
            return {
                retEstado: c.retEstado || null, retEsperada, cierreDeclarado: Boolean(c.cierreDeclarado),
                retUsd, retBs, retReal: real, totalBs: esFactura || c.tipoDoc === 'NOTA_ENTREGA' ? totalBs : null,
                montoMenosRet: retUsd === null ? null : r2(monto - retUsd), totalBsMenosRet: retBs === null ? null : r2(totalBs - retBs),
                id: c.id, ventaId: c.ventaId, clienteId: c.clienteId, cliente: c.cliente, rif: c.rif, documento: c.documento, tipoDoc: c.tipoDoc, emision: iso(c.emision), vence,
                tasaVenta: Number(c.tasaVenta) || Number(c.tasa) || 1,
                monedaCuenta: c.moneda,
                saldoBsFactura: c.moneda === 'BS' ? r2(c.saldo) : null,
                monto, abonado: r2(monto - saldo), saldo, estado: c.estado, vencida: saldo > 0.005 && Boolean(vence) && vence < hoy, observacion: c.observacion || '',
                vendedor: vendedorPorVenta.get(c.ventaId) || null, abonos: abonosPorVenta.get(c.ventaId) || [],
                // Notas de crédito y de débito de la factura. Toda nota de débito suma a la deuda (también la de diferencial cambiario)
                notas: notasFila, notaOrigen,
                notasDebito: r2(notasFila.filter((n) => n.tipo === 'DEBITO').reduce((a, n) => a + n.monto, 0)),
            };
        });
        // Cuentas manuales (deudas, préstamos): mismas columnas que una factura; `manual: true` indica a la pantalla qué rutas usar
        for (const m of manuales) {
            const abs = (Array.isArray(m.abonos) ? m.abonos : []).map((a) => ({ ...a, cuentaId: m.id }));
            const monto = r2(m.montoUsd); const saldo = r2(monto - abs.reduce((a, x) => a + Number(x.monto), 0));
            if (!pagadas && saldo <= 0.005) continue;
            const vence = iso(m.vence);
            filas.push({
                id: `m${m.id}`, idReal: m.id, manual: true, ventaId: null, clienteId: m.clienteId || `m:${m.clienteTexto}`, cliente: m.clienteNombre || m.clienteTexto, rif: m.rif || '',
                documento: m.concepto, tipoDoc: 'MANUAL', emision: iso(m.fecha), vence, monto, abonado: r2(monto - saldo), saldo, estado: saldo <= 0.005 ? 'Pagado' : 'Pendiente',
                vencida: saldo > 0.005 && Boolean(vence) && vence < hoy, observacion: m.observacion || '', vendedor: null, abonos: abs,
            });
        }
        filas.sort((a, b) => String(a.cliente).localeCompare(String(b.cliente)) || String(a.vence || '').localeCompare(String(b.vence || '')));
        const pendientes = filas.filter((f) => f.saldo > 0.005);
        // Grupos (pestañas) con sus clientes; si todavía no existen las tablas el libro sigue funcionando, solo sin pestañas
        const grupos = await listarGrupos().catch(() => []);
        return NextResponse.json({
            filas, grupos,
            resumen: {
                documentos: pendientes.length, saldo: r2(pendientes.reduce((a, f) => a + f.saldo, 0)),
                vencido: r2(pendientes.filter((f) => f.vencida).reduce((a, f) => a + f.saldo, 0)), clientes: new Set(pendientes.map((f) => f.clienteId)).size,
            },
        });
    } catch (error) {
        console.error('Libro de cuentas por cobrar:', error);
        return NextResponse.json({ error: 'No se pudo cargar el libro de cuentas por cobrar' }, { status: 500 });
    }
}
