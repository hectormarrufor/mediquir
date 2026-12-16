import { NextResponse } from 'next/server';
import db from '@/models';
import { requerirNoVendedor } from '../../../_lib/acceso';
import { ErrorCxc } from '../../../_lib/cxc';
import { registrarAbonoMultiple } from '../../../_lib/abonoMultiple';
import { emitirRealtime } from '@/app/api/_lib/realtime';

export const dynamic = 'force-dynamic';
const { sequelize } = db;

// Registra una transferencia o pago aplicado a múltiples facturas de un mismo cliente:
// { clienteId, fecha, moneda: 'USD'|'BS', montoOriginal, tasaCambio, metodoPago, cuentaDestinoId, cuentaDestinoNombre,
//   referencia, notas, modoFaltante: 'EXACTO'|'PARCIAL'|'DESCUENTO', modoDescuento: 'ULTIMAS'|'PROPORCIONAL'|'MANUAL',
//   motivoDescuento, facturas: [{ cuentaId, retencion, montoDescuentoUsd? }] }
export async function POST(request) {
    const acceso = await requerirNoVendedor();
    if (acceso.error) return acceso.error;

    const t = await sequelize.transaction();
    try {
        const b = await request.json();
        const r = await registrarAbonoMultiple({
            clienteId: b.clienteId,
            fecha: b.fecha,
            moneda: b.moneda,
            montoOriginal: b.montoOriginal ?? b.monto,
            tasaCambio: b.tasaCambio,
            metodoPago: b.metodoPago,
            cuentaDestinoId: b.cuentaDestinoId,
            cuentaDestinoNombre: b.cuentaDestinoNombre,
            referencia: b.referencia,
            notas: b.notas,
            modoFaltante: b.modoFaltante,
            modoDescuento: b.modoDescuento,
            motivoDescuento: b.motivoDescuento,
            facturas: b.facturas,
            usuarioId: acceso.sesion?.id || null,
            transaction: t,
        });
        await t.commit();
        await emitirRealtime('cxc:cambio', {
            motivo: 'abono_multiple',
            clienteId: Number(b.clienteId) || undefined,
        });
        return NextResponse.json({ ok: true, ...r }, { status: 201 });
    } catch (error) {
        if (!t.finished) await t.rollback();
        if (error instanceof ErrorCxc) return NextResponse.json({ error: error.message }, { status: error.status });
        console.error('Registrar abono múltiple:', error);
        return NextResponse.json({ error: 'No se pudo registrar el abono múltiple' }, { status: 500 });
    }
}
