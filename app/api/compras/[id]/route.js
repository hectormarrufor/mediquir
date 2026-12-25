import { NextResponse } from 'next/server';
import db from '@/models/index';
import { requerirStaff } from '../../inventario/_lib';
import { requerirAdmin } from '../../_lib/acceso';
import { buscarCompraDuplicada } from '../../_lib/compraDuplicada';
import { ErrorPago, fechaDePago, metodoValido } from '../../_lib/pagosCompra';
import { aBolivaresExacto, retencionCompra } from '@/app/constants/facturacion';
import { exacto } from '@/app/helpers/sinRedondeo';
import { rolDe } from '@/app/constants/roles';
import { emitirRealtime } from '@/app/api/_lib/realtime';
import { invalidarCacheCatalogoPublico } from '@/app/api/productos/_cachePublico';
const { sequelize, FacturaCompra, EntradaInventario, Producto, MovimientoFinanciero, CuentaPorPagar, Proveedor, RetencionIva, User, Empleado, NotaFiscal, Correlativo } = db;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Detalle de una compra: documento, proveedor, productos que entraron y su retención de IVA (si la tiene)
export async function GET(request, { params }) {
    const acceso = await requerirStaff();
    if (acceso.error) return acceso.error;
    try {
        const { id } = await params;
        const factura = await FacturaCompra.findOne({
            where: UUID_REGEX.test(id) ? { id } : { numeroDocumento: id },
            include: [
                { model: Proveedor, as: 'proveedor', attributes: ['id', 'nombre', 'identificacion', 'telefono', 'retencionIvaPorDefecto'] },
                { model: EntradaInventario, as: 'entradas', include: [{ model: Producto, as: 'producto', attributes: ['id', 'nombre', 'codigo', 'costoUsd', 'stockAlmacen'] }] },
                { model: RetencionIva, as: 'retenciones', attributes: ['id', 'tipo', 'estado', 'comprobante', 'fecha', 'ivaRetenido', 'porcentajeRetencion'] },
                { model: User, as: 'registrador', attributes: ['id', 'user'], include: [{ model: Empleado, as: 'empleado', attributes: ['nombre', 'apellido'] }] },
            ],
        });
        // Un vendedor solo ve las compras que él registró (y sin los pagos ni la deuda con el proveedor)
        const esVend = rolDe(acceso.sesion) === 'vendedor';
        if (!factura || (esVend && Number(factura.registradoPorId) !== Number(acceso.sesion.id))) {
            return NextResponse.json({ error: 'Compra no encontrada' }, { status: 404 });
        }
        if (esVend) return NextResponse.json(factura);

        // Cuenta por pagar (si fue a crédito) y los pagos asentados en caja para esta compra
        const [cuentaPorPagar, pagos] = await Promise.all([
            CuentaPorPagar.findOne({ where: { facturaCompraId: factura.id } }),
            MovimientoFinanciero.findAll({
                where: { facturaCompraId: factura.id, tipo: 'GASTO' },
                attributes: ['id', 'fecha', 'metodoPago', 'referencia', 'montoUsd', 'montoVes', 'tasaBcvAplicada', 'descripcion'],
                order: [['fecha', 'ASC'], ['id', 'ASC']],
            }),
        ]);
        return NextResponse.json({ ...factura.toJSON(), cuentaPorPagar, pagos });
    } catch (error) {
        console.error('Detalle de compra:', error);
        return NextResponse.json({ error: 'No se pudo cargar la compra' }, { status: 500 });
    }
}

// Corrección administrativa de una compra ya registrada (moneda, tasa, documento o un pago en caja)
export async function PATCH(request, { params }) {
    const acceso = await requerirAdmin();
    if (acceso.error) return acceso.error;

    const t = await sequelize.transaction();
    try {
        const { id } = await params;
        const body = await request.json().catch(() => ({}));
        const whereClause = UUID_REGEX.test(id) ? { id } : { numeroDocumento: id };

        const factura = await FacturaCompra.findOne({
            where: whereClause,
            include: [
                { model: EntradaInventario, as: 'entradas' },
                { model: RetencionIva, as: 'retenciones' },
                { model: CuentaPorPagar, as: 'cuentaPorPagar' },
                { model: MovimientoFinanciero, as: 'movimientos', where: { tipo: 'GASTO' }, required: false },
            ],
            transaction: t,
        });

        if (!factura) {
            await t.rollback();
            return NextResponse.json({ error: 'Compra no encontrada' }, { status: 404 });
        }

        const esFactura = factura.tipoDocumento === 'FACTURA';
        const numeroViejo = factura.numeroDocumento;
        const controlViejo = factura.numeroControl;
        const monedaVieja = factura.moneda;
        const tasaVieja = Number(factura.tasaCambio) || 1;

        const numeroNuevo = body.numeroDocumento !== undefined
            ? String(body.numeroDocumento || '').trim().slice(0, 60)
            : numeroViejo;
        if (!numeroNuevo) {
            await t.rollback();
            return NextResponse.json({ error: 'El número de documento no puede quedar vacío' }, { status: 400 });
        }

        const controlNuevo = body.numeroControl !== undefined
            ? (esFactura ? (String(body.numeroControl || '').trim().slice(0, 30) || null) : null)
            : controlViejo;

        if (numeroNuevo !== numeroViejo || controlNuevo !== controlViejo) {
            const dup = await buscarCompraDuplicada({
                proveedorId: factura.proveedorId,
                tipo: factura.tipoDocumento,
                numero: numeroNuevo,
                control: esFactura ? controlNuevo : null,
                transaction: t,
            });
            if (dup.exacta && dup.exacta.id !== factura.id) {
                await t.rollback();
                return NextResponse.json({
                    error: `Ya existe otro documento con ese ${dup.exacta.por === 'control' ? 'número de control' : 'número'} (${dup.exacta.numeroDocumento}) para este proveedor.`,
                }, { status: 409 });
            }
        }

        const monedaNueva = body.moneda !== undefined ? body.moneda : monedaVieja;
        if (!['USD', 'BS'].includes(monedaNueva)) {
            await t.rollback();
            return NextResponse.json({ error: 'Moneda inválida' }, { status: 400 });
        }

        const tasaNueva = body.tasaCambio !== undefined ? Number(body.tasaCambio) : tasaVieja;
        if (!(tasaNueva > 0)) {
            await t.rollback();
            return NextResponse.json({ error: 'La tasa de cambio debe ser mayor a 0' }, { status: 400 });
        }

        const cambiaMonedaOTasa = monedaNueva !== monedaVieja || Math.abs(tasaNueva - tasaVieja) > 1e-6;
        const productosRecalculados = [];

        if (cambiaMonedaOTasa) {
            const retEmitida = (factura.retenciones || []).find((r) => r.tipo === 'COMPRA' && Boolean(r.comprobante));
            if (retEmitida) {
                await t.rollback();
                return NextResponse.json({
                    error: `Esta compra ya tiene comprobante de retención emitido (${retEmitida.comprobante}): no se puede cambiar moneda o tasa automáticamente.`,
                }, { status: 409 });
            }

            const cxp = factura.cuentaPorPagar;
            if (cxp && Number(cxp.saldoPendiente) < Number(cxp.montoTotal) - 0.01) {
                await t.rollback();
                return NextResponse.json({
                    error: 'Esta compra a crédito ya tiene abonos o pagos aplicados: edita los montos manualmente para evitar descuadres.',
                }, { status: 409 });
            }

            const factorViejo = monedaVieja === 'BS' ? 1 / tasaVieja : 1;
            const factorNuevo = monedaNueva === 'BS' ? 1 / tasaNueva : 1;
            const ratio = factorNuevo / factorViejo;

            if (Math.abs(ratio - 1) > 1e-9 && factura.entradas?.length) {
                const prodIds = [...new Set(factura.entradas.map((e) => e.productoId).filter(Boolean))];
                const prods = prodIds.length
                    ? await Producto.findAll({ where: { id: prodIds }, transaction: t, lock: t.LOCK.UPDATE })
                    : [];
                const prodMap = new Map(prods.map((p) => [p.id, p]));

                for (const entrada of factura.entradas) {
                    const costoUnitViejo = Number(entrada.costoUnitario) || 0;
                    const costoUnitNuevo = exacto(costoUnitViejo * ratio);
                    await entrada.update({ costoUnitario: costoUnitNuevo }, { transaction: t });

                    const prod = prodMap.get(entrada.productoId);
                    if (prod) {
                        const stock = Number(prod.stockAlmacen) || 0;
                        const costoAct = Number(prod.costoUsd) || 0;
                        const cant = Number(entrada.cantidad) || 0;
                        const recalculado = stock > 0
                            ? costoAct + (cant / stock) * (costoUnitNuevo - costoUnitViejo)
                            : costoUnitNuevo;
                        const costoNuevoFinal = recalculado > 0
                            ? Number(recalculado.toFixed(5))
                            : Number(costoUnitNuevo.toFixed(5));
                        await prod.update({ costoUsd: costoNuevoFinal }, { transaction: t });
                        productosRecalculados.push({
                            productoId: prod.id,
                            nombre: prod.nombre,
                            costoAnterior: costoAct,
                            costoNuevo: costoNuevoFinal,
                        });
                    }
                }
            }

            // Si es de contado y no enviaron edición explícita del pago, ajustamos su movimiento único de caja
            if (factura.condicionPago === 'Contado' && !body.pagoEditado && factura.movimientos?.length === 1) {
                const mov = factura.movimientos[0];
                const neto = exacto(Number(factura.totalFinal) - (Number(factura.montoRetencion) || 0));
                const montoUsdNuevo = monedaNueva === 'USD' ? Number(neto.toFixed(2)) : Number((neto / tasaNueva).toFixed(2));
                const montoVesNuevo = monedaNueva === 'BS' ? Number(neto.toFixed(2)) : Number((neto * tasaNueva).toFixed(2));
                await mov.update({
                    montoUsd: montoUsdNuevo,
                    montoVes: montoVesNuevo,
                    tasaBcvAplicada: tasaNueva,
                }, { transaction: t });
            }

            if (cxp) {
                await cxp.update({ moneda: monedaNueva, tasaCambio: tasaNueva }, { transaction: t });
            }

            const retPendiente = (factura.retenciones || []).find((r) => r.tipo === 'COMPRA' && r.estado === 'PENDIENTE' && !r.comprobante);
            if (retPendiente) {
                const base = exacto(Math.max(0, Number(factura.subtotal) - (Number(factura.montoExento) || 0)));
                const aBs = (v) => aBolivaresExacto(Number(v) || 0, monedaNueva === 'BS' ? 1 : tasaNueva);
                const calc = retencionCompra({
                    moneda: monedaNueva,
                    tasaCambio: tasaNueva,
                    montoIva: Number(factura.montoIva) || 0,
                    porcentaje: Number(retPendiente.porcentajeRetencion) || 75,
                });
                await retPendiente.update({
                    baseImponible: aBs(base),
                    montoIva: calc.ivaBs,
                    ivaRetenido: calc.retenidoBs,
                    tasaCambio: tasaNueva,
                }, { transaction: t });
            }
        }

        // Si cambió el número de documento, actualizamos justificaciones y referencia si coincidía
        if (numeroNuevo !== numeroViejo) {
            for (const entrada of (factura.entradas || [])) {
                await entrada.update({ justificacion: `Compra ${factura.tipoDocumento} Nro: ${numeroNuevo}` }, { transaction: t });
            }
            for (const mov of (factura.movimientos || [])) {
                const cambiosMov = {};
                if (mov.referencia === numeroViejo) cambiosMov.referencia = numeroNuevo;
                if (typeof mov.descripcion === 'string' && mov.descripcion.includes(numeroViejo)) {
                    cambiosMov.descripcion = mov.descripcion.replace(numeroViejo, numeroNuevo);
                }
                if (Object.keys(cambiosMov).length) await mov.update(cambiosMov, { transaction: t });
            }
        }

        // Corrección manual de un pago/transferencia específica de esta compra
        if (body.pagoEditado && Number(body.pagoEditado.id) > 0) {
            const p = body.pagoEditado;
            const mov = await MovimientoFinanciero.findOne({
                where: { id: Number(p.id), facturaCompraId: factura.id, tipo: 'GASTO' },
                transaction: t,
                lock: t.LOCK.UPDATE,
            });
            if (!mov) {
                await t.rollback();
                return NextResponse.json({ error: 'El movimiento de pago no pertenece a esta compra' }, { status: 404 });
            }
            const metodo = metodoValido(p.metodoPago);
            if (!metodo) {
                await t.rollback();
                return NextResponse.json({ error: 'Método de pago inválido' }, { status: 400 });
            }
            let fechaPago;
            try {
                fechaPago = fechaDePago(p.fecha);
            } catch (err) {
                await t.rollback();
                return NextResponse.json({ error: err instanceof ErrorPago ? err.message : 'Fecha inválida' }, { status: 400 });
            }
            const montoUsd = Number(p.montoUsd);
            const montoVes = Number(p.montoVes);
            const tasaPago = Number(p.tasaBcvAplicada);
            if (!(montoUsd > 0) || !(montoVes > 0) || !(tasaPago > 0)) {
                await t.rollback();
                return NextResponse.json({ error: 'Montos y tasa del pago deben ser mayores a 0' }, { status: 400 });
            }
            await mov.update({
                metodoPago: metodo,
                referencia: p.referencia !== undefined ? (String(p.referencia || '').trim().slice(0, 100) || null) : mov.referencia,
                fecha: fechaPago,
                montoUsd: Number(montoUsd.toFixed(2)),
                montoVes: Number(montoVes.toFixed(2)),
                tasaBcvAplicada: tasaPago,
            }, { transaction: t });
        }

        const updatesFactura = {
            numeroDocumento: numeroNuevo,
            numeroControl: controlNuevo,
            moneda: monedaNueva,
            tasaCambio: tasaNueva,
        };
        if (body.fechaFactura && /^\d{4}-\d{2}-\d{2}$/.test(String(body.fechaFactura).slice(0, 10))) {
            updatesFactura.fechaFactura = String(body.fechaFactura).slice(0, 10);
        }
        if (body.fechaRecepcion && /^\d{4}-\d{2}-\d{2}$/.test(String(body.fechaRecepcion).slice(0, 10))) {
            updatesFactura.fechaRecepcion = String(body.fechaRecepcion).slice(0, 10);
        }
        if (factura.esGasto && body.descripcionGasto !== undefined) {
            const desc = String(body.descripcionGasto || '').trim().slice(0, 200);
            if (desc.length < 3) {
                await t.rollback();
                return NextResponse.json({ error: 'Describe en qué fue el gasto' }, { status: 400 });
            }
            updatesFactura.descripcionGasto = desc;
        }

        await factura.update(updatesFactura, { transaction: t });
        await t.commit();

        await emitirRealtime('compras:cambio', { motivo: 'compra_editada', compraId: factura.id });
        await emitirRealtime('inventario:cambio', { motivo: 'compra_editada' });
        await emitirRealtime('pagos:cambio', { motivo: 'compra_editada' });

        return NextResponse.json({
            success: true,
            factura,
            productosRecalculados,
        });
    } catch (error) {
        if (!t.finished) await t.rollback();
        console.error('Error editando compra:', error);
        return NextResponse.json({ error: 'No se pudo corregir la compra', detalle: error.message }, { status: 500 });
    }
}

export async function DELETE(request, { params }) {
    const t = await sequelize.transaction();

    try {
        const { id } = await params;

        let whereClause = UUID_REGEX.test(id) ? { id } : { numeroDocumento: id };

        // 1. Buscar la factura de compra junto con sus entradas de inventario y detalles
        const facturaAMatar = await FacturaCompra.findOne({
            where: whereClause,
            include: [{ model: EntradaInventario, as: 'entradas' }],
            transaction: t
        });

        if (!facturaAMatar) {
            await t.rollback();
            return NextResponse.json({ error: 'Factura de compra no encontrada' }, { status: 404 });
        }

        // 2. REGLA DE ORO: Verificar si es la última factura de compra registrada
        const ultimaFactura = await FacturaCompra.findOne({
            order: [['createdAt', 'DESC']],
            transaction: t
        });

        if (!ultimaFactura || ultimaFactura.id !== facturaAMatar.id) {
            await t.rollback();
            return NextResponse.json({ 
                error: 'Seguridad del Sistema: Solo se permite eliminar la última factura de compra registrada para no alterar el historial de costos ponderados.' 
            }, { status: 400 });
        }

        // 3. Revertir el stock en el inventario de cada producto involucrado
        for (const entrada of facturaAMatar.entradas) {
            const producto = await Producto.findByPk(entrada.productoId, { transaction: t });
            if (producto) {
                // Restamos del stock actual las unidades que habían entrado en esta factura
                const nuevoStock = Math.max(0, Number(producto.stockAlmacen) - Number(entrada.cantidad));
                producto.stockAlmacen = nuevoStock;
                if (producto.inventarioAuditado && nuevoStock <= 0) {
                    producto.enFalla = true;
                    producto.fallaReportadaAt = new Date();
                    producto.fallaReportadaPorId = null;
                }
                
                // Nota sobre costos y precios: 
                // Revertir matemáticamente un costo ponderado exacto requiere recalcular el estado anterior del inventario. 
                // Por seguridad operativa, el stock se devuelve, pero el costo/precios se pueden auditar manualmente si hubo variaciones.
                
                await producto.save({ transaction: t });
            }
        }

        // Una compra con notas de crédito o débito de su proveedor no se borra: la nota quedaría colgando en el libro de compras
        const notas = await NotaFiscal.count({ where: { facturaCompraId: facturaAMatar.id, origen: 'COMPRA' }, transaction: t });
        if (notas > 0) {
            await t.rollback();
            return NextResponse.json({ error: 'Esta compra tiene notas de crédito o débito registradas: elimínalas primero.' }, { status: 409 });
        }

        // 4. Destruir dependencias financieras y registros asociados (Cascada controlada)
        await MovimientoFinanciero.destroy({ where: { facturaCompraId: facturaAMatar.id }, transaction: t });
        await CuentaPorPagar.destroy({ where: { facturaCompraId: facturaAMatar.id }, transaction: t });

        // Su comprobante de retención de IVA también se va (antes quedaba huérfano en el libro de compras). Si era el último
        // comprobante emitido, el correlativo retrocede para no dejar un hueco en la numeración.
        const retenciones = await RetencionIva.findAll({ where: { facturaCompraId: facturaAMatar.id, tipo: 'COMPRA' }, transaction: t });
        for (const r of retenciones) {
            const secuencia = /^\d{14}$/.test(String(r.comprobante || '')) ? Number(String(r.comprobante).slice(-8)) : null;
            await r.destroy({ transaction: t });
            // Un comprobante puede agrupar varias facturas: si otra lo sigue usando, su número no se libera
            const compartido = secuencia && await RetencionIva.count({ where: { tipo: 'COMPRA', comprobante: r.comprobante }, transaction: t });
            if (secuencia && !compartido) {
                const corr = await Correlativo.findOne({ where: { prefijo: 'RET-COMPRA' }, transaction: t, lock: t.LOCK.UPDATE });
                if (corr && Number(corr.siguienteNumero) === secuencia + 1) await corr.update({ siguienteNumero: secuencia }, { transaction: t });
            }
        }
        await EntradaInventario.destroy({ where: { facturaCompraId: facturaAMatar.id }, transaction: t });

        // 5. Destruir la cabecera (FacturaCompra)
        await facturaAMatar.destroy({ transaction: t });

        await t.commit();
        invalidarCacheCatalogoPublico();
        await emitirRealtime('compras:cambio', { motivo: 'compra_eliminada', compraId: facturaAMatar.id });
        await emitirRealtime('inventario:cambio', { motivo: 'compra_eliminada' });

        return NextResponse.json({ 
            success: true, 
            message: 'La última factura de compra fue eliminada y el inventario fue revertido con éxito.' 
        }, { status: 200 });

    } catch (error) {
        if (!t.finished) await t.rollback();
        console.error('Error al eliminar la factura de compra:', error);
        return NextResponse.json({ error: 'Error interno al procesar la eliminación', detalle: error.message }, { status: 500 });
    }
}