// Notas de crédito y de débito (ver models/facturacion/NotaFiscal.js).
// Imports relativos con extensión (sin alias "@/") para poder probarlo con un script de Node.
//
// EFECTO DE CADA NOTA (todo dentro de la transacción del llamador; ninguna mueve dinero real salvo el reintegro):
//  · NC de venta : baja lo que el cliente debe (se registra como un abono "Nota de crédito", igual que la retención). Si la
//                  factura ya estaba pagada, el monto queda como "saldo a favor" del cliente hasta que se le reintegre.
//                  Opcionalmente devuelve la mercancía al inventario.
//  · ND de venta : sube lo que el cliente debe (suma a la cuenta por cobrar de la factura; si la factura era de contado
//                  y ya estaba cobrada, la nota crea su propia cuenta por cobrar).
//  · NC / ND de compra (las emite el proveedor): bajan / suben la cuenta por pagar de la factura de compra.
//  · En los libros y en el IVA: la NC resta, la ND suma. Los montos se guardan en la moneda y con la tasa de la factura afectada.
import db from '../../../models/index.js';
import { calcularFactura, aBolivares, aDolares, REGLAS } from '../../constants/facturacion.js';
import { hoyCaracas, recalcularCobro } from './retencionesVenta.js';
import { fechaCaracas } from '../../constants/hora.js';
import { controlAlNacer } from './numeracion.js';
import { sincronizarLogisticaTrasNota, reconciliarLogisticaTrasAnularNota } from './empaqueNotas.js';
import { ajustarComisionPorNotaCredito } from './comisionesPago.js';
import { aplicarDevolucionVentaProducto, aplicarDescuentoVentaProducto, registrarAuditoriaLog } from '../inventario/_estadoStock.js';
import { invalidarCacheCatalogoPublico } from '../productos/_cachePublico.js';

const {
    sequelize, NotaFiscal, NotaFiscalDetalle, Venta, VentaDetalle, Producto, Abono, CuentaPorCobrar, CuentaPorPagar, Correlativo,
    MovimientoFinanciero, CategoriaFinanciera, Cliente, FacturaCompra,
} = db;

export class ErrorNota extends Error {
    constructor(mensaje, status = 400, codigo = null) { super(mensaje); this.status = status; this.codigo = codigo; }
}

export const PREFIJO = { CREDITO: 'NC', DEBITO: 'ND' };
export const ETIQUETA = { CREDITO: 'Nota de crédito', DEBITO: 'Nota de débito' };
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

// Dato de una factura tal como se guarda en la nota (facturasAfectadas)
const datosFactura = (v) => ({ ventaId: v.id, numeroDocumento: v.numeroDocumento, fecha: fechaCaracas(v.fechaEmision || v.createdAt) });

const aUsdDoc = (monto, moneda, tasa) => (moneda === 'BS' ? aDolares(Number(monto), Number(tasa) || 1) : r2(monto));
const aBsDoc = (monto, moneda, tasa) => (moneda === 'BS' ? r2(monto) : aBolivares(Number(monto), Number(tasa) || 1));

// ------------------------------------------------------------------ correlativo
// NC-00001 / ND-00001. Nunca por debajo del mayor número ya emitido (aunque falte la fila del correlativo).
export async function siguienteNumeroNota(tipo, transaction, manual = null) {
    const prefijo = PREFIJO[tipo];
    if (!prefijo) throw new ErrorNota('Tipo de nota no válido');
    // `manual`: el número que ya tiene esa nota en el sistema anterior (mientras convivan los dos, la nota se copia con SU número).
    // Si ya existe se rechaza; el correlativo avanza para que la siguiente sea la que sigue.
    if (manual !== null && manual !== undefined && String(manual).trim() !== '') {
        const n = parseInt(String(manual).replace(/[^0-9]/g, ''), 10);
        if (!Number.isInteger(n) || n < 1) throw new ErrorNota('El número de la nota no es válido');
        const corrM = await Correlativo.findOne({ where: { prefijo }, transaction, lock: transaction.LOCK.UPDATE });
        const numeroM = `${prefijo}-${String(n).padStart(corrM?.cerosRelleno || 5, '0')}`;
        if (await NotaFiscal.findOne({ where: { origen: 'VENTA', numeroDocumento: numeroM }, attributes: ['id'], transaction })) throw new ErrorNota(`Ya existe la nota ${numeroM}`, 409);
        if (corrM) { corrM.siguienteNumero = Math.max(Number(corrM.siguienteNumero) || 1, n + 1); corrM.configurado = true; await corrM.save({ transaction }); }
        return numeroM;
    }
    const corr = await Correlativo.findOne({ where: { prefijo }, transaction, lock: transaction.LOCK.UPDATE });
    if (!corr || !corr.configurado) {
        throw new ErrorNota(`Antes de emitir la primera ${ETIQUETA[tipo].toLowerCase()} debes indicar con qué número empieza tu numeración`, 409, 'NUMERACION_PENDIENTE');
    }
    const [{ maximo }] = await sequelize.query(
        `SELECT COALESCE(MAX(CAST(NULLIF(regexp_replace("numeroDocumento", '\\D', '', 'g'), '') AS bigint)), 0) AS maximo
         FROM "NotasFiscales" WHERE origen = 'VENTA' AND "numeroDocumento" LIKE :patron`,
        { replacements: { patron: `${prefijo}-%` }, type: sequelize.QueryTypes.SELECT, transaction },
    );
    const numero = Math.max(corr.siguienteNumero, Number(maximo) + 1);
    corr.siguienteNumero = numero + 1;
    await corr.save({ transaction });
    return `${prefijo}-${String(numero).padStart(corr.cerosRelleno || 5, '0')}`;
}

// ------------------------------------------------------------------ consulta para la pantalla
// Notas de una factura de venta y lo que queda por acreditar de cada renglón
export async function notasDeVenta(venta, transaction) {
    const [notas, detalles] = await Promise.all([
        NotaFiscal.findAll({ where: { ventaId: venta.id }, include: [{ model: NotaFiscalDetalle, as: 'detalles' }], order: [['createdAt', 'DESC']], transaction }),
        VentaDetalle.findAll({ where: { ventaId: venta.id }, include: [{ model: Producto, as: 'producto', attributes: ['nombre', 'codigo', 'porcentajeIva'] }], transaction }),
    ]);
    const emitidas = notas.filter((n) => n.estado === 'EMITIDA');
    const acreditado = new Map();
    for (const n of emitidas.filter((x) => x.tipo === 'CREDITO')) {
        for (const d of n.detalles) if (d.ventaDetalleId) acreditado.set(d.ventaDetalleId, (acreditado.get(d.ventaDetalleId) || 0) + Number(d.cantidad));
    }
    const totalAcreditado = r2(emitidas.filter((n) => n.tipo === 'CREDITO').reduce((a, n) => a + Number(n.totalFinal), 0));
    // Lo que cada nota ya compensó en otras facturas del cliente (la pantalla lo resta de lo que queda por reintegrar)
    const notasJson = await Promise.all(notas.map(async (n) => ({ ...n.toJSON(), compensadoUsd: n.tipo === 'CREDITO' && n.origen === 'VENTA' ? await compensadoDeNota(n, transaction) : 0 })));
    return {
        notas: notasJson,
        acreditable: r2(Math.max(0, Number(venta.totalFinal) - totalAcreditado)),
        renglones: detalles.map((d) => ({
            id: d.id, productoId: d.productoId, nombre: d.isFicticio ? d.nombreFicticio : (d.producto?.nombre || 'Producto'), codigo: d.producto?.codigo || null,
            cantidad: Number(d.cantidad), precioUnitario: Number(d.precioUnitario), aplicaIva: Boolean(d.aplicaIva),
            restante: Math.max(0, Number(d.cantidad) - (acreditado.get(d.id) || 0)),
        })),
    };
}

// Otras facturas del mismo cliente que una nota de débito también puede afectar (la nota de crédito es de una sola factura)
export async function otrasFacturasDelCliente(venta, transaction) {
    if (!venta.clienteId) return [];
    const { Op } = db.Sequelize;
    const ventas = await Venta.findAll({
        where: { clienteId: venta.clienteId, tipoDocumento: 'FACTURA', statusDespacho: { [Op.ne]: 'Cancelado' }, id: { [Op.ne]: venta.id } },
        attributes: ['id', 'numeroDocumento', 'createdAt', 'fechaEmision', 'totalFinal', 'moneda'], order: [['createdAt', 'DESC']], limit: 100, transaction,
    });
    return ventas.map((v) => ({ ...datosFactura(v), totalFinal: Number(v.totalFinal), moneda: v.moneda }));
}

// ------------------------------------------------------------------ emisión (ventas)
/**
 * Emite una nota de crédito o de débito sobre una factura de venta.
 * @param {object} p.venta        Venta (factura) ya cargada; el llamador la bloquea con lock
 * @param {'CREDITO'|'DEBITO'} p.tipo
 * @param {Array}  p.renglones    Crédito: [{ ventaDetalleId, cantidad }] (devolución de un renglón) y/o conceptos libres.
 *                                Concepto libre (crédito o débito): [{ descripcion, precioUnitario, cantidad?, aplicaIva }]
 * @param {string[]} p.otrasFacturasIds  Solo nota de débito: otras facturas del mismo cliente que también afecta (la deuda se suma a la factura principal, `venta`)
 * @param {boolean} p.diferir     La nota de un vendedor: nace por aprobar y NO mueve inventario, cuentas por cobrar ni saldo a favor; lo que hace queda anotado
 *                                en NotasFiscales.efectosPendientes y se aplica al aprobarla (aplicarEfectosNota). Quien la pida debe haber comprobado que la columna existe.
 * @param {boolean} p.afectaCxc   Solo nota de crédito: false = no baja lo que el cliente debe (ni deja saldo a favor); p. ej. una anulación parcial
 *                                que no toca la cuenta por cobrar, o la de una factura cuya deuda vuelve a su nota de entrega.
 */
export async function emitirNotaVenta({ venta, tipo, renglones, motivo, devuelveInventario = false, afectaCxc = true, otrasFacturasIds = [], usuarioId = null, transaction: t, numeroManual = null, numeroControl = null, fecha = null, diferir = false, permitirControl = false }) {
    if (!PREFIJO[tipo]) throw new ErrorNota('Tipo de nota no válido');
    if (venta.tipoDocumento !== 'FACTURA') throw new ErrorNota('Las notas de crédito y de débito solo se emiten sobre facturas', 409);
    if (venta.statusDespacho === 'Cancelado') throw new ErrorNota('La factura está anulada', 409);
    const motivoTxt = String(motivo || '').trim();
    if (motivoTxt.length < 5) throw new ErrorNota('Explica el motivo de la nota (mínimo 5 caracteres)');
    if (!Array.isArray(renglones) || renglones.length === 0) throw new ErrorNota('La nota no tiene renglones');
    if (tipo === 'DEBITO' && !venta.clienteId) throw new ErrorNota('Una nota de débito necesita que la factura tenga cliente', 409);

    // Facturas que afecta: la principal y, en la nota de débito, otras del mismo cliente
    const facturasAfectadas = [datosFactura(venta)];
    const ids = [...new Set((Array.isArray(otrasFacturasIds) ? otrasFacturasIds : []).map(String))].filter((x) => x !== venta.id);
    if (ids.length) {
        if (tipo !== 'DEBITO') throw new ErrorNota('La nota de crédito afecta a una sola factura');
        if (ids.length > 30) throw new ErrorNota('Una nota de débito admite hasta 30 facturas adicionales');
        const otras = await Venta.findAll({ where: { id: ids }, transaction: t });
        if (otras.length !== ids.length) throw new ErrorNota('Una de las facturas elegidas no existe', 404);
        for (const o of otras) {
            if (o.tipoDocumento !== 'FACTURA' || o.statusDespacho === 'Cancelado') throw new ErrorNota(`La factura ${o.numeroDocumento} no se puede afectar (no es una factura vigente)`, 409);
            if (o.clienteId !== venta.clienteId) throw new ErrorNota(`La factura ${o.numeroDocumento} es de otro cliente`, 409);
        }
        otras.sort((a, b) => new Date(a.fechaEmision || a.createdAt) - new Date(b.fechaEmision || b.createdAt));
        facturasAfectadas.push(...otras.map(datosFactura));
    }

    const detallesFactura = await VentaDetalle.findAll({
        where: { ventaId: venta.id }, include: [{ model: Producto, as: 'producto', attributes: ['nombre', 'porcentajeIva'] }], transaction: t,
    });
    const { renglones: yaEmitidos, acreditable } = await notasDeVenta(venta, t);
    const restante = new Map(yaEmitidos.map((r) => [r.id, r.restante]));

    // Renglones normalizados para calcular: los de la factura conservan su precio y su IVA; los libres traen los suyos
    const lineas = [];
    const usados = new Set();
    for (const r of renglones) {
        const cantidad = Number(r.cantidad ?? 1);
        if (!Number.isInteger(cantidad) || cantidad < 1) throw new ErrorNota('Las cantidades deben ser números enteros mayores a 0');

        if (r.ventaDetalleId) {
            if (tipo !== 'CREDITO') throw new ErrorNota('La nota de débito se arma con conceptos libres, no con renglones de la factura');
            if (usados.has(r.ventaDetalleId)) throw new ErrorNota('Un renglón de la factura aparece dos veces');
            usados.add(r.ventaDetalleId);
            const d = detallesFactura.find((x) => x.id === r.ventaDetalleId);
            if (!d) throw new ErrorNota('Uno de los renglones no pertenece a esta factura');
            if (cantidad > (restante.get(d.id) ?? 0)) throw new ErrorNota(`De "${d.isFicticio ? d.nombreFicticio : d.producto?.nombre}" solo quedan ${restante.get(d.id) ?? 0} por acreditar`);
            lineas.push({
                ventaDetalleId: d.id, productoId: d.productoId, descripcion: d.isFicticio ? d.nombreFicticio : (d.producto?.nombre || 'Producto'),
                precioUnitario: Number(d.precioUnitario), cantidad, aplicaIva: Boolean(d.aplicaIva),
                porcentajeIva: d.aplicaIva ? Number(d.producto?.porcentajeIva ?? REGLAS.alicuotaGeneral) || REGLAS.alicuotaGeneral : 0,
            });
        } else {
            const descripcion = String(r.descripcion || '').trim().slice(0, 200);
            const precio = Number(r.precioUnitario);
            if (descripcion.length < 3) throw new ErrorNota('Cada concepto necesita una descripción');
            if (!(precio > 0)) throw new ErrorNota(`El concepto "${descripcion}" necesita un monto mayor a 0`);
            const aplicaIva = r.aplicaIva !== false && r.aplicaIva !== 'false';
            lineas.push({ ventaDetalleId: null, productoId: null, descripcion, precioUnitario: precio, cantidad, aplicaIva, porcentajeIva: aplicaIva ? REGLAS.alicuotaGeneral : 0 });
        }
    }

    let factura;
    try {
        factura = calcularFactura({ renglones: lineas.map((l) => ({ precioUnitario: l.precioUnitario, cantidad: l.cantidad, aplicaIva: l.aplicaIva, porcentajeIva: l.porcentajeIva })) });
    } catch (e) {
        throw new ErrorNota(e.message);
    }
    if (tipo === 'CREDITO' && factura.totalFinal > acreditable + 0.005) {
        throw new ErrorNota(`La nota de crédito (${factura.totalFinal.toFixed(2)}) supera lo que queda por acreditar de la factura (${acreditable.toFixed(2)})`, 409);
    }

    const moneda = venta.moneda;
    const tasa = Number(venta.tasaCambio) || 1;
    const numero = await siguienteNumeroNota(tipo, t, numeroManual);
    // Fecha de la nota: hoy, o la que tiene en el sistema anterior (YYYY-MM-DD, nunca futura); y su control si ya lo tiene (si no, se asigna al imprimir)
    if (fecha && (!/^\d{4}-\d{2}-\d{2}$/.test(String(fecha)) || String(fecha) > hoyCaracas())) throw new ErrorNota('La fecha de la nota no es válida (no puede ser futura)');
    const nota = await NotaFiscal.create({
        tipo, origen: 'VENTA', numeroDocumento: numero, numeroControl: await controlAlNacer(numeroControl, t, permitirControl), fecha: fecha || hoyCaracas(), ventaId: venta.id, clienteId: venta.clienteId,
        moneda, tasaCambio: tasa, subtotal: factura.subtotal, baseImponible: factura.baseImponible, montoExento: factura.exento,
        montoIva: factura.montoIva, alicuotaIva: REGLAS.alicuotaGeneral, totalFinal: factura.totalFinal, motivo: motivoTxt,
        devuelveInventario: Boolean(devuelveInventario) && tipo === 'CREDITO', facturasAfectadas, registradoPorId: usuarioId,
    }, { transaction: t });
    await NotaFiscalDetalle.bulkCreate(lineas.map((l, i) => ({
        notaId: nota.id, ventaDetalleId: l.ventaDetalleId, productoId: l.productoId, descripcion: l.descripcion, cantidad: l.cantidad,
        precioUnitario: l.precioUnitario, aplicaIva: l.aplicaIva, porcentajeIva: l.porcentajeIva, subtotal: factura.renglones[i].monto,
    })), { transaction: t });

    if (diferir) {
        await sequelize.query('UPDATE "NotasFiscales" SET "efectosPendientes" = CAST(:d AS jsonb) WHERE id = :id', { replacements: { id: nota.id, d: JSON.stringify({ afectaCxc: Boolean(afectaCxc) }) }, transaction: t });
        return nota;
    }
    await efectosNota({ nota, venta, afectaCxc, transaction: t });
    return nota;
}

/** Aplica lo que una nota de venta hace sobre inventario y cuentas por cobrar (al emitirla, o al aprobarla si es de un vendedor). Lee todo de la nota guardada. */
async function efectosNota({ nota, venta, afectaCxc, transaction: t }) {
    const tipo = nota.tipo;
    const moneda = nota.moneda;
    const tasa = Number(nota.tasaCambio) || 1;
    const numero = nota.numeroDocumento;
    const motivoTxt = nota.motivo;
    const factura = { totalFinal: Number(nota.totalFinal) };
    const lineas = (await NotaFiscalDetalle.findAll({ where: { notaId: nota.id }, transaction: t })).map((d) => ({ productoId: d.productoId, cantidad: Number(d.cantidad) }));
    const totalUsd = aUsdDoc(factura.totalFinal, moneda, tasa);
    const totalBs = aBsDoc(factura.totalFinal, moneda, tasa);

    if (tipo === 'CREDITO') {
        // 1) Inventario: solo si la mercancía ya salió (el mayor descuenta al empacar; el detal, entrega en sitio y la tienda, al vender;
        //    una factura copiada del sistema anterior ya está despachada aunque nunca pasó por el empaque)
        if (nota.devuelveInventario) {
            const descontado = venta.tipoVenta === 'ONLINE' || venta.tipoEntrega === 'sitio' || venta.tipoDocumento === 'VENTA_RAPIDA' || Boolean(venta.empacadoAt) || venta.statusDespacho === 'Completado';
            if (!descontado) throw new ErrorNota('Este pedido aún no se ha empacado: no salió mercancía del inventario, no hay nada que reintegrar. Desmarca esa opción.', 409);
            for (const l of lineas.filter((x) => x.productoId)) {
                const producto = await Producto.findByPk(l.productoId, { transaction: t, lock: t.LOCK.UPDATE });
                if (!producto) continue;
                // Producto sin auditar: su stock no se movió al vender, así que tampoco se reintegra
                aplicarDevolucionVentaProducto({ producto, cantidad: l.cantidad });
                await producto.save({ transaction: t });
            }
            invalidarCacheCatalogoPublico();
        }

        // 2) Deuda del cliente: la nota se aplica como un abono (no es dinero, es un descuento de la deuda)
        const cxc = await CuentaPorCobrar.findOne({ where: { ventaId: venta.id }, transaction: t, lock: t.LOCK.UPDATE });
        if (!afectaCxc) {
            // No toca lo que el cliente debe: ni abono ni saldo a favor
        } else if (!cxc && venta.statusPago === 'Pagado') {
            nota.saldoAFavorUsd = totalUsd; // ya se cobró todo: hay dinero que devolverle al cliente
        } else {
            const abono = await Abono.create({
                ventaId: venta.id, fechaPago: nota.fecha, metodoPago: 'Nota de crédito', referencia: numero,
                montoUsd: totalUsd, montoVes: totalBs, montoBs: totalBs, tasaBcvAplicada: tasa, tasaCambio: tasa,
                notas: `Nota de crédito ${numero}: ${motivoTxt}`.slice(0, 250),
            }, { transaction: t });
            nota.abonoId = abono.id;
            await recalcularCobro(venta, t);
            // Si con la nota el cliente quedó pagando de más, ese exceso es saldo a su favor
            const abonos = await Abono.findAll({ where: { ventaId: venta.id }, attributes: ['montoUsd'], transaction: t });
            const abonado = abonos.reduce((a, x) => a + Number(x.montoUsd), 0);
            // Lo que el cliente debía en total (factura + notas de débito, en dólares)
            const debidoUsd = cxc ? (cxc.moneda === 'BS' ? aDolares(Number(cxc.montoTotal), tasa) : Number(cxc.montoTotal)) : aUsdDoc(venta.totalFinal, moneda, tasa);
            nota.saldoAFavorUsd = Math.min(totalUsd, r2(Math.max(0, abonado - debidoUsd)));
        }
        await nota.save({ transaction: t });
        if (afectaCxc) await ajustarComisionPorNotaCredito({ venta, nota, transaction: t });
        const avisoPostEmpaque = await sincronizarLogisticaTrasNota({ venta, nota, afectaCxc: Boolean(afectaCxc), deNotas: false, transaction: t });
        if (avisoPostEmpaque) nota._avisoPostEmpaque = avisoPostEmpaque;
    } else {
        // Nota de débito: el cliente debe más
        const cxc = await CuentaPorCobrar.findOne({ where: { ventaId: venta.id }, transaction: t, lock: t.LOCK.UPDATE });
        if (cxc) {
            const enMonedaCuenta = cxc.moneda === 'BS' ? totalBs : totalUsd;
            cxc.montoTotal = r2(Number(cxc.montoTotal) + enMonedaCuenta);
            cxc.saldoPendiente = r2(Number(cxc.saldoPendiente) + enMonedaCuenta);
            cxc.estado = 'Pendiente';
            await cxc.save({ transaction: t });
        } else {
            const cliente = await Cliente.findByPk(venta.clienteId, { attributes: ['diasCredito'], transaction: t });
            await CuentaPorCobrar.create({
                clienteId: venta.clienteId, ventaId: venta.id, notaId: nota.id, montoTotal: factura.totalFinal, saldoPendiente: factura.totalFinal,
                moneda, tasaCambio: tasa, fechaVencimiento: new Date(Date.now() + (Number(cliente?.diasCredito) || 7) * 86400000), estado: 'Pendiente',
            }, { transaction: t });
        }
        if (venta.statusPago === 'Pagado') { venta.statusPago = 'Pendiente'; await venta.save({ transaction: t }); }
    }
}

/** Aprobación de la nota de un vendedor: aplica sus efectos anotados. { aplicado:false } si no tenía efectos pendientes. */
export async function aplicarEfectosNota({ notaId, transaction: t }) {
    const [f] = await sequelize.query('SELECT "efectosPendientes" AS e FROM "NotasFiscales" WHERE id = :id', { replacements: { id: notaId }, type: sequelize.QueryTypes.SELECT, transaction: t }).catch((e) => { if (e?.original?.code === '42703') return []; throw e; });
    if (!f?.e) return { aplicado: false };
    const nota = await NotaFiscal.findByPk(notaId, { transaction: t, lock: t.LOCK.UPDATE });
    const venta = await Venta.findByPk(nota.ventaId, { transaction: t, lock: t.LOCK.UPDATE });
    if (!venta) throw new ErrorNota('La factura de la nota no existe', 404);
    if (nota.estado !== 'EMITIDA') throw new ErrorNota('La nota está anulada: no se puede aprobar', 409);
    await efectosNota({ nota, venta, afectaCxc: f.e.afectaCxc !== false, transaction: t });
    await sequelize.query('UPDATE "NotasFiscales" SET "efectosPendientes" = NULL WHERE id = :id', { replacements: { id: notaId }, transaction: t });
    return { aplicado: true, avisoPostEmpaque: nota._avisoPostEmpaque || null };
}

// ------------------------------------------------------------------ registro de notas recibidas del proveedor (compras)
/**
 * Registra una nota de crédito o de débito que EMITIÓ un proveedor sobre una factura de compra.
 * Montos en la moneda de la factura: baseImponible + montoExento + IVA (si no se da, se calcula con la alícuota de la factura).
 */
export async function registrarNotaCompra({ factura, tipo, numeroDocumento, numeroControl, fecha, baseImponible, montoExento, montoIva, motivo, usuarioId = null, transaction: t }) {
    if (!PREFIJO[tipo]) throw new ErrorNota('Tipo de nota no válido');
    const numero = String(numeroDocumento || '').trim().slice(0, 50);
    if (!numero) throw new ErrorNota('Escribe el número de la nota que emitió el proveedor');
    const motivoTxt = String(motivo || '').trim();
    if (motivoTxt.length < 5) throw new ErrorNota('Explica el motivo de la nota (mínimo 5 caracteres)');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha || '') || fecha > hoyCaracas()) throw new ErrorNota('La fecha de la nota no es válida');

    const base = r2(Math.max(0, Number(baseImponible) || 0));
    const exento = r2(Math.max(0, Number(montoExento) || 0));
    const alicuota = Number(factura.alicuotaIva) || REGLAS.alicuotaGeneral;
    const iva = montoIva === undefined || montoIva === null || montoIva === '' ? r2(base * alicuota / 100) : r2(Math.max(0, Number(montoIva) || 0));
    const total = r2(base + exento + iva);
    if (!(total > 0)) throw new ErrorNota('La nota necesita un monto mayor a 0');

    if (await NotaFiscal.findOne({ where: { origen: 'COMPRA', proveedorId: factura.proveedorId, numeroDocumento: numero, tipo }, attributes: ['id'], transaction: t })) {
        throw new ErrorNota('Ya registraste esa nota de este proveedor', 409);
    }

    const moneda = factura.moneda;
    const tasa = Number(factura.tasaCambio) || 1;
    const nota = await NotaFiscal.create({
        tipo, origen: 'COMPRA', numeroDocumento: numero, numeroControl: String(numeroControl || '').trim().slice(0, 30) || null, fecha,
        facturaCompraId: factura.id, proveedorId: factura.proveedorId, moneda, tasaCambio: tasa, subtotal: r2(base + exento),
        baseImponible: base, montoExento: exento, montoIva: iva, alicuotaIva: alicuota, totalFinal: total, motivo: motivoTxt, registradoPorId: usuarioId,
    }, { transaction: t });

    const cxp = await CuentaPorPagar.findOne({ where: { facturaCompraId: factura.id }, transaction: t, lock: t.LOCK.UPDATE });
    const estadoFactura = async (estado) => { if (factura.statusPago !== estado) { factura.statusPago = estado; await factura.save({ transaction: t }); } };
    if (tipo === 'CREDITO') {
        // aplicadoCxp: cuánto bajó de verdad lo que se le debe al proveedor (al anular la nota se devuelve ESO, no el total de la nota)
        let aplicadoCxp = 0;
        if (cxp) {
            const saldo = Number(cxp.saldoPendiente);
            aplicadoCxp = r2(Math.min(Math.max(0, saldo), total));
            cxp.saldoPendiente = r2(Math.max(0, saldo - total));
            if (cxp.saldoPendiente <= 0.005) { cxp.saldoPendiente = 0; cxp.estado = 'Pagado'; await estadoFactura('Pagado'); }
            await cxp.save({ transaction: t });
            // Si ya se había pagado de más, el proveedor nos debe esa diferencia
            nota.saldoAFavorUsd = aUsdDoc(Math.max(0, total - saldo), moneda, tasa);
        } else {
            nota.saldoAFavorUsd = aUsdDoc(total, moneda, tasa); // factura pagada de contado: el proveedor nos debe el monto
        }
        nota.facturasAfectadas = [{ numeroDocumento: factura.numeroDocumento, fecha: String(factura.fechaFactura || '').slice(0, 10), aplicadoCxp }];
        await nota.save({ transaction: t });
    } else if (cxp) {
        cxp.montoTotal = r2(Number(cxp.montoTotal) + total);
        cxp.saldoPendiente = r2(Number(cxp.saldoPendiente) + total);
        cxp.estado = 'Pendiente';
        await cxp.save({ transaction: t });
        await estadoFactura('Pendiente');
    } else {
        await estadoFactura('Pendiente');
        await CuentaPorPagar.create({
            proveedorId: factura.proveedorId, facturaCompraId: factura.id, montoTotal: total, saldoPendiente: total, moneda, tasaCambio: tasa,
            fechaVencimiento: fechaCaracas(new Date(Date.now() + 7 * 86400000)), estado: 'Pendiente',
        }, { transaction: t });
    }
    return nota;
}

// ------------------------------------------------------------------ anulación
// Revierte los efectos de la nota (la numeración queda usada: el hueco es normal en una nota anulada)
export async function anularNota({ nota, transaction: t }) {
    if (nota.estado !== 'EMITIDA') throw new ErrorNota('Esta nota ya está anulada', 409);
    if (Number(nota.reintegradoUsd) > 0) throw new ErrorNota('Ya se le reintegró dinero al cliente por esta nota: no se puede anular', 409);
    if (nota.tipo === 'CREDITO' && nota.origen === 'VENTA' && (await compensadoDeNota(nota, t)) > 0) throw new ErrorNota('El saldo a favor de esta nota ya se compensó en otras facturas del cliente: no se puede anular', 409);
    const detalles = await NotaFiscalDetalle.findAll({ where: { notaId: nota.id }, transaction: t });
    // La nota de un vendedor que aún no se aprobó no ha movido nada (inventario, cuentas por cobrar): solo se anula el documento
    const [pendiente] = nota.origen === 'VENTA'
        ? await sequelize.query('SELECT "efectosPendientes" AS e FROM "NotasFiscales" WHERE id = :id', { replacements: { id: nota.id }, type: sequelize.QueryTypes.SELECT, transaction: t }).catch((e) => { if (e?.original?.code === '42703') return []; throw e; })
        : [];
    const sinEfectos = Boolean(pendiente?.e);

    let ventaAfectada = null;
    if (sinEfectos) {
        // nada que revertir
    } else if (nota.origen === 'VENTA') {
        const venta = await nota.getVenta({ transaction: t, lock: t.LOCK.UPDATE });
        ventaAfectada = venta;
        const tasa = Number(nota.tasaCambio) || 1;
        const cxc = await CuentaPorCobrar.findOne({ where: { ventaId: nota.ventaId }, transaction: t, lock: t.LOCK.UPDATE });

        if (nota.tipo === 'CREDITO') {
            if (nota.devuelveInventario) {
                const logsAuditoria = [];
                for (const d of detalles.filter((x) => x.productoId)) {
                    const producto = await Producto.findByPk(d.productoId, { transaction: t, lock: t.LOCK.UPDATE });
                    if (!producto) continue;
                    if (producto.inventarioAuditado) {
                        if (Number(producto.stockAlmacen) < d.cantidad) throw new ErrorNota(`No se puede anular: "${d.descripcion}" ya salió del inventario que esta nota había reintegrado`, 409);
                        const resDesc = aplicarDescuentoVentaProducto({
                            producto,
                            cantidad: Number(d.cantidad),
                            nota: `Agotado al anular nota de crédito ${nota.numeroDocumento}`,
                        });
                        if (!resDesc.ok) throw new ErrorNota(resDesc.error, 409);
                        if (resDesc.log) logsAuditoria.push(resDesc.log);
                    } else {
                        producto.nroVentas = (Number(producto.nroVentas) || 0) + d.cantidad;
                    }
                    await producto.save({ transaction: t });
                }
                if (logsAuditoria.length) await registrarAuditoriaLog(logsAuditoria, t);
                invalidarCacheCatalogoPublico();
            }
            if (nota.abonoId) {
                await Abono.destroy({ where: { id: nota.abonoId }, transaction: t });
                await recalcularCobro(venta, t);
            }
        } else if (cxc?.notaId === nota.id) {
            // La cuenta por cobrar era solo de esta nota: no puede tener pagos
            const abonado = Number(cxc.montoTotal) - Number(cxc.saldoPendiente);
            if (abonado > 0.005) throw new ErrorNota('El cliente ya pagó parte de esta nota de débito: no se puede anular', 409);
            await cxc.destroy({ transaction: t });
            venta.statusPago = 'Pagado';
            await venta.save({ transaction: t });
        } else if (cxc) {
            const enMonedaCuenta = cxc.moneda === 'BS' ? aBsDoc(nota.totalFinal, nota.moneda, tasa) : aUsdDoc(nota.totalFinal, nota.moneda, tasa);
            if (Number(cxc.saldoPendiente) < enMonedaCuenta - 0.005) throw new ErrorNota('El cliente ya pagó parte de esta nota de débito: no se puede anular', 409);
            cxc.montoTotal = r2(Number(cxc.montoTotal) - enMonedaCuenta);
            cxc.saldoPendiente = r2(Number(cxc.saldoPendiente) - enMonedaCuenta);
            if (cxc.saldoPendiente <= 0.005) cxc.estado = 'Pagado';
            await cxc.save({ transaction: t });
            if (cxc.estado === 'Pagado') { venta.statusPago = 'Pagado'; await venta.save({ transaction: t }); }
        }
    } else {
        const cxp = await CuentaPorPagar.findOne({ where: { facturaCompraId: nota.facturaCompraId }, transaction: t, lock: t.LOCK.UPDATE });
        const factura = await FacturaCompra.findByPk(nota.facturaCompraId, { transaction: t, lock: t.LOCK.UPDATE });
        const estadoFactura = async (estado) => { if (factura && factura.statusPago !== estado) { factura.statusPago = estado; await factura.save({ transaction: t }); } };
        if (cxp) {
            const monto = Number(nota.totalFinal);
            if (nota.tipo === 'CREDITO') {
                // Vuelve a la deuda SOLO lo que la nota le había bajado. Antes se sumaba el total de la nota: si la nota dejó saldo a
                // favor o cayó sobre una factura ya pagada, al anularla aparecía una deuda que no existía.
                const registro = (Array.isArray(nota.facturasAfectadas) ? nota.facturasAfectadas : []).find((f) => f && f.aplicadoCxp !== undefined);
                const favorEnDoc = nota.moneda === 'BS' ? aBsDoc(aBolivares(Number(nota.saldoAFavorUsd) || 0, Number(nota.tasaCambio) || 1), 'BS', 1) : Number(nota.saldoAFavorUsd) || 0;
                const aplicado = registro ? Number(registro.aplicadoCxp) || 0 : r2(Math.max(0, monto - favorEnDoc)); // notas anteriores a este cambio
                if (aplicado > 0.005) {
                    cxp.saldoPendiente = r2(Number(cxp.saldoPendiente) + aplicado);
                    cxp.estado = 'Pendiente';
                    await estadoFactura('Pendiente');
                }
            } else {
                if (Number(cxp.saldoPendiente) < monto - 0.005) throw new ErrorNota('Ya se pagó parte de esta nota de débito: no se puede anular', 409);
                cxp.montoTotal = r2(Number(cxp.montoTotal) - monto);
                cxp.saldoPendiente = r2(Number(cxp.saldoPendiente) - monto);
                if (cxp.saldoPendiente <= 0.005) { cxp.saldoPendiente = 0; cxp.estado = 'Pagado'; await estadoFactura('Pagado'); }
            }
            await cxp.save({ transaction: t });
        }
    }

    nota.estado = 'ANULADA';
    nota.anuladaAt = new Date();
    nota.saldoAFavorUsd = 0;
    await nota.save({ transaction: t });
    if (sinEfectos) await sequelize.query('UPDATE "NotasFiscales" SET "efectosPendientes" = NULL WHERE id = :id', { replacements: { id: nota.id }, transaction: t });
    if (!sinEfectos && nota.origen === 'VENTA' && nota.tipo === 'CREDITO' && ventaAfectada) {
        await reconciliarLogisticaTrasAnularNota({ venta: ventaAfectada, notaAnulada: nota, transaction: t });
    }
    return nota;
}

// ------------------------------------------------------------------ reintegro al cliente
// Devuelve dinero al cliente por una nota de crédito que superó lo que debía: es un GASTO real (sale dinero)
export async function registrarReintegro({ nota, montoUsd, tasa, metodoPago, referencia, transaction: t }) {
    if (nota.estado !== 'EMITIDA' || nota.tipo !== 'CREDITO' || nota.origen !== 'VENTA') throw new ErrorNota('Solo las notas de crédito de venta vigentes admiten reintegro', 409);
    const pendiente = r2(Number(nota.saldoAFavorUsd) - Number(nota.reintegradoUsd) - await compensadoDeNota(nota, t));
    const monto = r2(montoUsd);
    if (!(monto > 0)) throw new ErrorNota('Indica el monto a reintegrar');
    if (monto > pendiente + 0.005) throw new ErrorNota(`Solo hay ${pendiente.toFixed(2)} USD por reintegrar en esta nota`, 409);
    if (!(Number(tasa) > 0)) throw new ErrorNota('Tasa de cambio inválida');

    let cat = await CategoriaFinanciera.findOne({ where: { nombre: 'Devoluciones a clientes' }, transaction: t });
    if (!cat) cat = await CategoriaFinanciera.create({ nombre: 'Devoluciones a clientes', tipo: 'GASTO' }, { transaction: t });
    await MovimientoFinanciero.create({
        tipo: 'GASTO', fecha: hoyCaracas(), metodoPago: metodoPago || 'Transferencia', referencia: referencia || `Reintegro ${nota.numeroDocumento}`,
        montoUsd: monto, tasaBcvAplicada: tasa, montoVes: aBolivares(monto, Number(tasa)),
        descripcion: `Reintegro al cliente por la ${ETIQUETA[nota.tipo].toLowerCase()} ${nota.numeroDocumento}`, categoriaId: cat.id, ventaId: nota.ventaId,
    }, { transaction: t });
    nota.reintegradoUsd = r2(Number(nota.reintegradoUsd) + monto);
    await nota.save({ transaction: t });
    return nota;
}

// ------------------------------------------------------------------ compensación del saldo a favor
// Una nota de crédito sobre una factura que el cliente YA había pagado le deja un saldo a favor. Hay dos caminos: devolverle el dinero (reintegro, arriba) o COMPENSARLO: usar ese
// saldo para pagar otras facturas pendientes del mismo cliente (las más antiguas primero, o las que se elijan). No sale ni entra dinero: en cada factura se asienta un abono con
// referencia = la nota, y lo que el cliente debe baja justo lo que se compensó. Así lo que el cliente debe en total queda igual a lo que lleva la administradora en el Excel (la nota
// resta de la deuda total del cliente) y las cuentas por cobrar no quedan infladas con una deuda que el cliente ya pagó.
// Lo compensado se reconoce por los abonos con este método y la referencia de la nota (no hay columna propia), y cuenta junto al reintegro para saber cuánto queda por usar.
export const METODO_COMPENSACION = 'Nota de crédito (saldo a favor)';

/** Dólares de la nota ya compensados en otras facturas. */
export async function compensadoDeNota(nota, transaction) {
    const filas = await Abono.findAll({ where: { referencia: nota.numeroDocumento, metodoPago: METODO_COMPENSACION }, attributes: ['montoUsd'], transaction });
    return r2(filas.reduce((a, x) => a + Number(x.montoUsd), 0));
}

/** Dólares del saldo a favor de la nota que todavía no se han devuelto ni compensado. */
export async function saldoDisponibleDeNota(nota, transaction) {
    return r2(Math.max(0, Number(nota.saldoAFavorUsd) - Number(nota.reintegradoUsd) - await compensadoDeNota(nota, transaction)));
}

/** Facturas pendientes del mismo cliente donde se puede compensar, de la más antigua a la más reciente (por vencimiento). */
export async function facturasParaCompensar(nota, transaction) {
    if (!nota.clienteId) return [];
    const filas = await sequelize.query(
        `SELECT c.id AS "cxcId", c."ventaId", v."numeroDocumento" AS documento, c."fechaVencimiento"::text AS vence, c.moneda::text AS moneda, c."saldoPendiente"::float AS saldo, c."tasaCambio"::float AS tasa
           FROM "CuentasPorCobrar" c JOIN "Ventas" v ON v.id = c."ventaId"
          WHERE c."clienteId" = :clienteId AND c.estado <> 'Pagado' AND c."notaId" IS NULL AND c."saldoPendiente" > 0.005 AND c."ventaId" <> :ventaId
          ORDER BY c."fechaVencimiento" NULLS LAST, v."numeroDocumento"`,
        { replacements: { clienteId: nota.clienteId, ventaId: nota.ventaId }, type: sequelize.QueryTypes.SELECT, transaction },
    );
    return filas.map((f) => ({ ...f, saldoUsd: f.moneda === 'BS' ? aDolares(f.saldo, f.tasa || 1) : r2(f.saldo) }));
}

/**
 * Compensa el saldo a favor de la nota en las facturas pendientes del cliente (las de `ventaIds`, o todas), de la más antigua a la más reciente.
 * @returns {{ aplicado: number, reparto: Array<{ documento: string, montoUsd: number, saldoNuevoUsd: number }> }}
 */
export async function compensarSaldoAFavor({ nota, ventaIds = null, tasa, transaction: t }) {
    if (nota.estado !== 'EMITIDA' || nota.tipo !== 'CREDITO' || nota.origen !== 'VENTA') throw new ErrorNota('Solo las notas de crédito de venta vigentes admiten compensación', 409);
    let restante = await saldoDisponibleDeNota(nota, t);
    if (!(restante > 0.005)) throw new ErrorNota('Esta nota no tiene saldo a favor por compensar (ya se reintegró o ya se compensó)', 409);
    if (!(Number(tasa) > 0)) throw new ErrorNota('Tasa de cambio inválida');
    let facturas = await facturasParaCompensar(nota, t);
    if (Array.isArray(ventaIds) && ventaIds.length) facturas = facturas.filter((f) => ventaIds.includes(f.ventaId));
    if (!facturas.length) throw new ErrorNota('El cliente no tiene otras facturas pendientes donde compensar', 409);

    const reparto = [];
    for (const f of facturas) {
        if (restante <= 0.005) break;
        const venta = await Venta.findByPk(f.ventaId, { transaction: t, lock: t.LOCK.UPDATE });
        const monto = r2(Math.min(restante, f.saldoUsd));
        if (!(monto > 0)) continue;
        const tasaAbono = f.moneda === 'BS' ? Number(f.tasa) || Number(tasa) : Number(tasa); // en una cuenta en Bs el saldo baja con los Bs a la tasa de la cuenta
        const bs = aBolivares(monto, tasaAbono);
        await Abono.create({
            ventaId: f.ventaId, fechaPago: nota.fecha || hoyCaracas(), metodoPago: METODO_COMPENSACION, referencia: nota.numeroDocumento,
            montoUsd: monto, montoVes: bs, montoBs: bs, tasaBcvAplicada: tasaAbono, tasaCambio: tasaAbono,
            notas: `Saldo a favor de la ${ETIQUETA[nota.tipo].toLowerCase()} ${nota.numeroDocumento} (la factura que afectaba ya estaba pagada) compensado en esta factura`.slice(0, 250),
        }, { transaction: t });
        await recalcularCobro(venta, t);
        reparto.push({ documento: f.documento, montoUsd: monto, saldoNuevoUsd: r2(f.saldoUsd - monto) });
        restante = r2(restante - monto);
    }
    return { aplicado: r2(reparto.reduce((a, x) => a + x.montoUsd, 0)), reparto };
}

// ------------------------------------------------------------------ diferencial cambiario (factura emitida a crédito, pagada a otra tasa)
// La factura se emitió en Bs con la tasa de ese día; cuando el cliente paga, el dólar vale más. La nota documenta ante el SENIAT la
// diferencia en bolívares (tasa del pago − tasa de la factura), repartida entre base, exento e IVA en la misma proporción de la factura.
// Va en bolívares y con la tasa de hoy, y SÍ entra a la cuenta por cobrar como cualquier nota de débito: la deuda de la factura queda
// en factura + notas de débito − notas de crédito, y el pago del cliente se abona contra ese total.
export const textoDiferencial = (numeroFactura) => `Nota de débito correspondiente a diferencial cambiario que afecta a la factura número ${numeroFactura}`;

/** Cuánto se puede cobrar de diferencial hoy y cómo se reparte. `usdSolicitado` (opcional): tramo de la factura, en dólares, que se está pagando. */
export async function calcularDiferencial({ venta, tasaHoy, usdSolicitado, transaction }) {
    const tasaFactura = Number(venta.tasaCambio) || 0;
    const base = { tasaFactura, tasaHoy: Number(tasaHoy) || 0, puede: false, motivoNo: null };
    if (venta.tipoDocumento !== 'FACTURA') return { ...base, motivoNo: 'El diferencial cambiario se emite sobre una factura' };
    if (venta.statusDespacho === 'Cancelado') return { ...base, motivoNo: 'La factura está anulada' };
    if (!(tasaFactura > 0)) return { ...base, motivoNo: 'La factura no tiene tasa de cambio registrada' };

    const esBs = venta.moneda === 'BS';
    const aUsdDocLocal = (v) => (esBs ? aDolares(Number(v), tasaFactura) : r2(v));

    const previas = await NotaFiscal.findAll({ where: { ventaId: venta.id, esDiferencial: true, estado: 'EMITIDA' }, attributes: ['diferencialUsd'], transaction });
    const totalUsd = aUsdDocLocal(venta.totalFinal);
    const cubiertoUsd = r2(previas.reduce((a, n) => a + Number(n.diferencialUsd), 0));
    const disponibleUsd = r2(Math.max(0, totalUsd - cubiertoUsd));
    const cxc = await CuentaPorCobrar.findOne({ where: { ventaId: venta.id }, attributes: ['saldoPendiente', 'moneda', 'notaId'], transaction });
    const saldoUsd = cxc && !cxc.notaId ? (cxc.moneda === 'BS' ? aDolares(Number(cxc.saldoPendiente), tasaFactura) : r2(cxc.saldoPendiente)) : 0;
    const datos = { ...base, totalUsd, cubiertoUsd, disponibleUsd, saldoUsd };

    const difTasa = r2(datos.tasaHoy - tasaFactura);
    if (!(datos.tasaHoy > 0)) return { ...datos, motivoNo: 'No hay una tasa BCV vigente registrada' };
    if (!(difTasa > 0)) return { ...datos, motivoNo: `La tasa de hoy (${datos.tasaHoy.toFixed(2)}) no es mayor que la de la factura (${tasaFactura.toFixed(2)}): no hay diferencial a favor` };
    if (!(disponibleUsd > 0.005)) return { ...datos, motivoNo: 'Ya se emitió el diferencial de toda la factura' };

    const usd = usdSolicitado === undefined || usdSolicitado === null || usdSolicitado === '' ? (saldoUsd > 0.005 ? Math.min(saldoUsd, disponibleUsd) : disponibleUsd) : r2(usdSolicitado);
    if (!(usd > 0)) return { ...datos, usd, motivoNo: 'Indica cuántos dólares de la factura se están pagando' };
    if (usd > disponibleUsd + 0.005) return { ...datos, usd, motivoNo: `Solo quedan ${disponibleUsd.toFixed(2)} USD de la factura sin diferencial` };

    const detalles = await VentaDetalle.findAll({ where: { ventaId: venta.id }, attributes: ['subtotal', 'aplicaIva'], transaction });
    const gravadaUsd = aUsdDocLocal(detalles.filter((d) => d.aplicaIva).reduce((a, d) => a + Number(d.subtotal), 0));
    const ivaDocUsd = aUsdDocLocal(venta.montoIva);
    const f = totalUsd > 0 ? usd / totalUsd : 0;
    const total = r2(usd * difTasa);
    const iva = Math.min(total, r2(ivaDocUsd * f * difTasa));
    const baseImponible = iva > 0 ? Math.min(r2(total - iva), r2(gravadaUsd * f * difTasa)) : 0;
    const exento = r2(total - baseImponible - iva);
    if (!(total > 0)) return { ...datos, usd, motivoNo: 'La diferencia es menor a un céntimo' };
    return { ...datos, usd, difTasa, total, baseImponible, exento, iva, puede: true };
}

/** Emite la nota de débito de diferencial cambiario (fiscal: entra al libro de ventas) y la aplica a la cuenta por cobrar de la factura. */
export async function emitirNotaDiferencial({ venta, tasaHoy, usdSolicitado, usuarioId = null, transaction: t }) {
    const c = await calcularDiferencial({ venta, tasaHoy, usdSolicitado, transaction: t });
    if (!c.puede) throw new ErrorNota(c.motivoNo || 'No se puede emitir el diferencial', 409);
    if (!venta.clienteId) throw new ErrorNota('Una nota de débito necesita que la factura tenga cliente', 409);

    const texto = textoDiferencial(venta.numeroDocumento);
    const numero = await siguienteNumeroNota('DEBITO', t);
    const nota = await NotaFiscal.create({
        tipo: 'DEBITO', origen: 'VENTA', numeroDocumento: numero, numeroControl: await controlAlNacer(null, t), fecha: hoyCaracas(), ventaId: venta.id, clienteId: venta.clienteId,
        moneda: 'BS', tasaCambio: c.tasaHoy, subtotal: r2(c.baseImponible + c.exento), baseImponible: c.baseImponible, montoExento: c.exento,
        montoIva: c.iva, alicuotaIva: REGLAS.alicuotaGeneral, totalFinal: c.total, motivo: texto, esDiferencial: true, diferencialUsd: c.usd, facturasAfectadas: [datosFactura(venta)], registradoPorId: usuarioId,
    }, { transaction: t });
    const renglones = [];
    if (c.baseImponible > 0) renglones.push({ monto: c.baseImponible, aplicaIva: true });
    if (c.exento > 0) renglones.push({ monto: c.exento, aplicaIva: false });
    await NotaFiscalDetalle.bulkCreate(renglones.map((r) => ({
        notaId: nota.id, descripcion: texto, cantidad: 1, precioUnitario: r.monto, aplicaIva: r.aplicaIva,
        porcentajeIva: r.aplicaIva ? REGLAS.alicuotaGeneral : 0, subtotal: r.monto,
    })), { transaction: t });
    // Igual que cualquier nota de débito: suma a la deuda de la factura en la cuenta por cobrar (y la reabre si ya estaba pagada)
    await efectosNota({ nota, venta, afectaCxc: true, transaction: t });
    return nota;
}
