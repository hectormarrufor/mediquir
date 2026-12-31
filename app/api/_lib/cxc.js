import db from '@/models';
import { recalcularCobro, declararRetencion, MARCA_CIERRE } from './retencionesVenta';
import { generarComisionPorPago, completarComisionAlSaldar } from './comisionesPago';
import { registrarAbono, ErrorAbono } from './abonos';
import { tasaDelDia, tasaVigente } from './tasaBcv';
import { fechaCaracas } from '@/app/constants/hora';
import { marcarDiferencialPendiente } from './diferencialPendiente';
import { asegurarEsquemaTransferencias, ES_NO_DINERO_RE, resolverCuentaDestino } from './cuentasDestino';

const { Abono, CuentaPorCobrar, MovimientoFinanciero, CategoriaFinanciera, Venta } = db;

export class ErrorCxc extends Error {
    constructor(mensaje, status = 400) { super(mensaje); this.status = status; }
}

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export const FECHA = /^\d{4}-\d{2}-\d{2}$/;

// Todo cambio de la deuda de una cuenta por cobrar pasa por un ABONO (o un AJUSTE) registrado: con fecha, monto, método y referencia; nunca se sobrescribe el saldo.
//   monto > 0: el cliente pagó (baja la deuda) · monto < 0 (solo tipo AJUSTE): sube la deuda (cargo adicional o corrección)
export async function registrarAbonoCxc({
    cuentaId, fecha, monto, metodo, referencia, notas, tipo = 'ABONO',
    retencion = false, cierraFactura = false, diferencialPendiente = false, tasaDiferencial = null,
    cuentaDestinoId = null, cuentaDestinoNombre = null, transferenciaId = null,
    tasaPersonalizada = null, montoBsExacto = null, forzarLineaAbonoComision = false,
    transaction: t,
}) {
    await asegurarEsquemaTransferencias();
    const cuenta = await CuentaPorCobrar.findByPk(cuentaId, { transaction: t, lock: t.LOCK.UPDATE });
    if (!cuenta) throw new ErrorCxc('Esa cuenta por cobrar ya no existe', 404);
    const venta = await Venta.findByPk(cuenta.ventaId, { transaction: t, lock: t.LOCK.UPDATE });
    if (!venta) throw new ErrorCxc('La venta de esa cuenta ya no existe', 404);

    // El cliente retuvo el IVA de esta factura: se declara primero para que el saldo ya lo descuente y el abono se compare con lo que de verdad falta
    let retencionDeclarada = null;
    if (retencion && tipo === 'ABONO') {
        try { retencionDeclarada = await declararRetencion({ venta, porcentaje: 75, fecha: fecha || fechaCaracas(), transaction: t }); } catch (e) { throw new ErrorCxc(e.message, 409); }
        await cuenta.reload({ transaction: t });
    }

    const fechaPago = fecha || fechaCaracas();
    if (!FECHA.test(fechaPago) || fechaPago > fechaCaracas()) throw new ErrorCxc('La fecha del abono no es válida (no puede ser futura)');
    const importe = r2(monto);
    if (!Number.isFinite(importe) || importe === 0) throw new ErrorCxc('El monto debe ser distinto de cero');
    if (importe < 0 && tipo !== 'AJUSTE') throw new ErrorCxc('Un abono no puede ser negativo: para subir la deuda registra un ajuste');
    const tasaCuenta = Number(cuenta.tasaCambio) || Number(venta.tasaCambio) || 1;
    const saldoUsd = aUsd(cuenta.saldoPendiente, cuenta.moneda, tasaCuenta);
    if (importe > 0 && importe > saldoUsd + 0.01) throw new ErrorCxc(`El abono (${importe.toFixed(2)}) supera el saldo de la cuenta (${saldoUsd.toFixed(2)})`, 409);

    const tasaCustom = Number(tasaPersonalizada);
    const tasa = (Number.isFinite(tasaCustom) && tasaCustom > 0)
        ? tasaCustom
        : ((await tasaDelDia(fechaPago, { transaction: t })) || (await tasaVigente({ transaction: t })) || Number(venta.tasaCambio) || 1);
    const metodoPago = String(metodo || (tipo === 'AJUSTE' ? 'Ajuste de saldo' : 'Abono')).trim().slice(0, 60);
    const noEsDinero = tipo === 'AJUSTE' || ES_NO_DINERO_RE.test(metodoPago);
    const cuentaDest = noEsDinero
        ? { id: null, nombre: null }
        : await resolverCuentaDestino({ cuentaDestinoId, cuentaDestinoNombre, transaction: t });
    const notasAbono = [String(notas || '').trim().slice(0, 230), cierraFactura && tipo === 'ABONO' ? MARCA_CIERRE : ''].filter(Boolean).join(' ') || null;
    const refLimpia = String(referencia || '').trim().slice(0, 100) || null;

    // Un pago en dinero de una factura usa EXACTAMENTE el mismo registro que el abono desde el detalle de la venta (saldo, estado de pago,
    // ingreso de caja repartido con el IVA y comisión del vendedor): hay una sola forma de abonar, venga de donde venga.
    if (tipo === 'ABONO' && importe > 0 && !noEsDinero && cuenta.moneda === 'USD' && !cuenta.notaId) {
        let resultadoAbono;
        try {
            resultadoAbono = await registrarAbono({
                venta, monto: importe, moneda: 'USD', tasa, metodoPago, referencia: refLimpia, fecha: fechaPago, notasAbono,
                cuentaDestinoId: cuentaDest.id, cuentaDestinoNombre: cuentaDest.nombre, transferenciaId,
                montoBsExacto, forzarLineaAbonoComision, transaction: t,
            });
        } catch (e) {
            if (e instanceof ErrorAbono) throw new ErrorCxc(e.message, e.status);
            throw e;
        }
        const registrado = resultadoAbono?.abono || await Abono.findOne({ where: { ventaId: venta.id }, order: [['id', 'DESC']], transaction: t });
        if (diferencialPendiente && venta.tipoDocumento === 'FACTURA') {
            await marcarDiferencialPendiente({ ventaId: venta.id, pendiente: true, tasaRef: tasaDiferencial || tasa, transaction: t });
        }
        await cuenta.reload({ transaction: t });
        return { abono: registrado, cuenta, retencion: retencionDeclarada };
    }
    // En pagos reales de dinero se guardan los bolívares efectivamente pagados (con la tasa del pago o montoBsExacto),
    // mientras que en retenciones, notas de crédito, descuentos y ajustes se mantiene anclado a la tasa de la cuenta.
    const esPagoDinero = tipo === 'ABONO' && importe > 0 && !noEsDinero;
    const mismaTasaCuenta = cuenta.moneda === 'BS' && Math.abs(tasa - tasaCuenta) < 0.005;
    const montoBsReal = montoBsExacto !== null && Number(montoBsExacto) > 0
        ? r2(montoBsExacto)
        : (mismaTasaCuenta && Math.abs(importe - saldoUsd) <= 0.01 ? r2(Number(cuenta.saldoPendiente)) : r2(importe * tasa));
    const tasaReg = esPagoDinero ? tasa : (cuenta.moneda === 'BS' ? tasaCuenta : tasa);
    const montoBsReg = esPagoDinero
        ? montoBsReal
        : (cuenta.moneda === 'BS'
            ? ((tipo === 'ABONO' && importe > 0 && Math.abs(importe - saldoUsd) <= 0.01) ? r2(Number(cuenta.saldoPendiente)) : r2(importe * tasaCuenta))
            : r2(importe * tasa));
    const abono = await Abono.create({
        ventaId: venta.id, fechaPago, metodoPago, referencia: refLimpia,
        montoUsd: importe, tasaBcvAplicada: tasaReg, montoVes: montoBsReg, montoBs: montoBsReg, tasaCambio: tasaReg,
        notas: notasAbono,
        cuentaDestinoId: cuentaDest.id, cuentaDestinoNombre: cuentaDest.nombre, transferenciaId: transferenciaId || null,
    }, { transaction: t });

    if (esPagoDinero) {
        await generarComisionPorPago({ abono, forzarLineaAbono: forzarLineaAbonoComision, transaction: t });
    }

    // Ingreso de caja: solo si la venta todavía no tiene su ingreso (las migradas del sistema anterior ya lo tienen asentado al emitirse: no se duplica).
    // Las retenciones, los ajustes, los descuentos y las notas de crédito no son dinero que entra.
    if (!noEsDinero && importe > 0) {
        const yaTieneIngreso = await MovimientoFinanciero.count({ where: { ventaId: venta.id, tipo: 'INGRESO' }, transaction: t });
        if (!yaTieneIngreso) {
            let cat = await CategoriaFinanciera.findOne({ where: { nombre: 'Ingreso por Cobranza (CxC)' }, transaction: t });
            if (!cat) cat = await CategoriaFinanciera.create({ nombre: 'Ingreso por Cobranza (CxC)', tipo: 'INGRESO' }, { transaction: t });
            await MovimientoFinanciero.create({
                tipo: 'INGRESO', fecha: fechaPago, metodoPago, referencia: abono.referencia, montoUsd: importe, tasaBcvAplicada: tasa, montoVes: montoBsReal,
                descripcion: `Cobranza ${venta.numeroDocumento}`, categoriaId: cat.id, ventaId: venta.id, abonoId: abono.id,
                cuentaDestinoId: cuentaDest.id, cuentaDestinoNombre: cuentaDest.nombre,
            }, { transaction: t });
        }
    }
    await recalcularCobro(venta, t);
    await completarComisionAlSaldar({ ventaId: venta.id, transaction: t });
    if (diferencialPendiente && tipo === 'ABONO' && venta.tipoDocumento === 'FACTURA') {
        await marcarDiferencialPendiente({ ventaId: venta.id, pendiente: true, tasaRef: tasaDiferencial || tasa, transaction: t });
    }
    await cuenta.reload({ transaction: t });
    return { abono, cuenta, retencion: retencionDeclarada };
}

// Cuenta por cobrar con sus abonos, en dólares, lista para la cuadrícula
export function aUsd(valor, moneda, tasa) {
    return moneda === 'BS' ? r2(Number(valor) / (Number(tasa) || 1)) : r2(valor);
}
