import { NextResponse } from 'next/server';
import sequelize from '@/sequelize';
import { requerirNoVendedor } from '../../../_lib/acceso';
import { tasaVigente } from '../../../_lib/tasaBcv';
import { asegurarColumnasDiferencial, marcarDiferencialPendiente } from '../../../_lib/diferencialPendiente';
import { emitirRealtime } from '@/app/api/_lib/realtime';

export const dynamic = 'force-dynamic';

const iso = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

export async function GET() {
    const acceso = await requerirNoVendedor();
    if (acceso.error) return acceso.error;
    try {
        await asegurarColumnasDiferencial();
        const tasaHoy = Number(await tasaVigente()) || 0;

        const [ventas, notasDif] = await Promise.all([
            sequelize.query(
                `SELECT v.id AS "ventaId", v."numeroDocumento" AS documento, v."numeroControl",
                        (COALESCE(v."fechaEmision", v."createdAt") AT TIME ZONE 'America/Caracas')::date AS fecha,
                        v.moneda::text AS moneda, v."tasaCambio"::float AS "tasaFactura", v."totalFinal"::float AS "totalFinal",
                        v."diferencialMarcadoAt", v."diferencialTasaRef"::float AS "tasaRef", v."diferencialNota",
                        cl.id AS "clienteId", cl.nombre AS cliente, cl.identificacion AS rif, cl.telefono,
                        (SELECT c."saldoPendiente"::float FROM "CuentasPorCobrar" c WHERE c."ventaId" = v.id ORDER BY c.id DESC LIMIT 1) AS "saldoCxc",
                        (SELECT c.moneda::text FROM "CuentasPorCobrar" c WHERE c."ventaId" = v.id ORDER BY c.id DESC LIMIT 1) AS "monedaCxc",
                        (SELECT COALESCE(SUM(a."montoUsd"), 0)::float FROM "Abonos" a WHERE a."ventaId" = v.id AND a."metodoPago" IN ('Retención IVA', 'Nota de crédito')) AS "noComisionableUsd",
                        (SELECT a."fechaPago" FROM "Abonos" a WHERE a."ventaId" = v.id AND a."metodoPago" NOT IN ('Retención IVA', 'Nota de crédito') ORDER BY a."fechaPago" DESC, a.id DESC LIMIT 1) AS "ultimoPagoFecha",
                        (SELECT a."tasaBcvAplicada"::float FROM "Abonos" a WHERE a."ventaId" = v.id AND a."metodoPago" NOT IN ('Retención IVA', 'Nota de crédito') ORDER BY a."fechaPago" DESC, a.id DESC LIMIT 1) AS "ultimoPagoTasa"
                   FROM "Ventas" v
                   LEFT JOIN "Clientes" cl ON cl.id = v."clienteId"
                  WHERE COALESCE(v."diferencialPendiente", FALSE) = TRUE
                    AND v."statusDespacho" <> 'Cancelado'
                  ORDER BY v."diferencialMarcadoAt" ASC NULLS LAST, v."numeroDocumento" ASC`,
                { type: sequelize.QueryTypes.SELECT }
            ),
            sequelize.query(
                `SELECT n.id, n."ventaId", n."numeroDocumento", n.fecha::text AS fecha, n."totalFinal"::float AS "totalFinal",
                        n."diferencialUsd"::float AS "diferencialUsd", n."tasaCambio"::float AS "tasaCambio"
                   FROM "NotasFiscales" n
                   JOIN "Ventas" v ON v.id = n."ventaId"
                  WHERE COALESCE(v."diferencialPendiente", FALSE) = TRUE
                    AND n.tipo = 'DEBITO' AND n.origen = 'VENTA' AND n.estado = 'EMITIDA' AND COALESCE(n."esDiferencial", FALSE) = TRUE
                  ORDER BY n.fecha, n."createdAt"`,
                { type: sequelize.QueryTypes.SELECT }
            ),
        ]);

        const notasPorVenta = new Map();
        for (const n of notasDif) {
            if (!notasPorVenta.has(n.ventaId)) notasPorVenta.set(n.ventaId, []);
            notasPorVenta.get(n.ventaId).push({
                id: n.id,
                numeroDocumento: n.numeroDocumento,
                fecha: iso(n.fecha),
                totalFinal: r2(n.totalFinal),
                diferencialUsd: r2(n.diferencialUsd),
                tasaCambio: Number(n.tasaCambio) || 0,
            });
        }

        const hoyMs = Date.parse(`${iso(new Date())}T00:00:00Z`);
        const diasDesde = (f) => (f ? Math.max(0, Math.round((hoyMs - Date.parse(`${iso(f)}T00:00:00Z`)) / 86400000)) : 0);

        const items = ventas.map((v) => {
            const tasaFactura = Number(v.tasaFactura) || 0;
            const totalUsd = v.moneda === 'BS' && tasaFactura > 0 ? r2(v.totalFinal / tasaFactura) : r2(v.totalFinal);
            const tasaRef = Number(v.tasaRef) || Number(v.ultimoPagoTasa) || tasaHoy;
            const tasaComparar = tasaHoy > 0 ? tasaHoy : tasaRef;
            const difTasa = tasaComparar > tasaFactura ? r2(tasaComparar - tasaFactura) : 0;
            const notas = notasPorVenta.get(v.ventaId) || [];
            const cubiertoUsd = r2(notas.reduce((a, n) => a + n.diferencialUsd, 0));
            const saldoUsd = v.saldoCxc !== null && v.saldoCxc !== undefined
                ? (v.monedaCxc === 'BS' && tasaFactura > 0 ? r2(v.saldoCxc / tasaFactura) : r2(v.saldoCxc))
                : 0;
            const noDiferencialUsd = Number(v.noComisionableUsd) || 0;
            const baseDiferencialUsd = Math.max(0, r2(totalUsd - noDiferencialUsd - cubiertoUsd));
            const diferencialBsEst = saldoUsd > 0.005
                ? (tasaComparar > 0 ? r2(saldoUsd * tasaComparar) : 0)
                : (difTasa > 0 ? r2(baseDiferencialUsd * difTasa) : 0);
            const diferencialUsdEst = saldoUsd > 0.005
                ? saldoUsd
                : (tasaComparar > 0 && diferencialBsEst > 0 ? r2(diferencialBsEst / tasaComparar) : 0);

            return {
                ventaId: v.ventaId,
                documento: v.documento,
                numeroControl: v.numeroControl,
                fecha: iso(v.fecha),
                marcadoAt: iso(v.diferencialMarcadoAt),
                dias: diasDesde(v.diferencialMarcadoAt || v.ultimoPagoFecha || v.fecha),
                clienteId: v.clienteId,
                cliente: v.cliente || 'Sin cliente',
                rif: v.rif || '',
                telefono: v.telefono || '',
                moneda: v.moneda,
                tasaFactura,
                tasaRef,
                difTasa,
                totalUsd,
                saldoUsd,
                diferencialBsEst,
                diferencialUsdEst,
                nota: v.diferencialNota || '',
                notasDiferencial: notas,
            };
        });

        return NextResponse.json({ tasaHoy, items });
    } catch (error) {
        console.error('Error cargando diferenciales pendientes:', error);
        return NextResponse.json({ error: 'No se pudo cargar el seguimiento de diferencial cambiario' }, { status: 500 });
    }
}

export async function PATCH(request) {
    const acceso = await requerirNoVendedor();
    if (acceso.error) return acceso.error;
    try {
        const body = await request.json();
        const ventaId = String(body?.ventaId || '').trim();
        if (!ventaId) return NextResponse.json({ error: 'Falta el id de la factura' }, { status: 400 });

        await marcarDiferencialPendiente({
            ventaId,
            pendiente: Boolean(body?.pendiente),
            tasaRef: body?.tasaRef ? Number(body.tasaRef) : null,
            nota: body?.nota || null,
        });
        await emitirRealtime('cxc:cambio', { motivo: 'diferencial', ventaId });
        return NextResponse.json({ ok: true });
    } catch (error) {
        console.error('Error actualizando diferencial pendiente:', error);
        return NextResponse.json({ error: 'No se pudo actualizar el estado del diferencial' }, { status: 500 });
    }
}
