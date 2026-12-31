import { NextResponse } from 'next/server';
import db from '@/models';
import { avisarCliente } from '../../../../_lib/avisosCliente';
import { requerirNoVendedor } from '../../../../_lib/acceso';
import { aUsd, ErrorCxc, registrarAbonoCxc } from '../../../../_lib/cxc';
import { emitirRealtime } from '@/app/api/_lib/realtime';

export const dynamic = 'force-dynamic';
const { sequelize } = db;

// Registra un abono (baja la deuda) o un ajuste (la sube, con monto negativo) de una cuenta por cobrar:
// { fecha, monto, metodo, referencia, notas, tipo: 'ABONO' | 'AJUSTE' }
export async function POST(request, { params }) {
    const acceso = await requerirNoVendedor();
    if (acceso.error) return acceso.error;
    const t = await sequelize.transaction();
    try {
        const { id } = await params;
        const b = await request.json();
        const r = await registrarAbonoCxc({
            cuentaId: Number(id), fecha: b.fecha, monto: b.monto, metodo: b.metodo, referencia: b.referencia, notas: b.notas,
            tipo: b.tipo === 'AJUSTE' ? 'AJUSTE' : 'ABONO', retencion: Boolean(b.retencion), cierraFactura: Boolean(b.cierraFactura),
            diferencialPendiente: Boolean(b.diferencialPendiente), tasaDiferencial: b.tasaDiferencial ? Number(b.tasaDiferencial) : null,
            cuentaDestinoId: b.cuentaDestinoId || null, cuentaDestinoNombre: b.cuentaDestinoNombre || null,
            tasaPersonalizada: b.tasaCambio ? Number(b.tasaCambio) : null,
            montoBsExacto: b.montoBsExacto !== undefined && b.montoBsExacto !== null && Number(b.montoBsExacto) > 0 ? Number(b.montoBsExacto) : null,
            transaction: t,
        });
        await t.commit();
        await emitirRealtime('cxc:cambio', {
            motivo: 'abono',
            ventaId: r.cuenta?.ventaId || undefined,
            clienteId: r.cuenta?.clienteId || undefined,
        });
        if (b.tipo !== 'AJUSTE' && Number(b.monto) > 0 && !/retenci|nota de cr|descuento/i.test(String(b.metodo || ''))) {
            try {
                const venta = await db.Venta.findByPk(r.cuenta.ventaId);
                if (venta?.tipoVenta === 'MAYOR') await avisarCliente(venta, 'PAGO_RECIBIDO', { abonoUsd: Number(r.abono.montoUsd), liquidada: Number(r.cuenta.saldoPendiente) <= 0.005, saldoRestante: Number(r.cuenta.saldoPendiente), monedaCuenta: r.cuenta.moneda, tasa: Number(venta.tasaCambio) });
            } catch (e) { console.error('No se pudo avisar el pago al cliente:', e.message); }
        }
        const saldoUsd = aUsd(r.cuenta.saldoPendiente, r.cuenta.moneda, r.cuenta.tasaCambio);
        return NextResponse.json({
            ok: true, abono: r.abono, saldo: saldoUsd, estado: r.cuenta.estado,
            retencion: Boolean(r.retencion), quedaDebiendo: Boolean(b.cierraFactura) && saldoUsd > 0.005,
            diferencialPendiente: Boolean(b.diferencialPendiente), ventaId: r.cuenta.ventaId,
        }, { status: 201 });
    } catch (error) {
        if (!t.finished) await t.rollback();
        if (error instanceof ErrorCxc) return NextResponse.json({ error: error.message }, { status: error.status });
        console.error('Registrar abono:', error);
        return NextResponse.json({ error: 'No se pudo registrar el abono' }, { status: 500 });
    }
}
