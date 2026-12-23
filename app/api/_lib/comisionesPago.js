// Comisión de vendedores a medida que el cliente paga. Cada pago EN DINERO registrado en una factura que tiene línea de vendedor a comisión
// genera su línea ABONO, PENDIENTE de pagarle al vendedor: sobre la parte SIN IVA de lo pagado y con el % de la factura.
// La retención de IVA es IVA: no genera comisión. El dinero que paga el cliente es el total menos lo retenido, y la base sin IVA se reparte sobre eso;
// así, cuando la factura se paga completa, la suma de sus abonos es justo la comisión de la factura (base sin IVA × %).
// Imports relativos con extensión (sin alias "@/") para poder probarlo con un script de Node.
import db from '../../../models/index.js';

const { ComisionVenta, Cliente, Venta, Abono, CuentaPorCobrar, sequelize } = db;
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const diaCaracas = (f) => (f ? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Caracas' }).format(new Date(f)) : null);
const comisionDe = (p) => (p.comisionUsd !== null && p.comisionUsd !== undefined
    ? Number(p.comisionUsd)
    : (p.baseUsd !== null && p.baseUsd !== undefined ? r2(Number(p.baseUsd) * (Number(p.porcentaje) || 0) / 100) : null));

/**
 * La factura (o nota de entrega) no tiene línea de vendedor a comisión pero su cliente ES de un vendedor externo (ficha del cliente,
 * «Vendedor externo»): se le crea, con el % que ese vendedor tiene con ese cliente (el de su última línea; si no, el del vendedor).
 * Así una venta nunca se queda sin comisión porque no estaba en la hoja del vendedor (pasó con la F-146834 de Farmavit18, de Edgar Jiménez).
 * Si el cliente no tiene vendedor externo, no hace nada. Devuelve la línea creada.
 * `fraccionPendiente` (0 a 1): cuando el cliente pasa a ser del vendedor con la factura ya a medio pagar, la línea solo comisiona lo que falta por cobrar
 * (monto y base × fracción), para que los pagos que sigan completen exactamente esa comisión y no la de lo que ya se había pagado antes.
 */
export async function asegurarComisionFactura({ venta, transaction: t, fraccionPendiente = 1 }) {
    if (!venta?.id || !venta.clienteId || !['FACTURA', 'NOTA_ENTREGA'].includes(venta.tipoDocumento) || venta.statusDespacho === 'Cancelado') return null;
    if (await ComisionVenta.count({ where: { ventaId: venta.id, concepto: 'FACTURA' }, transaction: t })) return null;
    const [dueno] = await sequelize.query(
        `SELECT vc.id AS "vendedorId", vc.porcentaje::float AS defecto, c.nombre AS cliente,
                (SELECT cv.porcentaje::float FROM "ComisionesVenta" cv JOIN "Ventas" v ON v.id = cv."ventaId"
                  WHERE cv."vendedorId" = vc.id AND v."clienteId" = c.id AND cv.concepto = 'FACTURA' ORDER BY cv.id DESC LIMIT 1) AS porcentaje,
                (SELECT cv."clienteTexto" FROM "ComisionesVenta" cv JOIN "Ventas" v ON v.id = cv."ventaId"
                  WHERE cv."vendedorId" = vc.id AND v."clienteId" = c.id AND cv."clienteTexto" IS NOT NULL ORDER BY cv.id DESC LIMIT 1) AS "clienteTexto"
           FROM "Clientes" c JOIN "VendedoresComision" vc ON vc.id = c."vendedorComisionId"
          WHERE c.id = :cliente AND vc.activo = true`,
        { replacements: { cliente: venta.clienteId }, type: sequelize.QueryTypes.SELECT, transaction: t },
    );
    if (!dueno) return null;
    dueno.porcentaje = dueno.porcentaje || dueno.defecto;
    dueno.clienteTexto = dueno.clienteTexto || dueno.cliente;
    if (!(dueno.porcentaje > 0)) return null;
    // En dólares, como la hoja del vendedor: el monto es lo que debe el cliente (su cuenta por cobrar en dólares) y la base, lo vendido sin IVA
    const tasa = Number(venta.tasaCambio) || 1;
    const enUsd = (monto) => (venta.moneda === 'BS' ? r2(Number(monto) / tasa) : r2(monto));
    const cxc = await CuentaPorCobrar.findOne({ where: { ventaId: venta.id }, attributes: ['montoTotal', 'moneda'], transaction: t });
    const f = fraccionPendiente > 0 && fraccionPendiente < 1 ? fraccionPendiente : 1;
    const montoUsd = r2((cxc && cxc.moneda === 'USD' ? Number(cxc.montoTotal) : enUsd(venta.totalFinal)) * f);
    const baseUsd = r2(enUsd(venta.subtotal) * f);
    const digitos = String(venta.numeroDocumento || '').replace(/\D/g, '');
    return ComisionVenta.create({
        vendedorId: dueno.vendedorId, ventaId: venta.id, concepto: 'FACTURA', fecha: diaCaracas(venta.fechaEmision || venta.createdAt || new Date()), vencimiento: diaCaracas(venta.fechaVencimiento),
        documentoTexto: venta.tipoDocumento === 'NOTA_ENTREGA' ? digitos.replace(/^0+/, '') : digitos, clienteTexto: dueno.clienteTexto,
        montoUsd, baseUsd, porcentaje: dueno.porcentaje, comisionUsd: r2((baseUsd * dueno.porcentaje) / 100), estatusComision: 'PENDIENTE',
        observacion: f < 1 ? `Agregada al asignarle el cliente: solo lo que faltaba por cobrar (${Math.round(f * 100)} % de la factura)` : 'Agregada sola: el cliente es de este vendedor',
    }, { transaction: t });
}

/**
 * Al asignarle un cliente a un vendedor a comisión: sus facturas y notas de entrega con cuenta por cobrar todavía pendiente (y sin línea de comisión) entran a la hoja
 * del vendedor, así lo que el cliente pague de ahora en adelante le genera su comisión. Lo que el cliente ya había pagado antes no comisiona.
 * Devuelve { facturas, comisionUsd } con lo asociado.
 */
export async function asociarCuentasPendientesDelCliente({ clienteId, transaction: t }) {
    const filas = await sequelize.query(
        `SELECT v.id AS "ventaId", c."saldoPendiente"::float AS saldo, c."montoTotal"::float AS total
           FROM "Ventas" v JOIN "CuentasPorCobrar" c ON c."ventaId" = v.id
          WHERE v."clienteId" = :cliente AND v."tipoDocumento" IN ('FACTURA', 'NOTA_ENTREGA') AND v."statusDespacho" <> 'Cancelado'
            AND c.estado = 'Pendiente' AND c."saldoPendiente" > 0.005
            AND NOT EXISTS (SELECT 1 FROM "ComisionesVenta" cv WHERE cv."ventaId" = v.id AND cv.concepto = 'FACTURA')
          ORDER BY v."createdAt"`,
        { replacements: { cliente: clienteId }, type: sequelize.QueryTypes.SELECT, transaction: t },
    );
    let facturas = 0; let comisionUsd = 0;
    for (const f of filas) {
        const venta = await Venta.findByPk(f.ventaId, { transaction: t });
        const fraccion = f.total > 0 ? Math.min(1, Math.max(0, f.saldo / f.total)) : 1;
        const linea = await asegurarComisionFactura({ venta, transaction: t, fraccionPendiente: fraccion });
        if (linea) { facturas += 1; comisionUsd += Number(linea.comisionUsd) || 0; }
    }
    return { facturas, comisionUsd: r2(comisionUsd) };
}

/**
 * @param {object} p.abono             Abono recién creado (necesita id, ventaId, montoUsd, fechaPago, metodoPago)
 * @param {boolean} [p.forzarLineaAbono] True cuando este pago viene acompañado de un descuento en el mismo lote: obliga a crear línea ABONO por el dinero real para que la línea FACTURA no libere el 100%.
 * Devuelve las líneas creadas (una por vendedor de la factura). No duplica: la línea lleva el id del abono en su observación.
 */
export async function generarComisionPorPago({ abono, forzarLineaAbono = false, transaction: t }) {
    const monto = Number(abono.montoUsd);
    if (!(monto > 0) || !abono.ventaId) return [];
    if (/nota de cr|retenci|descuento/i.test(abono.metodoPago || '')) return []; // ni nota de crédito, ni retención de IVA, ni descuento son dinero que comisiona
    let padres = await ComisionVenta.findAll({ where: { ventaId: abono.ventaId, concepto: 'FACTURA' }, transaction: t });
    if (!padres.length) {
        // La factura no estaba en la hoja del vendedor, pero el cliente es suyo: se le crea la línea antes de comisionar el pago
        const venta = await Venta.findByPk(abono.ventaId, { transaction: t });
        if (await asegurarComisionFactura({ venta, transaction: t })) padres = await ComisionVenta.findAll({ where: { ventaId: abono.ventaId, concepto: 'FACTURA' }, transaction: t });
    }
    if (!padres.length) return [];
    const descontado = Number((await Abono.sum('montoUsd', { where: { ventaId: abono.ventaId, metodoPago: { [db.Sequelize.Op.iLike]: '%descuento%' } }, transaction: t })) || 0);
    // Un solo pago que salda la factura completa (con la retención ya descontada y SIN descuentos) NO es un abono: la comisión es la de la propia línea de la factura
    const cxc = await CuentaPorCobrar.findOne({ where: { ventaId: abono.ventaId }, transaction: t });
    if (!forzarLineaAbono && descontado <= 0.005 && cxc && cxc.moneda === 'USD' && Number(cxc.saldoPendiente) - monto <= 0.01) {
        const previos = await Abono.count({ where: { ventaId: abono.ventaId, id: { [db.Sequelize.Op.ne]: abono.id }, metodoPago: { [db.Sequelize.Op.notIRegexp]: 'retenci|nota de cr|descuento' } }, transaction: t });
        if (!previos) return [];
    }
    const marca = `Pago #${abono.id}`;
    const venta = await Venta.findByPk(abono.ventaId, { attributes: ['numeroDocumento', 'clienteId'], transaction: t });
    const cliente = venta?.clienteId ? await Cliente.findByPk(venta.clienteId, { attributes: ['nombre'], transaction: t }) : null;
    const retenido = Number((await Abono.sum('montoUsd', { where: { ventaId: abono.ventaId, metodoPago: { [db.Sequelize.Op.iLike]: '%retenci%' } }, transaction: t })) || 0);
    const creadas = [];
    for (const p of padres) {
        if (p.estatusComision === 'PAGADA') continue;
        if (await ComisionVenta.count({ where: { vendedorId: p.vendedorId, ventaId: abono.ventaId, concepto: 'ABONO', observacion: { [db.Sequelize.Op.like]: `${marca}%` } }, transaction: t })) continue;
        const aCobrar = Number(p.montoUsd) - retenido; // lo que el cliente debía pagar en dinero (sin el IVA retenido)
        const razon = aCobrar > 0.01 && p.baseUsd !== null ? Math.min(1, Number(p.baseUsd) / aCobrar) : 1;
        const fraccionCobrable = aCobrar > 0.01 ? Math.max(0, Math.min(1, (aCobrar - descontado) / aCobrar)) : 0;
        const pct = Number(p.porcentaje) || 0;
        // Tope: el sin IVA de TODOS los abonos de la factura nunca supera el sin IVA efectivamente cobrable (descontando cualquier descuento otorgado)
        const baseMax = p.baseUsd !== null ? r2(Number(p.baseUsd) * fraccionCobrable) : null;
        const baseYa = await ComisionVenta.sum('baseUsd', { where: { vendedorId: p.vendedorId, ventaId: abono.ventaId, concepto: 'ABONO' }, transaction: t });
        const base = baseMax !== null ? Math.min(r2(monto * razon), Math.max(0, r2(baseMax - Number(baseYa || 0)))) : r2(monto * razon);
        // Tope: entre todos sus pagos, el vendedor nunca cobra más que la comisión sobre lo efectivamente cobrable en dinero
        const comisionPadre = comisionDe(p);
        if (p.comisionUsd === null && comisionPadre !== null) await p.update({ comisionUsd: comisionPadre }, { transaction: t });
        const comisionMax = baseMax !== null ? r2(baseMax * pct / 100) : (comisionPadre !== null ? r2(comisionPadre * fraccionCobrable) : null);
        const previas = await ComisionVenta.sum('comisionUsd', { where: { vendedorId: p.vendedorId, ventaId: abono.ventaId, concepto: 'ABONO' }, transaction: t });
        const calculada = r2(base * pct / 100);
        const disponible = comisionMax !== null ? Math.max(0, r2(comisionMax - Number(previas || 0))) : calculada;
        const comisionFinal = Math.min(calculada, disponible);
        if (!(comisionFinal > 0)) continue;
        creadas.push(await ComisionVenta.create({
            vendedorId: p.vendedorId, ventaId: abono.ventaId, concepto: 'ABONO', fecha: abono.fechaPago, documentoTexto: p.documentoTexto || venta?.numeroDocumento || null,
            clienteTexto: p.clienteTexto || cliente?.nombre || null, montoUsd: -r2(monto), baseUsd: base, porcentaje: pct, comisionUsd: comisionFinal,
            estatusComision: 'PENDIENTE', observacion: `${marca} (${abono.metodoPago || 'pago'})`,
        }, { transaction: t }));
    }
    return creadas;
}

/**
 * Cuando la factura queda saldada (el cliente ya pagó todo, retención incluida), la comisión del vendedor debe ser exactamente la correspondiente
 * al dinero realmente cobrado (si hubo un descuento, ese descuento NO genera comisión; si faltó algo por redondeo o retención declarada después,
 * se completa en su último pago por pagar). Llamar DESPUÉS de dejar el saldo al día.
 */
export async function completarComisionAlSaldar({ ventaId, transaction: t }) {
    const cxc = await CuentaPorCobrar.findOne({ where: { ventaId }, transaction: t });
    if (!cxc || Number(cxc.saldoPendiente) > 0.005) return;
    const padres = await ComisionVenta.findAll({ where: { ventaId, concepto: 'FACTURA' }, transaction: t });
    if (!padres.length) return;
    const retenido = Number((await Abono.sum('montoUsd', { where: { ventaId, metodoPago: { [db.Sequelize.Op.iLike]: '%retenci%' } }, transaction: t })) || 0);
    const descontado = Number((await Abono.sum('montoUsd', { where: { ventaId, metodoPago: { [db.Sequelize.Op.iLike]: '%descuento%' } }, transaction: t })) || 0);
    for (const p of padres) {
        const comisionPadre = comisionDe(p);
        if (comisionPadre === null) continue;
        const abonos = await ComisionVenta.findAll({ where: { vendedorId: p.vendedorId, ventaId, concepto: 'ABONO' }, order: [['id', 'DESC']], transaction: t });
        if (!abonos.length) continue; // sin pagos generados, la factura cobrada sin abonos ya cuenta entera (o $0 si fue 100% descuento)
        const aCobrar = Number(p.montoUsd) - retenido;
        const fraccionCobrable = descontado > 0.005
            ? (aCobrar > 0.01 ? Math.max(0, Math.min(1, (aCobrar - descontado) / aCobrar)) : 0)
            : 1;
        const pct = Number(p.porcentaje) || 0;
        const baseEfectiva = p.baseUsd !== null ? r2(Number(p.baseUsd) * fraccionCobrable) : null;
        const comisionObjetivo = descontado > 0.005
            ? (baseEfectiva !== null ? r2(baseEfectiva * pct / 100) : r2(comisionPadre * fraccionCobrable))
            : comisionPadre;
        const falta = r2(comisionObjetivo - abonos.reduce((a, x) => a + Number(x.comisionUsd || 0), 0));
        const ultima = abonos.find((x) => x.estatusComision === 'PENDIENTE');
        if (falta > 0.004 && ultima) await ultima.update({ comisionUsd: r2(Number(ultima.comisionUsd) + falta) }, { transaction: t });
    }
}

/**
 * Ajusta (o elimina si se acredita la totalidad) la comisión PENDIENTE de una venta cuando se emite una nota de crédito
 * que SÍ afecta la cuenta por cobrar (`afectaCxc = true`). Las comisiones ya PAGADAS nunca se borran automáticamente.
 * Si la nota NO afecta la cuenta por cobrar, no debe llamarse esta función.
 */
export async function ajustarComisionPorNotaCredito({ venta, nota, transaction: t }) {
    if (!venta?.id || !nota || nota.tipo !== 'CREDITO') return { eliminadas: 0, ajustadas: 0 };
    const { Op } = db.Sequelize;
    const tasa = Number(nota.tasaCambio) || Number(venta.tasaCambio) || 1;
    const enUsd = (monto) => (nota.moneda === 'BS' ? r2(Number(monto) / tasa) : r2(monto));
    const notaTotalUsd = enUsd(nota.totalFinal);
    const notaBaseUsd = enUsd(nota.subtotal);

    // Total acreditado con NC vigentes que afectan CxC en esta factura (incluye la nota actual, ya persistida)
    const [tot] = await sequelize.query(
        `SELECT COALESCE(SUM("totalFinal"), 0)::float AS total
           FROM "NotasFiscales"
          WHERE "ventaId" = :ventaId AND tipo = 'CREDITO' AND estado = 'EMITIDA' AND "afectaCxc" = true`,
        { replacements: { ventaId: venta.id }, type: sequelize.QueryTypes.SELECT, transaction: t },
    );
    const totalFactura = Number(venta.totalFinal) || 0;
    const esTotal = totalFactura > 0 && Number(tot?.total || 0) >= totalFactura - 0.01;

    if (esTotal) {
        const eliminadas = await ComisionVenta.destroy({
            where: { ventaId: venta.id, estatusComision: { [Op.ne]: 'PAGADA' } },
            transaction: t,
        });
        return { eliminadas, ajustadas: 0 };
    }

    const pendientes = await ComisionVenta.findAll({
        where: { ventaId: venta.id, concepto: 'FACTURA', estatusComision: { [Op.ne]: 'PAGADA' } },
        transaction: t,
    });
    let eliminadas = 0;
    let ajustadas = 0;
    const etiqueta = `Ajustada por ${nota.numeroDocumento || 'NC'}`;
    for (const p of pendientes) {
        const nuevoMonto = Math.max(0, r2(Number(p.montoUsd) - notaTotalUsd));
        const tieneBase = p.baseUsd !== null && p.baseUsd !== undefined;
        const nuevaBase = tieneBase ? Math.max(0, r2(Number(p.baseUsd) - notaBaseUsd)) : null;
        if (nuevoMonto <= 0.01 || (tieneBase && nuevaBase <= 0.01)) {
            await p.destroy({ transaction: t });
            eliminadas += 1;
            continue;
        }
        const pct = Number(p.porcentaje) || 0;
        const nuevaComision = tieneBase
            ? r2((nuevaBase * pct) / 100)
            : Math.max(0, r2(Number(p.comisionUsd || 0) - r2((notaBaseUsd * pct) / 100)));
        const obs = p.observacion ? `${p.observacion} · ${etiqueta}` : etiqueta;
        await p.update({
            montoUsd: nuevoMonto,
            ...(tieneBase ? { baseUsd: nuevaBase } : {}),
            comisionUsd: nuevaComision,
            observacion: obs.slice(0, 500),
        }, { transaction: t });
        ajustadas += 1;
    }
    return { eliminadas, ajustadas };
}
