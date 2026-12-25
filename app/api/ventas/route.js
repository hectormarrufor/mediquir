import { NextResponse } from 'next/server';
import { Op } from 'sequelize';
import sequelize from '@/sequelize'; // 🔥 IMPORTACIÓN CORRECTA DE LA INSTANCIA DE DB
import db from '@/models';
const { Venta, VentaDetalle, Producto, Marca, Correlativo, CategoriaFinanciera, MovimientoFinanciero, Cliente, User, Empleado, SalidaInventario, CuentaPorCobrar } = db;
import { requerirStaff } from '../inventario/_lib';
import { tasaVigente, tasaDelDia } from '../_lib/tasaBcv';
import { primerLibre, desdeLibreFacturas } from '../_lib/correlativoLibre';
import { asegurarComisionFactura } from '../_lib/comisionesPago';
import { controlAlNacer, ErrorNumeracion } from '../_lib/numeracion';
import { calcularFactura, aBolivares, aDolares, REGLAS, precioPorTarifa, TARIFAS_VENDEDOR } from '@/app/constants/facturacion';
import { rolDe } from '@/app/constants/roles';
import { CONFIG_FISCAL } from '@/app/constants/empresa';
import { fechaCaracas } from '@/app/constants/hora';
import { presentacionDe } from '@/app/constants/presentaciones';
import { normalizarAgenciaEnvio } from '@/app/constants/agencias';
import { emitirRealtime } from '../_lib/realtime';
import { estaEnFalla } from '@/app/constants/estadoInventario';
import { aplicarDescuentoVentaProducto, registrarAuditoriaLog } from '@/app/api/inventario/_estadoStock';
import { invalidarCacheCatalogoPublico } from '@/app/api/productos/_cachePublico';

// Presentación que se pidió ("2 cajas") validada contra la ficha del producto y contra la cantidad en unidades;
// si algo no cuadra el renglón queda sin presentación (se entrega según el desglose por defecto)
function presentacionValida(item, producto, unidades) {
    const vacio = { presentacionPedida: null, cantidadPresentacion: null, unidadesPorPresentacion: null };
    if (!producto || !['UNIDAD', 'CAJA', 'BULTO'].includes(item.presentacionPedida)) return vacio;
    const pres = presentacionDe(producto, item.presentacionPedida);
    const n = Number(item.cantidadPresentacion);
    if (!pres || !Number.isInteger(n) || n < 1 || n * pres.unidades !== Number(unidades)) return vacio;
    return { presentacionPedida: pres.clave, cantidadPresentacion: n, unidadesPorPresentacion: pres.unidades };
}

class ErrorNegocio extends Error {
    constructor(mensaje, status = 400) { super(mensaje); this.status = status; }
}
import { notificarTodos, notificarCabezas } from '@/app/handlers/notificar';
import { nombreDeUsuario } from '@/app/api/_lib/aprobacion';

export async function GET(request) {
    const acceso = await requerirStaff();
    if (acceso.error) return acceso.error;
    try {
        const { searchParams } = new URL(request.url);
        const fechaInicio = searchParams.get('fechaInicio');
        const fechaFin = searchParams.get('fechaFin');

        let whereClause = {};

        if (fechaInicio && fechaFin) {
            whereClause.createdAt = {
                [Op.between]: [`${fechaInicio} 00:00:00`, `${fechaFin} 23:59:59`]
            };
        } else if (fechaInicio) {
            whereClause.createdAt = {
                [Op.between]: [`${fechaInicio} 00:00:00`, `${fechaInicio} 23:59:59`]
            };
        }

        // Un vendedor solo ve las ventas/pedidos donde figura como vendedor, empacador o etiquetador, y sin datos financieros
        const esVend = rolDe(acceso.sesion) === 'vendedor';
        if (esVend) {
            const yo = Number(acceso.sesion.id);
            whereClause[Op.or] = [{ vendedorId: yo }, { empacadorId: yo }, { etiquetadorId: yo }];
        }

        const ventas = await Venta.findAll({
            where: whereClause,
            include: [
                {
                    model: VentaDetalle,
                    as: 'detalles',
                    include: [{
                        model: Producto,
                        as: 'producto',
                        attributes: ['nombre', 'codigo', 'imagen'],
                        include: [{ model: Marca, as: 'marca', attributes: ['nombre', 'imagen'] }]
                    }]
                },
                {
                    model: Cliente,
                    as: 'cliente',
                    attributes: ['nombre', 'identificacion']
                },
                {
                    model: User,
                    as: 'vendedor',
                    attributes: ['id', 'user'],
                    include: [{
                        model: Empleado,
                        as: 'empleado',
                        attributes: ['nombre', 'apellido']
                    }]
                },
                ...(esVend ? [] : [{
                    model: MovimientoFinanciero,
                    as: 'movimientos'
                }])
            ],
            order: [['createdAt', 'DESC']]
        });

        return NextResponse.json(ventas);
    } catch (error) {
        console.error('Error obteniendo ventas:', error);
        return NextResponse.json({ error: 'Error al obtener el registro de ventas' }, { status: 500 });
    }
}

export async function POST(request) {
    // Solo el personal registra ventas por esta vía (el POS)
    const acceso = await requerirStaff();
    if (acceso.error) return acceso.error;

    const t = await sequelize.transaction();

    try {
        const body = await request.json();
        const {
            tipoVenta, tipoDocumento, clienteId, moneda, condicionPago, quienRetira, costoFlete,
            detalles, metodoPago, referencia, numeroDocumentoManual, vendedorId, numeroControl, fechaEmision: fechaEmisionBody,
            diasCredito: diasCreditoBody, actualizarDiasCliente, facturaTalonario,
        } = body;

        if (!Array.isArray(detalles) || detalles.length === 0) {
            await t.rollback();
            return NextResponse.json({ error: 'El carrito está vacío' }, { status: 400 });
        }
        if (!['MAYOR', 'DETAL'].includes(tipoVenta)) throw new ErrorNegocio('Tipo de venta inválido');
        if (!['FACTURA', 'NOTA_ENTREGA', 'VENTA_RAPIDA'].includes(tipoDocumento)) throw new ErrorNegocio('Tipo de documento inválido');
        if (!['Contado', 'Credito'].includes(condicionPago)) throw new ErrorNegocio('Condición de pago inválida');
        if (tipoDocumento === 'FACTURA' && detalles.length > CONFIG_FISCAL.maxRenglonesFactura) {
            throw new ErrorNegocio(`Una factura admite hasta ${CONFIG_FISCAL.maxRenglonesFactura} renglones (la forma libre no da para más). Divide la venta en dos facturas.`);
        }

        // Un vendedor puede escribir el precio de cada renglón, pero no vende productos genéricos de precio libre
        const esVend = rolDe(acceso.sesion) === 'vendedor';
        // Los vendedores ya asientan sus ventas automáticamente (sin esperar aprobación de administración); se avisa a las cabezas al asentar.
        const diferir = false;
        if (esVend) {
            if (!TARIFAS_VENDEDOR.includes(body.tipoPrecio)) throw new ErrorNegocio('Tarifa de precio no permitida', 403);
            if (tipoDocumento === 'FACTURA' && ['precio7', 'precio6'].includes(body.tipoPrecio)) throw new ErrorNegocio('Un vendedor no puede facturar en dólares: usa un precio en bolívares (P4 o P5)', 403);
        }
        // Factura de talonario: la hecha a mano. Solo administración la carga, con SU número y SU control (sin tocar los correlativos del sistema ni el control de la forma libre)
        const esTalonario = facturaTalonario === true && tipoDocumento === 'FACTURA';
        const controlTalonario = String(numeroControl ?? '').trim().slice(0, 30);
        // La factura necesita al cliente y se emite en bolívares con la tarifa P4 o P5 (en la computadora y en el servidor: el POS ya no deja otra cosa)
        if (tipoDocumento === 'FACTURA') {
            if (!clienteId) throw new ErrorNegocio('La factura necesita el cliente: elígelo o créalo antes de asentar', 409);
            if (!esTalonario) {
                if (moneda !== 'BS') throw new ErrorNegocio('Las facturas se emiten en bolívares: usa la tarifa P4 o P5', 409);
                if (!['precio4', 'precio5'].includes(body.tipoPrecio)) throw new ErrorNegocio('Elige la tarifa P4 o P5 para facturar', 409);
            }
        }
        if (esTalonario) {
            if (esVend) throw new ErrorNegocio('Solo administración carga facturas de talonario', 403);
            if (!fechaEmisionBody) throw new ErrorNegocio('La factura de talonario requiere su fecha de emisión');
            if (!(parseInt(String(numeroDocumentoManual || '').replace(/\D/g, ''), 10) > 0)) throw new ErrorNegocio('Escribe el número de la factura del talonario');
            if (!/^[0-9]{2,3}-[0-9]{4,10}$/.test(controlTalonario)) throw new ErrorNegocio('El número de control del talonario debe llevar el prefijo, un guion y los dígitos (por ejemplo 00-1234567)');
        }
        if (!['USD', 'BS'].includes(moneda)) throw new ErrorNegocio('Moneda inválida');
        if (condicionPago === 'Credito' && !clienteId) throw new ErrorNegocio('Una venta a crédito requiere un cliente');
        // El detal a crédito (y toda venta sin factura al detal) solo lo saca administración: un vendedor vende de contado
        if (condicionPago === 'Credito' && esVend && (tipoVenta === 'DETAL' || tipoDocumento === 'VENTA_RAPIDA')) {
            throw new ErrorNegocio('Un vendedor solo puede vender al detal de contado: el crédito al detal lo da administración', 403);
        }

        // Fecha de emisión: hoy, o la que indique un administrador (YYYY-MM-DD, nunca futura) para copiar un documento que el sistema anterior emitió otro día.
        // Con esa fecha la venta toma la tasa BCV de ESE día (la tasa la pone el servidor, no el navegador).
        let fechaDoc = null;
        if (fechaEmisionBody) {
            if (esVend) throw new ErrorNegocio('Solo administración puede cambiar la fecha de emisión', 403);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fechaEmisionBody)) || String(fechaEmisionBody) > fechaCaracas()) throw new ErrorNegocio('La fecha de emisión no es válida (no puede ser futura)');
            if (String(fechaEmisionBody) < fechaCaracas()) fechaDoc = String(fechaEmisionBody);
        }
        const tasaCambio = fechaDoc
            ? ((await tasaDelDia(fechaDoc, { transaction: t })) || (() => { throw new ErrorNegocio(`No hay tasa BCV registrada para el ${fechaDoc.split('-').reverse().join('/')}`); })())
            : await tasaVigente({ transaction: t });
        const tasaEnviada = Number(body.tasaCambio);
        if (moneda === 'BS' && tasaEnviada > 0 && Math.abs(tasaEnviada - tasaCambio) > 0.01) {
            const etiquetaFecha = fechaDoc ? `del ${fechaDoc.split('-').reverse().join('/')}` : 'del día';
            throw new ErrorNegocio(`La tasa BCV en pantalla (${tasaEnviada.toFixed(2)}) no coincide con la tasa ${etiquetaFecha} (${tasaCambio.toFixed(2)}). Espera a que se actualice la tasa y verifica los precios antes de asentar.`, 409);
        }
        const momentoDoc = fechaDoc ? new Date(`${fechaDoc}T12:00:00-04:00`) : null;

        // --- 1. CÁLCULO EXACTO DE RENGLONES Y TOTALES (mismas reglas que el POS) ---
        const productos = new Map();
        for (const item of detalles) {
            if (item.isFicticio) continue;
            const producto = await Producto.findByPk(item.productoId, { transaction: t, lock: t.LOCK.UPDATE });
            if (!producto) throw new ErrorNegocio(`Producto no encontrado (id ${item.productoId})`);
            productos.set(Number(item.productoId), producto);
        }

        const renglonesEntrada = detalles.map((rawItem) => {
            let item = rawItem;
            if (!(Number(item.precioUnitario) > 0)) throw new ErrorNegocio('Todos los renglones deben tener un precio mayor a 0');
            const producto = item.isFicticio ? null : productos.get(Number(item.productoId));
            if (esVend) {
                // El vendedor puede escribir el precio de cada renglón (jolexi lo revisa antes de aprobar); solo se valida que la moneda sea la de la tarifa
                const tarifa = precioPorTarifa(producto, body.tipoPrecio, tasaCambio, { sinCosto: true });
                if (tarifa.moneda !== moneda) throw new ErrorNegocio('La moneda no corresponde a la tarifa elegida');
            }
            const alicuota = producto ? Number(producto.porcentajeIva) || 0 : REGLAS.alicuotaGeneral;
            // El POS decide si la venta lleva IVA; la alícuota de cada producto la fija su ficha
            // En una FACTURA de un vendedor el IVA no es opcional
            // (el ítem ficticio no tiene ficha de producto: ahí sí vale lo que se marcó)
            const aplicaIva = (esVend && tipoDocumento === 'FACTURA' && !item.isFicticio ? true : Boolean(item.aplicaIva)) && alicuota > 0;
            return { precioUnitario: item.precioUnitario, cantidad: item.cantidad, aplicaIva, porcentajeIva: alicuota };
        });
        let factura;
        try {
            factura = calcularFactura({ renglones: renglonesEntrada, costoFlete });
        } catch (e) {
            throw new ErrorNegocio(e.message);
        }

        // --- 2. CORRELATIVO ---
        let numeroDocumento = '';
        let avisoNumero = null; // se le dice a quien factura cuando el número no es el que tenía en pantalla
        if (esTalonario) {
            // Serie propia FM-: se escribe a mano; no mueve ningún correlativo y no se renumera en silencio
            numeroDocumento = `FM-${String(parseInt(String(numeroDocumentoManual).replace(/\D/g, ''), 10)).padStart(5, '0')}`;
            if (await Venta.findOne({ where: { numeroDocumento }, attributes: ['id'], transaction: t })) throw new ErrorNegocio(`Ya existe la factura de talonario ${numeroDocumento}`, 409);
            if (await Venta.findOne({ where: { numeroControl: controlTalonario, facturaTalonario: true }, attributes: ['id'], transaction: t })) throw new ErrorNegocio(`El control ${controlTalonario} ya está en otra factura de talonario`, 409);
        }
        if (!esTalonario) {
        const prefijo = tipoDocumento === 'FACTURA' ? 'F' : (tipoDocumento === 'NOTA_ENTREGA' ? 'NE' : 'V');
        let corr = await Correlativo.findOne({ where: { prefijo }, transaction: t, lock: t.LOCK.UPDATE });
        if (!corr) corr = await Correlativo.create({ prefijo, siguienteNumero: 1, cerosRelleno: 5 }, { transaction: t });

        // El número nunca baja del mayor ya emitido con ese prefijo (aunque falte la fila del correlativo), y si el número
        // pedido a mano ya existe se usa el siguiente libre: antes una venta con número repetido fallaba con un error interno.
        const [{ maximo }] = await sequelize.query(
            `SELECT COALESCE(MAX(CAST(NULLIF(regexp_replace("numeroDocumento", '\\D', '', 'g'), '') AS bigint)), 0) AS maximo
             FROM "Ventas" WHERE "numeroDocumento" LIKE :patron`,
            { replacements: { patron: `${prefijo}-%` }, type: sequelize.QueryTypes.SELECT, transaction: t }
        );
        // Facturas: el siguiente es el primero libre desde el correlativo (una factura copiada con número adelantado no lo mueve; al llegar a ella se salta)
        // Si una factura se eliminó, su número queda libre POR ENCIMA de la última factura con control: la siguiente factura lo reutiliza para no dejar un hueco
        // (el correlativo no baja, pero el número libre más bajo sale primero). Lo anterior a la última con control nunca se reutiliza.
        const desdeLibre = prefijo === 'F' ? await desdeLibreFacturas({ siguiente: corr.siguienteNumero, transaction: t }) : corr.siguienteNumero;
        const siguienteLibre = prefijo === 'F' ? await primerLibre({ prefijo, desde: desdeLibre, transaction: t }) : Math.max(corr.siguienteNumero, Number(maximo) + 1);

        // El número escrito a mano siempre queda con el prefijo del documento ("123" -> "F-00123"): sin prefijo no lo
        // encontraban la numeración fiscal ni el correlativo, y una factura podía quedar con el prefijo de otro documento
        // Un vendedor nunca escribe el número: lo asigna el servidor (la pantalla puede traer uno viejo de un borrador o de una factura eliminada).
        // Solo administración puede copiar una factura con su número (facturas del sistema anterior).
        const manualNum = esVend ? '' : numeroDocumentoManual;
        const numeroExtraido = parseInt(String(manualNum || '').replace(/\D/g, ''), 10);
        let numeroBase = (!isNaN(numeroExtraido) && numeroExtraido > 0) ? numeroExtraido : siguienteLibre;
        numeroDocumento = manualNum ? `${prefijo}-${String(numeroBase).padStart(corr.cerosRelleno || 5, '0')}` : '';
        const yaExiste = numeroDocumento ? await Venta.findOne({ where: { numeroDocumento }, attributes: ['id'], transaction: t }) : null;
        // Una FACTURA con número escrito a mano es la copia de una que ya existe en el sistema anterior: si ese número ya está tomado NO se cambia en silencio por otro (saldría con un número que no es el de la factura)
        if (yaExiste && tipoDocumento === 'FACTURA' && manualNum) throw new ErrorNegocio(`Ya existe el documento ${numeroDocumento}: revisa el número de la factura`, 409);
        if (!numeroDocumento || yaExiste) {
            numeroBase = siguienteLibre;
            numeroDocumento = `${prefijo}-${String(numeroBase).padStart(corr.cerosRelleno || 5, '0')}`;
        }
        // Avisos: el número que salió no es el que se veía en pantalla, se reutilizó un hueco, o administración escribió uno por debajo del correlativo
        if (numeroDocumentoManual && String(numeroDocumentoManual).replace(/\D/g, '') !== String(numeroBase)) {
            avisoNumero = `El número que veías (${numeroDocumentoManual}) ya no estaba disponible: el documento salió con ${numeroDocumento}.`;
        } else if (!manualNum && prefijo === 'F' && numeroBase < corr.siguienteNumero) {
            avisoNumero = `Se reutilizó el número libre ${numeroDocumento} (de una factura eliminada) para no dejar un hueco en la numeración.`;
        } else if (manualNum && prefijo === 'F' && numeroBase < corr.siguienteNumero) {
            avisoNumero = `Escribiste un número (${numeroDocumento}) menor que el siguiente del correlativo (F-${String(corr.siguienteNumero).padStart(corr.cerosRelleno || 5, '0')}): se usó tal cual. Verifica que sea el correcto.`;
        }
        if (prefijo === 'F') corr.siguienteNumero = await primerLibre({ prefijo, desde: Math.max(corr.siguienteNumero, numeroBase < corr.siguienteNumero ? corr.siguienteNumero : 0), ocupados: [numeroBase], transaction: t });
        else corr.siguienteNumero = Math.max(corr.siguienteNumero, numeroBase + 1);
        await corr.save({ transaction: t });
        }

        // --- 3. VENTA ---
        // A crédito vence a los días de crédito del cliente (los de su ficha); si no tiene, a los 15 días
        let diasCredito = 15;
        if (condicionPago === 'Credito') {
            const clienteCredito = await Cliente.findByPk(clienteId, { attributes: ['id', 'diasCredito'], transaction: t });
            if (!clienteCredito) throw new ErrorNegocio('El cliente de la venta a crédito no existe');
            if (Number(clienteCredito.diasCredito) > 0) diasCredito = Number(clienteCredito.diasCredito);
            // Solo administración cambia los días: los de esta factura, y si lo pide, también los del cliente para las próximas
            const diasPedidos = Number(diasCreditoBody);
            if (!esVend && Number.isInteger(diasPedidos) && diasPedidos >= 0 && diasPedidos <= 365) {
                diasCredito = diasPedidos;
                if (actualizarDiasCliente === true && diasPedidos !== Number(clienteCredito.diasCredito)) {
                    clienteCredito.diasCredito = diasPedidos;
                    await clienteCredito.save({ transaction: t });
                }
            }
        }
        const fechaVencimiento = condicionPago === 'Credito' ? new Date((momentoDoc ? momentoDoc.getTime() : Date.now()) + diasCredito * 86400000) : null;
        // La factura nace con su número de control (el de la forma si se escribió, o el siguiente del correlativo)
        const controlFactura = esTalonario ? controlTalonario : (tipoDocumento === 'FACTURA' ? await controlAlNacer(numeroControl, t, !esVend && body.huecoControl === true).catch((e) => { throw e instanceof ErrorNumeracion ? new ErrorNegocio(e.message, e.status) : e; }) : null); // el vendedor nunca elige el control: lo asigna el servidor
        const tipoEntregaFinal = tipoDocumento === 'VENTA_RAPIDA'
            ? 'sitio'
            : (['sitio', 'pickup', 'delivery', 'flete'].includes(body.tipoEntrega)
                ? body.tipoEntrega
                : (tipoVenta === 'DETAL' ? 'sitio' : 'pickup'));
        const entregaInmediata = tipoEntregaFinal === 'sitio' || tipoDocumento === 'VENTA_RAPIDA';
        const ahoraEntrega = momentoDoc || new Date();
        const quienRetiraNorm = tipoEntregaFinal === 'delivery' && quienRetira && String(quienRetira).trim()
            ? normalizarAgenciaEnvio(quienRetira).slice(0, 120)
            : quienRetira;
        const nuevaVenta = await Venta.create({
            clienteId: clienteId || null,
            vendedorId: esVend ? Number(acceso.sesion.id) : (vendedorId || null),
            tipoVenta, tipoDocumento, numeroDocumento,
            numeroControl: controlFactura,
            facturaTalonario: esTalonario,
            tipoEntrega: tipoEntregaFinal,
            statusDespacho: entregaInmediata ? 'Completado' : 'Pendiente',
            ...(entregaInmediata ? { empacadoAt: ahoraEntrega, etiquetadoAt: ahoraEntrega, fechaHoraRetiro: ahoraEntrega } : {}),
            moneda, tasaCambio,
            condicionPago, statusPago: condicionPago === 'Contado' ? 'Pagado' : 'Pendiente',
            fechaVencimiento, quienRetira: quienRetiraNorm || (entregaInmediata ? 'Entregado en el momento (Cliente en sitio)' : null),
            costoFlete: factura.flete,
            subtotal: factura.subtotal, montoIva: factura.montoIva, totalFinal: factura.totalFinal,
            ...(momentoDoc ? { createdAt: momentoDoc, fechaEmision: momentoDoc } : {}),
        }, { transaction: t });

        if (clienteId && tipoEntregaFinal === 'delivery' && quienRetiraNorm) {
            await Cliente.update(
                { agenciaEnvioHabitual: quienRetiraNorm },
                { where: { id: Number(clienteId) }, transaction: t }
            ).catch(() => null);
        }

        if (condicionPago === 'Credito' && !diferir) {
            await CuentaPorCobrar.create({
                clienteId,
                ventaId: nuevaVenta.id,
                montoTotal: factura.totalFinal,
                saldoPendiente: factura.totalFinal,
                moneda,
                tasaCambio,
                fechaVencimiento: fechaCaracas(fechaVencimiento),
                estado: 'Pendiente',
            }, { transaction: t });
        }

        // --- 4. DETALLES E INVENTARIO ---
        const logsAuditoria = [];
        for (let i = 0; i < detalles.length; i++) {
            const item = detalles[i];
            const renglon = factura.renglones[i];
            const afectaInventario = !item.isFicticio && (esVend || item.afectaInventario !== false); // un vendedor siempre mueve inventario

            await VentaDetalle.create({
                ventaId: nuevaVenta.id,
                productoId: item.isFicticio ? null : Number(item.productoId),
                isFicticio: item.isFicticio || false,
                nombreFicticio: item.isFicticio ? item.nombreFicticio : null,
                aplicaIva: renglon.aplicaIva,
                afectaInventario: item.isFicticio ? false : (esVend || item.afectaInventario !== false),
                cantidad: renglon.cantidad,
                ...presentacionValida(item, item.isFicticio ? null : productos.get(Number(item.productoId)), renglon.cantidad),
                precioUnitario: renglon.precioUnitario,
                subtotal: renglon.monto,
            }, { transaction: t });

            if (!afectaInventario || diferir) continue;
            const productoDB = productos.get(Number(item.productoId));

            // Bloquea productos marcados en falla (stock confirmado 0) salvo copia histórica de talonario
            if (!esTalonario && estaEnFalla(productoDB)) {
                throw new ErrorNegocio(`"${productoDB.nombre}" está en falla (stock 0) y no se puede facturar ni vender.`, 409);
            }

            // Si la entrega es en el momento (cliente en sitio / venta rápida), descuenta el stock de inmediato;
            // si el cliente o un chofer lo va a buscar después, pasa por empaque y descuenta al armar la caja.
            if (entregaInmediata) {
                const resDesc = aplicarDescuentoVentaProducto({
                    producto: productoDB,
                    cantidad: renglon.cantidad,
                    permitirParcial: esTalonario,
                    nota: `Agotado en venta ${numeroDocumento}`,
                    usuarioId: esVend ? Number(acceso.sesion.id) : (vendedorId || null),
                });
                if (!resDesc.ok) throw new ErrorNegocio(resDesc.error, 409);
                if (resDesc.log) logsAuditoria.push(resDesc.log);
            }
            await productoDB.save({ transaction: t });

            await SalidaInventario.create({
                ventaId: nuevaVenta.id,
                productoId: productoDB.id,
                cantidad: renglon.cantidad,
                costoAlMomento: Number(productoDB.costoUsd) || 0,
                justificacion: `Venta ${numeroDocumento}`,
                estado: entregaInmediata ? 'Entregada' : 'Pendiente',
                solicitadoPorId: esVend ? Number(acceso.sesion.id) : (vendedorId || null),
            }, { transaction: t });
        }
        if (logsAuditoria.length) await registrarAuditoriaLog(logsAuditoria, t);

        // La retención de IVA ya no se calcula sola: se declara por factura al registrar un abono (o desde la venta) cuando el cliente retiene

        // --- 5. FINANZAS CONTADO (se separa el ingreso propio del IVA que se le debe al SENIAT) ---
        if (condicionPago === 'Contado' && !diferir) {
            const aUsd = (v) => (moneda === 'USD' ? v : aDolares(v, tasaCambio));
            const aBs = (v) => (moneda === 'BS' ? v : aBolivares(v, tasaCambio));

            let catVentas = await CategoriaFinanciera.findOne({ where: { nombre: 'Ingresos por Ventas' }, transaction: t });
            if (!catVentas) catVentas = await CategoriaFinanciera.create({ nombre: 'Ingresos por Ventas', tipo: 'INGRESO' }, { transaction: t });

            // El flete también lo cobra la empresa: forma parte del ingreso
            const ingreso = Number((factura.subtotal + factura.flete).toFixed(2));
            await MovimientoFinanciero.create({
                tipo: 'INGRESO', fecha: fechaDoc || fechaCaracas(), metodoPago: metodoPago || 'No especificado', referencia,
                montoUsd: aUsd(ingreso), tasaBcvAplicada: tasaCambio, montoVes: aBs(ingreso),
                descripcion: `Venta ${numeroDocumento} (Subtotal${factura.flete > 0 ? ' + flete' : ''})`, categoriaId: catVentas.id, ventaId: nuevaVenta.id,
            }, { transaction: t });

            if (factura.montoIva > 0) {
                let catIva = await CategoriaFinanciera.findOne({ where: { nombre: 'IVA Recaudado' }, transaction: t });
                if (!catIva) catIva = await CategoriaFinanciera.create({ nombre: 'IVA Recaudado', tipo: 'INGRESO' }, { transaction: t });

                await MovimientoFinanciero.create({
                    tipo: 'INGRESO', fecha: fechaDoc || fechaCaracas(), metodoPago: metodoPago || 'No especificado', referencia,
                    montoUsd: aUsd(factura.montoIva), tasaBcvAplicada: tasaCambio, montoVes: aBs(factura.montoIva),
                    descripcion: `IVA de Venta ${numeroDocumento} (Impuesto SENIAT)`, categoriaId: catIva.id, ventaId: nuevaVenta.id,
                }, { transaction: t });
            }
        }

        // --- 6. COMISIÓN: si el cliente es de un vendedor externo, la factura o nota lleva su línea de comisión desde ya
        await asegurarComisionFactura({ venta: nuevaVenta, transaction: t });

        await t.commit();
        invalidarCacheCatalogoPublico();

        const porAprobar = false;
        const clienteDB = clienteId ? await Cliente.findByPk(clienteId).catch(() => null) : null;
        const nombreCliente = clienteDB ? (clienteDB.nombre || clienteDB.identificacion) : 'Cliente al detal';

        // --- 7. NOTIFICACIÓN DE VENTA (una sola: si es MAYOR ya incluye todo el detalle para evitar duplicado con notificarCabezas) ---
        const tipoTxt = tipoDocumento === 'FACTURA' ? 'la factura' : tipoDocumento === 'NOTA_ENTREGA' ? 'la nota de entrega' : 'la venta rápida';
        const montoTxt = moneda === 'BS'
            ? `Bs ${Number(factura.totalFinal).toFixed(2)} (≈ $${aDolares(factura.totalFinal, tasaCambio).toFixed(2)})`
            : `$${Number(factura.totalFinal).toFixed(2)}`;
        const pagoTxt = condicionPago === 'Credito' ? 'Crédito' : `Contado${metodoPago ? ` · ${metodoPago}` : ''}`;

        if (esVend && tipoVenta !== 'MAYOR') {
            try {
                const nombreVend = (await nombreDeUsuario(acceso.sesion.id).catch(() => null)) || 'Un vendedor';
                await notificarCabezas({
                    title: 'Venta asentada por vendedor 🧾',
                    body: `${nombreVend} asentó ${tipoTxt} ${numeroDocumento} para ${nombreCliente} por ${montoTxt} (${pagoTxt}).`,
                    url: `/superuser/ventas/${nuevaVenta.id}`,
                    tipo: 'Info',
                });
            } catch (notifError) {
                console.error('Error notificando a cabezas sobre venta de vendedor:', notifError);
            }
        }

        if (tipoVenta === 'MAYOR') {
            try {
                let nombreVendedor = 'Administración';
                const idVendedorNotif = esVend ? Number(acceso.sesion.id) : vendedorId;
                if (idVendedorNotif) {
                    const usuarioVendedor = await User.findByPk(idVendedorNotif, { include: [{ model: Empleado, as: 'empleado' }] });
                    if (usuarioVendedor?.empleado) {
                        nombreVendedor = `${usuarioVendedor.empleado.nombre} ${usuarioVendedor.empleado.apellido}`;
                    } else if (usuarioVendedor) {
                        nombreVendedor = usuarioVendedor.user;
                    }
                }

                await notificarTodos({
                    title: 'Nuevo Pedido Mayorista 📦',
                    body: esVend
                        ? `${nombreVendedor} asentó ${tipoTxt} ${numeroDocumento} para ${nombreCliente} por ${montoTxt} (${pagoTxt}).`
                        : `Se ha creado ${tipoTxt} ${numeroDocumento} de ${nombreCliente} por ${nombreVendedor} (${montoTxt}, ${pagoTxt}).`,
                    url: `/superuser/ventas/${nuevaVenta.id}`,
                    tipo: 'Info'
                });
            } catch (notifError) {
                console.error('Error enviando notificación Push:', notifError);
            }
        }

        await emitirRealtime('ventas:cambio', {
            motivo: 'creada',
            ventaId: nuevaVenta.id,
            afectaCxc: condicionPago === 'Credito',
        });

        return NextResponse.json({ success: true, message: 'Venta registrada', numeroDocumento, ventaId: nuevaVenta.id, porAprobar, avisoNumero }, { status: 201 });

    } catch (error) {
        if (!t.finished) await t.rollback();
        if (error instanceof ErrorNegocio) return NextResponse.json({ error: error.message }, { status: error.status });
        console.error('Error procesando venta:', error);
        return NextResponse.json({ error: 'Error interno al procesar la venta' }, { status: 500 });
    }
}