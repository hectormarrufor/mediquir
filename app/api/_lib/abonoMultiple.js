// Registro atómico de un pago/transferencia aplicado a varias facturas de un mismo cliente.
// Soporta:
//  - Monto en USD o Bs (con tasa BCV editable)
//  - Cuenta destino (Banco de Venezuela, Provincial, Banesco, Zelle, Efectivo...)
//  - Declaración de retención de IVA (75 %) por factura antes de aplicar el dinero
//  - Distribución automática cuando la transferencia no cubre todas las facturas:
//      · 'PARCIAL'   : liquida las primeras facturas y aplica el resto como abono parcial a la última cubierta
//      · 'DESCUENTO' : aplica descuento administrativo en CxC (sin ingreso de caja y sin generar comisión al vendedor) para saldar todas las facturas seleccionadas
import db from '@/models';
import { fechaCaracas } from '@/app/constants/hora';
import { aBolivares, aDolares } from '@/app/constants/facturacion';
import { aUsd, ErrorCxc, FECHA, registrarAbonoCxc } from './cxc';
import { asegurarEsquemaTransferencias, METODO_DESCUENTO, resolverCuentaDestino } from './cuentasDestino';
import { declararRetencion } from './retencionesVenta';
import { tasaDelDia, tasaVigente } from './tasaBcv';

const { CuentaPorCobrar, Venta, RetencionIva, sequelize } = db;
const r2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

/**
 * Calcula la distribución de una transferencia (en USD) sobre una lista ordenada de facturas con sus saldos netos (ya descontada retención).
 * Exportada también para pruebas unitarias y paridad exacta con el cliente.
 */
export function distribuirTransferencia({ montoTransferenciaUsd, items, modoFaltante = 'EXACTO', modoDescuento = 'ULTIMAS' }) {
    const montoTx = r2(montoTransferenciaUsd);
    const totalNeto = r2(items.reduce((s, it) => s + r2(it.saldoNetoUsd), 0));
    const diferencia = r2(montoTx - totalNeto);

    if (diferencia > 0.01) {
        throw new ErrorCxc(
            `El monto de la transferencia ($${montoTx.toFixed(2)}) supera el total de las facturas seleccionadas ($${totalNeto.toFixed(2)}) por $${diferencia.toFixed(2)}.`,
            409,
        );
    }

    const falta = diferencia < -0.01 ? r2(-diferencia) : 0;

    if (falta > 0.01 && !['PARCIAL', 'DESCUENTO'].includes(modoFaltante)) {
        throw new ErrorCxc(
            `El monto de la transferencia ($${montoTx.toFixed(2)}) no cubre las facturas seleccionadas ($${totalNeto.toFixed(2)}). Indica si registrar abono parcial o descuento.`,
            400,
        );
    }

    // Caso 1: Cubre exacto (o diferencia de 1 centavo)
    if (falta <= 0.01) {
        let restante = montoTx;
        const plan = items.map((it, idx) => {
            const esUltima = idx === items.length - 1;
            const pago = esUltima ? r2(Math.min(it.saldoNetoUsd, Math.max(0, restante))) : r2(Math.min(it.saldoNetoUsd, restante));
            restante = r2(Math.max(0, restante - pago));
            // Si falta 0.01 por redondeo en la última factura, se absorbe en el pago para saldar exactamente
            const pagoFinal = esUltima && Math.abs(it.saldoNetoUsd - pago) <= 0.01 ? r2(it.saldoNetoUsd) : pago;
            return { ...it, montoPagoUsd: pagoFinal, montoDescuentoUsd: 0, saldoFinalUsd: r2(Math.max(0, it.saldoNetoUsd - pagoFinal)) };
        });
        return { plan, modoAplicado: 'EXACTO', totalPagoUsd: r2(plan.reduce((s, x) => s + x.montoPagoUsd, 0)), totalDescuentoUsd: 0 };
    }

    // Caso 2: Faltante -> Opción 1: Abono parcial en orden
    if (modoFaltante === 'PARCIAL') {
        let restante = montoTx;
        const plan = items.map((it) => {
            const pago = r2(Math.min(it.saldoNetoUsd, Math.max(0, restante)));
            restante = r2(Math.max(0, restante - pago));
            return {
                ...it,
                montoPagoUsd: pago,
                montoDescuentoUsd: 0,
                saldoFinalUsd: r2(Math.max(0, it.saldoNetoUsd - pago)),
                sinCobertura: pago <= 0.005,
            };
        });
        return { plan, modoAplicado: 'PARCIAL', totalPagoUsd: r2(plan.reduce((s, x) => s + x.montoPagoUsd, 0)), totalDescuentoUsd: 0 };
    }

    // Caso 3: Faltante -> Opción 2: Descuento para saldar todas las facturas seleccionadas
    if (modoDescuento === 'PROPORCIONAL') {
        let pagoRestante = montoTx;
        let descRestante = falta;
        const plan = items.map((it, idx) => {
            const esUltima = idx === items.length - 1;
            const desc = esUltima
                ? r2(Math.min(it.saldoNetoUsd, Math.max(0, descRestante)))
                : r2(Math.min(it.saldoNetoUsd, (it.saldoNetoUsd / totalNeto) * falta));
            const pago = esUltima
                ? r2(Math.max(0, it.saldoNetoUsd - desc))
                : r2(Math.min(pagoRestante, Math.max(0, it.saldoNetoUsd - desc)));
            const descFinal = r2(Math.max(0, it.saldoNetoUsd - pago));
            pagoRestante = r2(Math.max(0, pagoRestante - pago));
            descRestante = r2(Math.max(0, descRestante - descFinal));
            return { ...it, montoPagoUsd: pago, montoDescuentoUsd: descFinal, saldoFinalUsd: 0 };
        });
        return {
            plan,
            modoAplicado: 'DESCUENTO',
            totalPagoUsd: r2(plan.reduce((s, x) => s + x.montoPagoUsd, 0)),
            totalDescuentoUsd: r2(plan.reduce((s, x) => s + x.montoDescuentoUsd, 0)),
        };
    }

    // Por defecto ('ULTIMAS'): el dinero cubre en orden las primeras facturas y el descuento liquida las restantes
    let restante = montoTx;
    const plan = items.map((it) => {
        const pago = r2(Math.min(it.saldoNetoUsd, Math.max(0, restante)));
        restante = r2(Math.max(0, restante - pago));
        const descuento = r2(Math.max(0, it.saldoNetoUsd - pago));
        return { ...it, montoPagoUsd: pago, montoDescuentoUsd: descuento, saldoFinalUsd: 0 };
    });
    return {
        plan,
        modoAplicado: 'DESCUENTO',
        totalPagoUsd: r2(plan.reduce((s, x) => s + x.montoPagoUsd, 0)),
        totalDescuentoUsd: r2(plan.reduce((s, x) => s + x.montoDescuentoUsd, 0)),
    };
}

/**
 * Registra una transferencia/pago aplicado a múltiples cuentas por cobrar del mismo cliente en una sola transacción.
 */
export async function registrarAbonoMultiple({
    clienteId,
    fecha,
    moneda = 'USD',
    montoOriginal,
    tasaCambio = null,
    metodoPago,
    cuentaDestinoId = null,
    cuentaDestinoNombre = null,
    referencia = null,
    notas = null,
    modoFaltante = 'EXACTO',
    modoDescuento = 'ULTIMAS',
    motivoDescuento = null,
    facturas = [], // [{ cuentaId, retencion?: boolean, montoDescuentoUsd?: number }]
    usuarioId = null,
    transaction: t,
}) {
    await asegurarEsquemaTransferencias();

    const cid = Number(clienteId);
    if (!Number.isInteger(cid) || cid <= 0) throw new ErrorCxc('Cliente inválido');

    const fechaPago = fecha || fechaCaracas();
    if (!FECHA.test(String(fechaPago)) || String(fechaPago) > fechaCaracas()) {
        throw new ErrorCxc('La fecha del pago no es válida (no puede ser futura)');
    }

    const monedaVal = String(moneda || 'USD').toUpperCase() === 'BS' ? 'BS' : 'USD';
    const montoOrigNum = r2(montoOriginal);
    if (!Number.isFinite(montoOrigNum) || !(montoOrigNum > 0)) {
        throw new ErrorCxc('El monto de la transferencia debe ser mayor a 0');
    }

    const tasaCustom = Number(tasaCambio);
    const tasa = (Number.isFinite(tasaCustom) && tasaCustom > 0)
        ? tasaCustom
        : ((await tasaDelDia(fechaPago, { transaction: t })) || (await tasaVigente({ transaction: t })) || 0);
    if (!(tasa > 0)) throw new ErrorCxc('No se pudo determinar una tasa BCV válida para la fecha indicada');

    const montoTransferenciaUsd = monedaVal === 'USD' ? montoOrigNum : aDolares(montoOrigNum, tasa);
    const montoTransferenciaBs = monedaVal === 'BS' ? montoOrigNum : aBolivares(montoOrigNum, tasa);
    if (!(montoTransferenciaUsd > 0)) throw new ErrorCxc('El monto equivalente en USD debe ser mayor a 0');

    const cuentaDest = await resolverCuentaDestino({ cuentaDestinoId, cuentaDestinoNombre, transaction: t });
    if (!cuentaDest.nombre) throw new ErrorCxc('Selecciona la cuenta destino donde cayó la transferencia o pago');

    const metodo = String(metodoPago || 'Transferencia').trim().slice(0, 60);
    const refLimpia = String(referencia || '').trim().slice(0, 100) || null;
    const notasLimpias = String(notas || '').trim().slice(0, 400) || null;
    const motivoDescLimpio = String(motivoDescuento || '').trim().slice(0, 200) || 'Descuento por pago conjunto de varias facturas';

    if (!Array.isArray(facturas) || facturas.length === 0) {
        throw new ErrorCxc('Selecciona al menos una factura para aplicar la transferencia');
    }
    if (facturas.length > 60) {
        throw new ErrorCxc('Se permiten hasta 60 facturas por transferencia');
    }

    const cuentaIds = facturas.map((f) => Number(f.cuentaId));
    if (cuentaIds.some((id) => !Number.isInteger(id) || id <= 0)) {
        throw new ErrorCxc('Alguna de las facturas seleccionadas no es válida');
    }
    if (new Set(cuentaIds).size !== cuentaIds.length) {
        throw new ErrorCxc('Hay facturas duplicadas en la selección');
    }

    // 1. Cargar y bloquear todas las cuentas seleccionadas preservando el orden elegido por el usuario
    const cuentasCargadas = [];
    for (const reqItem of facturas) {
        const cId = Number(reqItem.cuentaId);
        const cuenta = await CuentaPorCobrar.findByPk(cId, { transaction: t, lock: t.LOCK.UPDATE });
        if (!cuenta) throw new ErrorCxc(`La cuenta por cobrar #${cId} ya no existe`, 404);
        if (Number(cuenta.clienteId) !== cid) {
            throw new ErrorCxc('Todas las facturas seleccionadas deben pertenecer al mismo cliente', 409);
        }
        if (cuenta.estado === 'Pagado' || Number(cuenta.saldoPendiente) <= 0.005) {
            throw new ErrorCxc(`Una de las facturas seleccionadas ya está pagada (cuenta #${cId})`, 409);
        }
        const venta = await Venta.findByPk(cuenta.ventaId, { transaction: t, lock: t.LOCK.UPDATE });
        if (!venta) throw new ErrorCxc(`La venta de la cuenta #${cId} ya no existe`, 404);

        const tasaCuenta = Number(cuenta.tasaCambio) || Number(venta.tasaCambio) || 1;
        const saldoActualUsd = aUsd(cuenta.saldoPendiente, cuenta.moneda, tasaCuenta);

        // Retención esperada si el usuario pidió declararla y la factura califica
        let retencionElegible = false;
        let retencionEstimadaUsd = 0;
        if (reqItem.retencion && venta.tipoDocumento === 'FACTURA' && Number(venta.montoIva) > 0) {
            const yaTieneRet = await RetencionIva.findOne({ where: { ventaId: venta.id }, attributes: ['id'], transaction: t });
            if (!yaTieneRet) {
                const ivaUsd = venta.moneda === 'BS' ? Number(venta.montoIva) / (Number(venta.tasaCambio) || 1) : Number(venta.montoIva);
                retencionEstimadaUsd = r2(Math.min(r2(ivaUsd * 0.75), saldoActualUsd));
                retencionElegible = retencionEstimadaUsd > 0;
            }
        }

        const saldoNetoUsd = r2(Math.max(0, saldoActualUsd - retencionEstimadaUsd));
        cuentasCargadas.push({
            cuentaId: cId,
            cuenta,
            venta,
            documento: venta.numeroDocumento,
            saldoActualUsd,
            retencionSolicitada: Boolean(reqItem.retencion) && retencionElegible,
            retencionEstimadaUsd,
            saldoNetoUsd,
            descuentoManualUsd: reqItem.montoDescuentoUsd !== undefined && reqItem.montoDescuentoUsd !== null && reqItem.montoDescuentoUsd !== ''
                ? r2(Math.max(0, Number(reqItem.montoDescuentoUsd)))
                : null,
        });
    }

    // 2. Calcular el plan de distribución (o usar descuentos manuales si modoDescuento === 'MANUAL')
    let distribucion;
    if (modoFaltante === 'DESCUENTO' && modoDescuento === 'MANUAL') {
        const totalNeto = r2(cuentasCargadas.reduce((s, it) => s + it.saldoNetoUsd, 0));
        const totalDescManual = r2(cuentasCargadas.reduce((s, it) => s + (it.descuentoManualUsd ?? 0), 0));
        const falta = r2(totalNeto - montoTransferenciaUsd);
        if (Math.abs(totalDescManual - falta) > 0.02) {
            throw new ErrorCxc(
                `La suma de los descuentos manuales ($${totalDescManual.toFixed(2)}) debe coincidir con el faltante ($${falta.toFixed(2)}) para saldar todas las facturas.`,
                400,
            );
        }
        const plan = cuentasCargadas.map((it) => {
            const desc = r2(it.descuentoManualUsd ?? 0);
            if (desc > it.saldoNetoUsd + 0.005) {
                throw new ErrorCxc(`El descuento en ${it.documento} ($${desc.toFixed(2)}) supera su saldo ($${it.saldoNetoUsd.toFixed(2)})`, 400);
            }
            const pago = r2(Math.max(0, it.saldoNetoUsd - desc));
            return { ...it, montoPagoUsd: pago, montoDescuentoUsd: desc, saldoFinalUsd: 0 };
        });
        distribucion = {
            plan,
            modoAplicado: 'DESCUENTO',
            totalPagoUsd: r2(plan.reduce((s, x) => s + x.montoPagoUsd, 0)),
            totalDescuentoUsd: r2(plan.reduce((s, x) => s + x.montoDescuentoUsd, 0)),
        };
    } else {
        distribucion = distribuirTransferencia({
            montoTransferenciaUsd,
            items: cuentasCargadas,
            modoFaltante,
            modoDescuento,
        });
    }

    // En modo PARCIAL, las facturas que quedaron con $0 de cobertura no se tocan ni se les declara retención
    const planEfectivo = distribucion.plan.filter((it) => it.montoPagoUsd > 0.005 || it.montoDescuentoUsd > 0.005);
    if (!planEfectivo.length) {
        throw new ErrorCxc('El monto no alcanzó para aplicar abono a ninguna factura');
    }

    // 3. Crear la cabecera de TransferenciasCxc
    const [txRow] = await sequelize.query(
        `INSERT INTO "TransferenciasCxc" (
            "clienteId", "fechaPago", moneda, "montoOriginal", "montoUsd", "montoBs", "tasaBcv",
            "metodoPago", "cuentaDestinoId", "cuentaDestinoNombre", referencia, "modoFaltante",
            "descuentoTotalUsd", "retencionTotalUsd", notas, "creadoPorId"
        ) VALUES (
            :clienteId, :fechaPago, :moneda, :montoOriginal, :montoUsd, :montoBs, :tasaBcv,
            :metodoPago, :cuentaDestinoId, :cuentaDestinoNombre, :referencia, :modoFaltante,
            :descuentoTotalUsd, :retencionTotalUsd, :notas, :creadoPorId
        ) RETURNING *`,
        {
            replacements: {
                clienteId: cid,
                fechaPago,
                moneda: monedaVal,
                montoOriginal: montoOrigNum,
                montoUsd: r2(distribucion.totalPagoUsd),
                montoBs: montoTransferenciaBs,
                tasaBcv: tasa,
                metodoPago: metodo,
                cuentaDestinoId: cuentaDest.id,
                cuentaDestinoNombre: cuentaDest.nombre,
                referencia: refLimpia,
                modoFaltante: distribucion.modoAplicado,
                descuentoTotalUsd: r2(distribucion.totalDescuentoUsd),
                retencionTotalUsd: 0, // se actualiza con el valor exacto tras declarar retenciones
                notas: notasLimpias,
                creadoPorId: usuarioId ? Number(usuarioId) : null,
            },
            type: sequelize.QueryTypes.SELECT,
            transaction: t,
        },
    );

    // 4. Repartir bolívares exactos entre los abonos en dinero para que la suma en Bs coincida al céntimo con la transferencia
    const conPago = planEfectivo.filter((it) => it.montoPagoUsd > 0.005);
    const totalPagoPlanUsd = r2(conPago.reduce((s, it) => s + it.montoPagoUsd, 0));
    const bsPorCuentaId = new Map();
    let bsAcum = 0;
    conPago.forEach((it, idx) => {
        if (idx === conPago.length - 1) {
            bsPorCuentaId.set(it.cuentaId, r2(Math.max(0, montoTransferenciaBs - bsAcum)));
        } else {
            const proporcion = totalPagoPlanUsd > 0 ? it.montoPagoUsd / totalPagoPlanUsd : 0;
            const bsItem = r2(montoTransferenciaBs * proporcion);
            bsAcum = r2(bsAcum + bsItem);
            bsPorCuentaId.set(it.cuentaId, bsItem);
        }
    });

    // 5. Ejecutar cada factura: Retención -> Pago en dinero -> Descuento (si aplica)
    const resultados = [];
    const abonoIdsDinero = [];
    let retencionTotalRealUsd = 0;
    let descuentoTotalRealUsd = 0;
    let facturasSaldadas = 0;
    let facturasParciales = 0;

    for (const item of planEfectivo) {
        let retDeclaradaUsd = 0;
        // 5a. Retención de IVA (75%)
        if (item.retencionSolicitada) {
            const ret = await declararRetencion({ venta: item.venta, porcentaje: 75, fecha: fechaPago, transaction: t });
            if (ret) {
                const tasaRet = Number(ret.tasaCambio) || Number(item.venta.tasaCambio) || 1;
                retDeclaradaUsd = aDolares(Number(ret.ivaRetenido), tasaRet);
                retencionTotalRealUsd = r2(retencionTotalRealUsd + retDeclaradaUsd);
                // Vincular el abono de retención a esta transferencia para trazabilidad completa
                if (ret.abonoId) {
                    await sequelize.query(
                        `UPDATE "Abonos" SET "transferenciaId" = :txId WHERE id = :abonoId`,
                        { replacements: { txId: txRow.id, abonoId: ret.abonoId }, transaction: t },
                    );
                }
            }
            await item.cuenta.reload({ transaction: t });
        }

        const tasaCuenta = Number(item.cuenta.tasaCambio) || Number(item.venta.tasaCambio) || 1;
        const saldoTrasRetUsd = aUsd(item.cuenta.saldoPendiente, item.cuenta.moneda, tasaCuenta);

        // 5b. Pago en dinero real
        let abonoDinero = null;
        let montoPagoAplicado = r2(Math.min(item.montoPagoUsd, saldoTrasRetUsd));
        // Si la diferencia con el saldo tras retención es de 1 centavo y no hay descuento, liquidar exacto
        if (item.montoDescuentoUsd <= 0.005 && Math.abs(saldoTrasRetUsd - montoPagoAplicado) <= 0.01 && item.saldoFinalUsd <= 0.005) {
            montoPagoAplicado = saldoTrasRetUsd;
        }
        if (montoPagoAplicado > 0.005) {
            const resPago = await registrarAbonoCxc({
                cuentaId: item.cuentaId,
                fecha: fechaPago,
                monto: montoPagoAplicado,
                metodo,
                referencia: refLimpia,
                notas: notasLimpias,
                tipo: 'ABONO',
                retencion: false, // ya se declaró arriba si correspondía
                cuentaDestinoId: cuentaDest.id,
                cuentaDestinoNombre: cuentaDest.nombre,
                transferenciaId: txRow.id,
                tasaPersonalizada: tasa,
                montoBsExacto: bsPorCuentaId.get(item.cuentaId) ?? null,
                // Si esta factura lleva descuento, forzamos línea ABONO de comisión por el dinero real cobrado
                forzarLineaAbonoComision: item.montoDescuentoUsd > 0.005,
                transaction: t,
            });
            abonoDinero = resPago.abono;
            abonoIdsDinero.push(abonoDinero.id);
            await item.cuenta.reload({ transaction: t });
        }

        // 5c. Descuento administrativo en CxC (sin movimiento de caja y sin comisión)
        let abonoDescuento = null;
        let descuentoAplicado = 0;
        if (item.montoDescuentoUsd > 0.005) {
            const saldoAntesDescUsd = aUsd(item.cuenta.saldoPendiente, item.cuenta.moneda, tasaCuenta);
            descuentoAplicado = Math.abs(saldoAntesDescUsd - item.montoDescuentoUsd) <= 0.02
                ? saldoAntesDescUsd
                : r2(Math.min(item.montoDescuentoUsd, saldoAntesDescUsd));
            if (descuentoAplicado > 0.005) {
                const resDesc = await registrarAbonoCxc({
                    cuentaId: item.cuentaId,
                    fecha: fechaPago,
                    monto: descuentoAplicado,
                    metodo: METODO_DESCUENTO,
                    referencia: refLimpia || `TX-${txRow.id}`,
                    notas: motivoDescLimpio,
                    tipo: 'ABONO',
                    retencion: false,
                    transferenciaId: txRow.id,
                    tasaPersonalizada: tasa,
                    transaction: t,
                });
                abonoDescuento = resDesc.abono;
                descuentoTotalRealUsd = r2(descuentoTotalRealUsd + descuentoAplicado);
                await item.cuenta.reload({ transaction: t });
            }
        }

        const saldoFinalRealUsd = aUsd(item.cuenta.saldoPendiente, item.cuenta.moneda, tasaCuenta);
        const saldada = saldoFinalRealUsd <= 0.005;
        if (saldada) facturasSaldadas += 1;
        else facturasParciales += 1;

        resultados.push({
            cuentaId: item.cuentaId,
            ventaId: item.venta.id,
            documento: item.documento,
            retencionUsd: retDeclaradaUsd,
            montoPagoUsd: montoPagoAplicado,
            montoPagoBs: abonoDinero ? Number(abonoDinero.montoBs || abonoDinero.montoVes || 0) : 0,
            montoDescuentoUsd: descuentoAplicado,
            saldoRestanteUsd: saldoFinalRealUsd,
            saldada,
            abonoId: abonoDinero?.id || null,
            descuentoAbonoId: abonoDescuento?.id || null,
        });
    }

    // 6. Actualizar totales reales en TransferenciasCxc
    await sequelize.query(
        `UPDATE "TransferenciasCxc"
            SET "retencionTotalUsd" = :ret, "descuentoTotalUsd" = :desc, "updatedAt" = NOW()
          WHERE id = :id`,
        { replacements: { ret: retencionTotalRealUsd, desc: descuentoTotalRealUsd, id: txRow.id }, transaction: t },
    );

    const facturasSinCobertura = distribucion.plan
        .filter((it) => it.montoPagoUsd <= 0.005 && it.montoDescuentoUsd <= 0.005)
        .map((it) => ({ cuentaId: it.cuentaId, documento: it.documento, saldoUsd: it.saldoActualUsd }));

    return {
        transferencia: {
            ...txRow,
            retencionTotalUsd: retencionTotalRealUsd,
            descuentoTotalUsd: descuentoTotalRealUsd,
        },
        abonoIdsDinero,
        resultados,
        facturasSinCobertura,
        resumen: {
            facturasAfectadas: resultados.length,
            facturasSaldadas,
            facturasParciales,
            totalPagadoUsd: r2(resultados.reduce((s, r) => s + r.montoPagoUsd, 0)),
            totalPagadoBs: montoTransferenciaBs,
            descuentoTotalUsd: descuentoTotalRealUsd,
            retencionTotalUsd: retencionTotalRealUsd,
            cuentaDestinoNombre: cuentaDest.nombre,
            modoFaltante: distribucion.modoAplicado,
        },
    };
}
