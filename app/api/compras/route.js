import { NextResponse } from 'next/server';
import { Op } from 'sequelize';
import sequelize from '@/sequelize';
import db from '@/models';
import { requerirNoVendedor } from '../_lib/acceso';
import { rolDe } from '@/app/constants/roles';
import { aBolivaresExacto, retencionCompra } from '@/app/constants/facturacion';
import { exacto, formatoExacto } from '@/app/helpers/sinRedondeo';
import { fechaCaracas } from '@/app/constants/hora';
import { notificarCabezas } from '@/app/handlers/notificar';
import { emitirRealtime } from '@/app/api/_lib/realtime';
import { siguienteComprobante, usarComprobanteManual, periodoDe, marcarRetencionPendiente } from '../_lib/retenciones';
import { ErrorNumeracion } from '../_lib/numeracion';
import { buscarCompraDuplicada } from '../_lib/compraDuplicada';
import { CONFIG_FISCAL } from '@/app/constants/empresa';
import { datosProveedor, rifRepetido } from '../proveedores/_datos';
import { esSinRif } from '@/app/constants/identificacion';
import { estaEnFalla } from '@/app/constants/estadoInventario';
import { aplicarEntradaCompraProducto, registrarAuditoriaLog } from '@/app/api/inventario/_estadoStock';
import { invalidarCacheCatalogoPublico } from '@/app/api/productos/_cachePublico';
const { RetencionIva, Proveedor, Producto, EntradaInventario, FacturaCompra, CategoriaFinanciera, MovimientoFinanciero, CuentaPorPagar, User, Empleado } = db;

class ErrorCompra extends Error {
    constructor(mensaje, status = 400) { super(mensaje); this.status = status; }
}

// GET: Listar historial de compras
export async function GET(request) {
    const acceso = await requerirNoVendedor();
    if (acceso.error) return acceso.error;
    try {
        const { searchParams } = new URL(request.url);
        const fechaInicio = searchParams.get('fechaInicio');
        const fechaFin = searchParams.get('fechaFin');

        let whereClause = {};
        if (fechaInicio && fechaFin) {
            whereClause.createdAt = { [Op.between]: [`${fechaInicio} 00:00:00`, `${fechaFin} 23:59:59`] };
        } else if (fechaInicio) {
            whereClause.createdAt = { [Op.between]: [`${fechaInicio} 00:00:00`, `${fechaInicio} 23:59:59`] };
        }

        // ?pendientes=1: todo lo que falta por pagar (y por retener solo si somos agentes de retención)
        if (searchParams.get('pendientes') === '1') {
            if (CONFIG_FISCAL.agenteRetencionIva) {
                const conRetPendiente = await RetencionIva.findAll({ where: { tipo: 'COMPRA', estado: 'PENDIENTE' }, attributes: ['facturaCompraId'], raw: true });
                whereClause = { [Op.or]: [{ '$cuentaPorPagar.saldoPendiente$': { [Op.gt]: 0.005 } }, { id: conRetPendiente.map((r) => r.facturaCompraId).filter(Boolean) }] };
            } else {
                whereClause = { '$cuentaPorPagar.saldoPendiente$': { [Op.gt]: 0.005 } };
            }
        }

        // ?proveedorId=..&soloFacturas=1: las facturas de un proveedor (para elegir la que afecta una nota de débito)
        if (Number(searchParams.get('proveedorId')) > 0) whereClause.proveedorId = Number(searchParams.get('proveedorId'));
        if (searchParams.get('soloFacturas') === '1') whereClause.tipoDocumento = 'FACTURA';

        // Un vendedor solo ve las compras que él registró
        if (rolDe(acceso.sesion) === 'vendedor') whereClause.registradoPorId = Number(acceso.sesion.id);

        const facturas = await FacturaCompra.findAll({
            where: whereClause,
            include: [
                { model: Proveedor, as: 'proveedor', attributes: ['id', 'nombre', 'identificacion', 'telefono', 'retencionIvaPorDefecto'] },
                // Estado del pago y de la retención de cada compra (para filtrar «por pagar» / «falta retener» y pagar desde la lista)
                { model: CuentaPorPagar, as: 'cuentaPorPagar', attributes: ['id', 'moneda', 'montoTotal', 'saldoPendiente', 'fechaVencimiento', 'estado', 'tasaCambio'], required: false },
                { model: RetencionIva, as: 'retenciones', attributes: ['id', 'estado', 'comprobante', 'fecha', 'ivaRetenido', 'porcentajeRetencion'], where: { tipo: 'COMPRA' }, required: false },
                { model: MovimientoFinanciero, as: 'movimientos', attributes: ['id', 'fecha', 'metodoPago', 'referencia', 'montoUsd', 'montoVes', 'tasaBcvAplicada'], where: { tipo: 'GASTO' }, required: false },
                { 
                    model: User, 
                    as: 'registrador', 
                    attributes: ['id', 'user'],
                    include: [{ model: Empleado, as: 'empleado', attributes: ['nombre', 'apellido'] }]
                }
            ],
            order: [['createdAt', 'DESC']]
        });

        return NextResponse.json(facturas);
    } catch (error) {
        console.error('Error al obtener facturas de compra:', error);
        return NextResponse.json({ error: 'Error al obtener las compras' }, { status: 500 });
    }
}

export async function POST(request) {
    const acceso = await requerirNoVendedor();
    if (acceso.error) return acceso.error;
    const esVend = rolDe(acceso.sesion) === 'vendedor';
    try {
        const body = await request.json();
        if (esVend) body.registradoPorId = Number(acceso.sesion.id); // la compra queda a nombre de quien la registra
        const {
            simular,
            comprobanteManual, // número del comprobante de retención si ya se emitió en el sistema anterior (opcional)
            proveedorId, 
            nuevoProveedor, 
            tipoDocumento, 
            numeroDocumento, 
            fechaFactura,
            condicionPago, 
            diasCredito,   
            detalles, 
            subtotal,
            montoIva: montoIvaCliente,
            montoRetencion: montoRetencionCliente,
            totalFinal: totalFinalCliente,
            moneda,
            tasaCambio,
            metodoPago,
            referencia,
            registradoPorId,
            numeroControl: numeroControlCliente,
            fechaRecepcion,
            montoExento: montoExentoCliente,
            porcentajeRetencion: porcentajeRetencionCliente,
            aplicarRetencion,
            retencionModo,
            esGasto: esGastoCliente,
            descripcionGasto: descripcionGastoCliente,
            categoriaGastoId: categoriaGastoCliente
        } = body;
        const esGasto = esGastoCliente === true;

        // Un vendedor registra la compra (stock y costo) pero NO cambia precios de venta
        if (esVend && Array.isArray(detalles)) detalles.forEach((d) => { d.aceptarCambioPrecio = false; d.aceptarPrecio6 = false; d.aceptarPrecio7 = false; });

        // Un gasto no lleva productos (no toca el inventario): lleva una descripción, una categoría y el monto
        const descripcionGasto = String(descripcionGastoCliente || '').trim().slice(0, 200);
        if (esGasto) {
            if (descripcionGasto.length < 3) return NextResponse.json({ error: 'Describe en qué fue el gasto' }, { status: 400 });
            if (!(Number(subtotal) > 0)) return NextResponse.json({ error: 'El gasto necesita un monto mayor a 0' }, { status: 400 });
        } else if (!detalles || detalles.length === 0) {
            return NextResponse.json({ error: 'La compra no tiene productos' }, { status: 400 });
        }
        const lineas = esGasto ? [] : detalles;

        // No se compra ni se vende a granel: toda cantidad es un entero positivo
        const cantidadInvalida = lineas.find((item) => !Number.isInteger(Number(item.cantidad)) || Number(item.cantidad) < 1);
        if (cantidadInvalida) {
            return NextResponse.json({ error: 'Las cantidades deben ser números enteros mayores a 0' }, { status: 400 });
        }

        // Tipo de documento y montos fiscales: los decide el servidor.
        //  · NOTA DE ENTREGA: no es un documento fiscal. Sin IVA, sin retención, sin número de control y no entra al libro de compras.
        //  · FACTURA: lleva IVA, número de control y la empresa (agente de retención) le retiene al proveedor el 75 % o el 100 % del IVA.
        //    La retención se calcula aquí (el navegador solo puede pedir NO retener con aplicarRetencion = false) y genera su comprobante con el correlativo.
        if (!['FACTURA', 'NOTA_ENTREGA'].includes(tipoDocumento)) {
            return NextResponse.json({ error: 'Tipo de documento inválido: una compra es una factura o una nota de entrega' }, { status: 400 });
        }
        // A crédito nace una cuenta por pagar con su vencimiento: sin días de crédito no se podía guardar (la cuenta exige la fecha)
        if (!['Contado', 'Credito'].includes(condicionPago)) {
            return NextResponse.json({ error: 'Condición de pago inválida: de contado o a crédito' }, { status: 400 });
        }
        if (condicionPago === 'Credito' && !(Number.isInteger(Number(diasCredito)) && Number(diasCredito) >= 1)) {
            return NextResponse.json({ error: 'Indica los días de crédito (1 o más)' }, { status: 400 });
        }
        if (!['USD', 'BS'].includes(moneda)) return NextResponse.json({ error: 'Moneda inválida' }, { status: 400 });
        if (moneda === 'BS' && !(Number(tasaCambio) > 0)) return NextResponse.json({ error: 'Falta la tasa de cambio de la factura' }, { status: 400 });
        const esFactura = tipoDocumento === 'FACTURA';
        // Los montos se guardan TAL CUAL (sin redondear a céntimos): lo que se escribió en la factura y lo que da de ahí.
        // `exacto` solo quita el ruido de la coma flotante (7,665000000000001 -> 7,665).
        const subtotalNum = exacto(Number(subtotal) || 0);
        const montoExento = esFactura ? exacto(Math.min(Math.max(0, Number(montoExentoCliente) || 0), subtotalNum)) : 0;
        // En un gasto el IVA lo calcula el servidor: es el de la alícuota general sobre lo que no es exento
        const montoIva = esFactura ? (esGasto ? exacto((subtotalNum - montoExento) * CONFIG_FISCAL.alicuotaGeneral / 100) : exacto(Math.max(0, Number(montoIvaCliente) || 0))) : 0;
        const numeroControl = esFactura ? numeroControlCliente : null;
        const totalFinal = exacto(subtotalNum + montoIva);
        const porcentajeRetencion = [75, 100].includes(Number(porcentajeRetencionCliente)) ? Number(porcentajeRetencionCliente) : CONFIG_FISCAL.porcentajeRetencionCompras;
        // Cuándo se retiene: 'ahora' (comprobante al registrar), 'despues' (queda «Falta retener» y se hace al pagar; solo a crédito) o 'no'
        const aplicaRetencion = CONFIG_FISCAL.agenteRetencionIva && esFactura && montoIva > 0;
        const modoRetencion = !aplicaRetencion ? 'no' : (['ahora', 'despues', 'no'].includes(retencionModo) ? retencionModo : (aplicarRetencion === false ? 'no' : 'ahora'));
        const retiene = aplicaRetencion && modoRetencion === 'ahora';
        const retencionPendiente = aplicaRetencion && modoRetencion === 'despues' && condicionPago === 'Credito';
        // Misma regla que la retención al pagar y que la pantalla: IVA en Bs (tasa completa, a céntimos) × %, a céntimos.
        // Así el comprobante, el libro y lo que se le descuenta al proveedor dan exactamente lo mismo.
        const calcRetencion = retiene ? retencionCompra({ moneda, tasaCambio, montoIva, porcentaje: porcentajeRetencion }) : null;
        const montoRetencion = calcRetencion ? calcRetencion.enMoneda : 0;

        // Datos fiscales coherentes: no se puede retener más IVA del que tiene la factura
        if (Number(montoRetencion) > Number(montoIva) + 0.005) {
            return NextResponse.json({ error: 'La retención no puede ser mayor que el IVA de la factura' }, { status: 400 });
        }

        const simulacionResultados = [];
        // Precio de ESTA compra por unidad, en dólares, tal cual se escribió (si la factura es en Bs, con la tasa de la factura)
        const precioUsdDe = (item) => (moneda === 'BS' ? Number(item.precioCompraUnitario) / Number(tasaCambio) : Number(item.precioCompraUnitario));

        // --- FASE 1: SIMULACIÓN DE COSTOS PONDERADOS ---
        // Una sola consulta para todos los productos (antes era una por línea, y otra más por línea al registrar)
        const idsProductos = [...new Set(lineas.map((item) => Number(item.productoId || item.id)).filter(Boolean))];
        const productosPorId = new Map(
            (idsProductos.length ? await Producto.findAll({ where: { id: idsProductos } }) : []).map((p) => [p.id, p])
        );
        for (const item of lineas) {
            const prodId = Number(item.productoId || item.id);
            const producto = productosPorId.get(prodId);
            if (!producto) continue;

            const estabaEnFalla = estaEnFalla(producto);
            const stockActual = estabaEnFalla ? 0 : (Number(producto.stockAlmacen) || 0);
            const costoActual = Number(producto.costoUsd) || 0;
            const cantidadComprada = Number(item.cantidad) || 0;
            const precioCompraUsd = precioUsdDe(item);
            const p6Ref = Number(producto.precio6) || 0;

            // Guarda anti-error de moneda: si se marcó BS pero los precios estaban en USD, el costo convertido queda ~900× menor
            if (moneda === 'BS' && precioCompraUsd > 0) {
                const ref = Math.max(costoActual >= 0.5 ? costoActual : 0, p6Ref >= 0.5 ? p6Ref / 2 : 0);
                if (ref > 0 && precioCompraUsd < ref / 20) {
                    return NextResponse.json({
                        error: `El costo de «${producto.nombre}» convertido a USD quedó en $${precioCompraUsd.toFixed(5)} (costo actual $${costoActual.toFixed(2)}, tasa ${Number(tasaCambio)}). Parece que la factura está en USD pero se marcó en Bs. Verifica la moneda antes de continuar.`,
                    }, { status: 400 });
                }
            }

            let nuevoCostoPonderado = costoActual;
            if (stockActual + cantidadComprada > 0) {
                const valorInventarioViejo = stockActual * costoActual;
                const valorCompraNueva = cantidadComprada * precioCompraUsd;
                nuevoCostoPonderado = (valorInventarioViejo + valorCompraNueva) / (stockActual + cantidadComprada);
            } else {
                nuevoCostoPonderado = precioCompraUsd;
            }

            let porcentajeAumento = 0;
            if (costoActual > 0) {
                porcentajeAumento = ((nuevoCostoPonderado - costoActual) / costoActual) * 100;
            } else {
                porcentajeAumento = 100;
            }

            const factorAumento = 1 + (porcentajeAumento / 100);

            const p6Actual = Number(producto.precio6) || 0;
            // Los precios se guardan con 3 decimales (así están en la base): antes se recortaban a 2 y un precio de 0.003 se perdía
            const p6Nuevo = p6Actual > 0 ? Number((p6Actual * factorAumento).toFixed(3)) : 0;

            const p7Actual = Number(producto.precio7) || 0;
            const p7Nuevo = p7Actual > 0 ? Number((p7Actual * factorAumento).toFixed(3)) : 0;

            simulacionResultados.push({
                productoId: producto.id,
                nombre: producto.nombre,
                codigo: producto.codigo,
                stockActual,
                cantidadComprada,
                estabaEnFalla,
                costoActual: Number(costoActual.toFixed(5)),
                nuevoCostoPonderado: Number(nuevoCostoPonderado.toFixed(5)), // el costo por unidad se guarda con 5 decimales
                porcentajeAumento: Number(porcentajeAumento.toFixed(2)),
                precio6: { actual: p6Actual, nuevo: p6Nuevo },
                precio7: { actual: p7Actual, nuevo: p7Nuevo }
            });
        }

        // La factura ya registrada se detecta desde la simulación (antes de pedir confirmación), no solo al guardar
        if (simular && proveedorId && (tipoDocumento === 'FACTURA' || tipoDocumento === 'NOTA_ENTREGA')) {
            const d = await buscarCompraDuplicada({ proveedorId: Number(proveedorId), tipo: tipoDocumento, numero: numeroDocumento, control: esFactura ? numeroControlCliente : null });
            if (d.exacta) throw new ErrorCompra(`Ya registraste ${esFactura ? 'la factura' : 'la nota de entrega'} ${d.exacta.numeroDocumento} de este proveedor (${d.exacta.por === 'control' ? 'mismo número de control' : 'mismo número'}, fecha ${String(d.exacta.fechaFactura).slice(0, 10)}).`, 409);
        }

        if (simular) {
            return NextResponse.json({
                modoSimulacion: true,
                mensajePrompt: "Estos son los productos con su porcentaje de aumento ponderado, asi quedarian costo, precio6 y precio7. ¿Está seguro de que desea modificar estos precios?",
                detallesSimulacion: esVend
                    ? simulacionResultados.map(({ costoActual, nuevoCostoPonderado, porcentajeAumento, precio6, precio7, ...resto }) => ({ ...resto, soloRegistro: true }))
                    : simulacionResultados
            });
        }

        // --- FASE 2: EJECUCIÓN DEFINITIVA (Transacción real) ---
        const t = await sequelize.transaction();

        try {
            // Categoría con la que se contabiliza el gasto (debe ser una categoría de gastos)
            let categoriaGasto = null;
            if (esGasto) {
                categoriaGasto = await CategoriaFinanciera.findByPk(Number(categoriaGastoCliente) || 0, { transaction: t });
                if (!categoriaGasto || categoriaGasto.tipo !== 'GASTO') throw new ErrorCompra('Elige la categoría del gasto', 400);
            }

            let idProveedorFinal = proveedorId;
            if (!idProveedorFinal && nuevoProveedor) {
                // Mismas reglas que /api/proveedores: la retención de IVA hay que elegirla (no se asume 75 %) y el RIF no se repite
                const { datos, error: invalido } = datosProveedor(nuevoProveedor, { creando: true });
                if (invalido) throw new ErrorCompra(invalido, 400);
                const otro = await rifRepetido(datos.identificacion, null, t);
                if (otro) throw new ErrorCompra(`Ya existe un proveedor con ese RIF: ${otro.nombre} (${otro.identificacion})`, 409);
                const provCreado = await Proveedor.create(datos, { transaction: t });
                idProveedorFinal = provCreado.id;
            }

            // El mismo documento del mismo proveedor no se registra dos veces (duplicaría el inventario y la retención)
            const { exacta: repetida } = await buscarCompraDuplicada({ proveedorId: idProveedorFinal, tipo: tipoDocumento, numero: numeroDocumento, control: esFactura ? numeroControlCliente : null, transaction: t });
            if (repetida) throw new ErrorCompra(`Ya registraste ${esFactura ? 'la factura' : 'la nota de entrega'} ${repetida.numeroDocumento} de este proveedor (${repetida.por === 'control' ? 'mismo número de control' : 'mismo número'}, fecha ${String(repetida.fechaFactura).slice(0, 10)}).`, 409);

            // Vence N días después de la fecha de la factura. Se cuenta sobre la fecha (AAAA-MM-DD), sin horas: antes, según el huso
            // horario del servidor, podía quedar un día antes.
            let fechaVencimiento = null;
            if (condicionPago === 'Credito') {
                const base = /^\d{4}-\d{2}-\d{2}/.test(String(fechaFactura || '')) ? String(fechaFactura).slice(0, 10) : fechaCaracas();
                const d = new Date(`${base}T12:00:00Z`);
                d.setUTCDate(d.getUTCDate() + Number(diasCredito));
                fechaVencimiento = d.toISOString().slice(0, 10);
            }

            const nuevaFacturaCompra = await FacturaCompra.create({
                proveedorId: idProveedorFinal,
                tipoDocumento,
                numeroDocumento,
                fechaFactura: fechaFactura || new Date(),
                condicionPago,
                diasCredito: Number(diasCredito) || 0,
                fechaVencimiento,
                statusPago: condicionPago === 'Contado' ? 'Pagado' : 'Pendiente',
                moneda,
                tasaCambio: Number(tasaCambio) || 1,
                subtotal: subtotalNum,
                montoIva: Number(montoIva) || 0,
                montoRetencion: Number(montoRetencion) || 0,
                totalFinal: Number(totalFinal) || 0,
                registradoPorId: registradoPorId || null,
                numeroControl: String(numeroControl || '').trim().slice(0, 30) || null,
                fechaRecepcion: fechaRecepcion || fechaFactura || fechaCaracas(),
                montoExento: Number(montoExento) || 0,
                alicuotaIva: 16,
                esGasto, descripcionGasto: esGasto ? descripcionGasto : null, categoriaGastoId: esGasto ? categoriaGasto.id : null
            }, { transaction: t });

            // Comprobante de retención de IVA (la empresa le retiene al proveedor). Quedan guardados en bolívares para el libro de compras.
            let comprobanteRetencion = null;
            if (montoRetencion > 0) {
                const prov = await Proveedor.findByPk(idProveedorFinal, { attributes: ['identificacion', 'nombre'], transaction: t });
                if (!String(prov?.identificacion || '').trim() || esSinRif(prov?.identificacion)) throw new ErrorCompra('El proveedor no tiene RIF: complétalo para poder emitir el comprobante de retención de IVA', 400);
                // Con la tasa completa de la factura (antes se cortaba a 2 decimales); el comprobante, documento fiscal, queda en Bs a céntimos
                const aBs = (v) => aBolivaresExacto(Number(v) || 0, moneda === 'BS' ? 1 : (Number(tasaCambio) || 1));
                const fechaRet = fechaRecepcion || fechaFactura || fechaCaracas();
                comprobanteRetencion = String(comprobanteManual ?? '').trim() ? await usarComprobanteManual(comprobanteManual, fechaRet, idProveedorFinal, t) : await siguienteComprobante(fechaRet, t);
                await RetencionIva.create({
                    tipo: 'COMPRA', fecha: fechaRet, periodo: periodoDe(fechaRet), comprobante: comprobanteRetencion,
                    facturaAfectada: numeroDocumento, numeroControlFactura: String(numeroControl || '').trim().slice(0, 30) || null,
                    contraparteRif: prov?.identificacion || null, contraparteNombre: prov?.nombre || null,
                    baseImponible: aBs(subtotalNum - Number(montoExento || 0)), alicuota: 16, montoIva: calcRetencion.ivaBs,
                    porcentajeRetencion: Number(porcentajeRetencion) || 75, ivaRetenido: calcRetencion.retenidoBs,
                    tasaCambio: Number(tasaCambio) || 1, facturaCompraId: nuevaFacturaCompra.id, registradoPorId: registradoPorId || null,
                }, { transaction: t });
            } else if (retencionPendiente) {
                // Se retiene al pagarla: queda «Falta retener» (sin número todavía; no entra al libro hasta que se emita el comprobante)
                const prov = await Proveedor.findByPk(idProveedorFinal, { attributes: ['identificacion', 'nombre'], transaction: t });
                await marcarRetencionPendiente(nuevaFacturaCompra, prov, porcentajeRetencion, registradoPorId, t);
            }

            // Recorremos los detalles y cruzamos con los resultados de la simulación mediante el ID
            const simPorId = new Map(simulacionResultados.map((s) => [s.productoId, s]));
            const productosTx = new Map(
                (idsProductos.length ? await Producto.findAll({ where: { id: idsProductos }, transaction: t }) : []).map((p) => [p.id, p])
            );
            const entradas = [];
            const logsAuditoria = [];
            const usuarioAccionId = registradoPorId || acceso.sesion?.id || null;
            for (const item of lineas) {
                const pId = Number(item.productoId || item.id);
                const sim = simPorId.get(pId);
                if (!sim) continue;

                const producto = productosTx.get(pId);
                if (!producto) continue;

                const logAud = aplicarEntradaCompraProducto({
                    producto,
                    cantidad: Number(item.cantidad),
                    usuarioId: usuarioAccionId,
                    nota: `Reactivado por compra ${tipoDocumento} Nro: ${numeroDocumento} (+${Number(item.cantidad)})`,
                });
                if (logAud) logsAuditoria.push(logAud);
                producto.costoUsd = sim.nuevoCostoPonderado;

                // Si el usuario aceptó el cambio para este ítem específico
                // Cada precio se acepta por separado (a veces solo se quiere cambiar el precio 7)
                const general = item.aceptarCambioPrecio !== false;
                if ((item.aceptarPrecio6 ?? general) !== false && sim.precio6.nuevo > 0) producto.precio6 = sim.precio6.nuevo;
                if ((item.aceptarPrecio7 ?? general) !== false && sim.precio7.nuevo > 0) producto.precio7 = sim.precio7.nuevo;

                await producto.save({ transaction: t });

                entradas.push({
                    facturaCompraId: nuevaFacturaCompra.id,
                    productoId: producto.id,
                    proveedorId: idProveedorFinal,
                    cantidad: item.cantidad,
                    // Lo que costó cada unidad en ESTA factura, tal cual se escribió (antes guardaba el costo promedio y no el de la compra)
                    costoUnitario: exacto(precioUsdDe(item)),
                    justificacion: `Compra ${tipoDocumento} Nro: ${numeroDocumento}`,
                    estado: 'Recibida',
                    registradoPorId: registradoPorId || null
                });
            }
            if (entradas.length) await EntradaInventario.bulkCreate(entradas, { transaction: t });
            if (logsAuditoria.length) await registrarAuditoriaLog(logsAuditoria, t);

            const montoGastoNeto = exacto(Number(totalFinal) - (Number(montoRetencion) || 0));

            if (condicionPago === 'Contado') {
                let catCompras = categoriaGasto || await CategoriaFinanciera.findOne({ where: { nombre: 'Compras de Mercancía' }, transaction: t });
                if (!catCompras) catCompras = await CategoriaFinanciera.create({ nombre: 'Compras de Mercancía', tipo: 'GASTO' }, { transaction: t });

                const mUsdGasto = moneda === 'USD' ? montoGastoNeto : montoGastoNeto / Number(tasaCambio);
                const mBsGasto = moneda === 'BS' ? montoGastoNeto : montoGastoNeto * Number(tasaCambio);

                await MovimientoFinanciero.create({
                    tipo: 'GASTO',
                    fecha: fechaCaracas(),
                    metodoPago: metodoPago || 'Efectivo',
                    referencia: referencia || numeroDocumento,
                    montoUsd: Number(mUsdGasto.toFixed(2)),
                    tasaBcvAplicada: Number(tasaCambio),
                    montoVes: Number(mBsGasto.toFixed(2)),
                    descripcion: esGasto ? `Pago de gasto (${descripcionGasto}) ${tipoDocumento} Nro: ${numeroDocumento}` : `Pago ${tipoDocumento} Nro: ${numeroDocumento}`,
                    categoriaId: catCompras.id,
                    facturaCompraId: nuevaFacturaCompra.id
                }, { transaction: t });
            } else {
                await CuentaPorPagar.create({
                    proveedorId: idProveedorFinal,
                    facturaCompraId: nuevaFacturaCompra.id,
                    montoTotal: montoGastoNeto,
                    saldoPendiente: montoGastoNeto,
                    moneda,
                    tasaCambio: Number(tasaCambio) || 1,
                    fechaVencimiento,
                    estado: 'Pendiente'
                }, { transaction: t });
            }

            await t.commit();
            invalidarCacheCatalogoPublico();
            await emitirRealtime('compras:cambio', { motivo: 'compra_creada' });
            await emitirRealtime('inventario:cambio', { motivo: 'compra_creada' });

            // Aprendizaje: los renglones que vinieron de la factura leída con IA y que la persona enlazó a un producto quedan
            // recordados para este proveedor (la próxima factura los propone solos). Va fuera de la transacción: si la tabla
            // aún no existe o algo falla, la compra ya quedó registrada igual.
            const aprendidos = lineas.filter((item) => item.claveProveedor && Number(item.productoId || item.id) > 0);
            for (const item of aprendidos) {
                try {
                    await sequelize.query(
                        `INSERT INTO "ProductosProveedor" ("proveedorId", clave, descripcion, "productoId", "unidadCompra", usos, "createdAt", "updatedAt")
                         VALUES (:proveedorId, :clave, :descripcion, :productoId, :unidadCompra, 1, NOW(), NOW())
                         ON CONFLICT ("proveedorId", clave) DO UPDATE SET "productoId" = EXCLUDED."productoId", "unidadCompra" = EXCLUDED."unidadCompra",
                            descripcion = EXCLUDED.descripcion, usos = "ProductosProveedor".usos + 1, "updatedAt" = NOW()`,
                        { replacements: {
                            proveedorId: idProveedorFinal, clave: String(item.claveProveedor).slice(0, 220), descripcion: String(item.descripcionProveedor || '').slice(0, 300) || null,
                            productoId: Number(item.productoId || item.id), unidadCompra: ['unidad', 'caja', 'bulto'].includes(item.unidadCompra) ? item.unidadCompra : 'unidad',
                        } },
                    );
                } catch (e) {
                    if (e?.parent?.code !== '42P01') console.error('No se pudo recordar el renglón del proveedor:', e.message);
                    break;
                }
            }

            // Si la compra la registró alguien que no es administrador, las cabezas se enteran
            if (rolDe(acceso.sesion) !== 'admin') {
                try {
                    await notificarCabezas({
                        title: 'Compra registrada 🧾',
                        body: `${[acceso.sesion.nombre, acceso.sesion.apellido].filter(Boolean).join(' ') || 'Un empleado'} registró la compra ${numeroDocumento} por ${moneda === 'BS' ? 'Bs ' : '$'}${formatoExacto(totalFinal)}${condicionPago === 'Credito' ? ' a crédito' : ''}.`,
                        url: '/superuser/compras', tipo: 'Info',
                    });
                } catch (e) {
                    console.error('No se pudo avisar de la compra:', e.message);
                }
            }
            return NextResponse.json({ success: true, message: esGasto ? 'Gasto registrado con éxito.' : 'Compra registrada con éxito.', comprobanteRetencion });

        } catch (innerError) {
            if (!t.finished) await t.rollback();
            throw innerError;
        }

    } catch (error) {
        if (error instanceof ErrorCompra) return NextResponse.json({ error: error.message }, { status: error.status });
        // Falta indicar con qué número empieza la numeración de comprobantes de retención (código RETENCION_PENDIENTE)
        if (error instanceof ErrorNumeracion) return NextResponse.json({ error: error.message, codigo: error.codigo }, { status: error.status });
        console.error('Error procesando compra:', error);
        return NextResponse.json({ error: 'Error interno', detalle: error.message }, { status: 500 });
    }
}