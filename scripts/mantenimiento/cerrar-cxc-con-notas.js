// Cierre de las cuentas por cobrar que tienen nota de débito y quedaron con saldo.
// Por cada una registra un «Ajuste de saldo» (no es dinero que entra: no toca caja ni comisiones) por el saldo exacto,
// deja la cuenta pagada y anota el motivo en la observación. Sin --aplicar solo muestra lo que haría.
//
//   node scripts/mantenimiento/cerrar-cxc-con-notas.js            (en seco)
//   node scripts/mantenimiento/cerrar-cxc-con-notas.js --aplicar  (aplica)
require('dotenv').config({ path: __dirname + '/../../.env' });

const db = require('../../models');

const { sequelize, Venta, CuentaPorCobrar, Abono } = db;
const FACTURAS = ['F-146835', 'F-146915', 'F-146997', 'FM-00010'];
const APLICAR = process.argv.includes('--aplicar');
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const hoy = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Caracas' }).format(new Date());
const nf = (n) => new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(n) || 0);

(async () => {
  const fecha = hoy();
  console.log(`Cierre de cuentas por cobrar con nota de débito · ${fecha}${APLICAR ? ' · APLICANDO' : ' · EN SECO'}\n`);

  for (const numero of FACTURAS) {
    const venta = await Venta.findOne({ where: { numeroDocumento: numero } });
    if (!venta) { console.log(`${numero}: no existe`); continue; }
    const cuenta = await CuentaPorCobrar.findOne({ where: { ventaId: venta.id } });
    if (!cuenta) { console.log(`${numero}: sin cuenta por cobrar`); continue; }

    const tasa = Number(cuenta.tasaCambio) || Number(venta.tasaCambio) || 1;
    const saldo = Number(cuenta.saldoPendiente) || 0;
    const saldoUsd = cuenta.moneda === 'BS' ? r2(saldo / tasa) : r2(saldo);
    if (!(saldo > 0.005)) { console.log(`${numero}: ya está en cero (${cuenta.estado})`); continue; }

    const montoBs = cuenta.moneda === 'BS' ? r2(saldo) : r2(saldoUsd * tasa);
    const motivo = `Cierre por administración ${fecha}: saldo ajustado a cero (factura e notas de débito/crédito cobradas en su totalidad)`;

    console.log(`${numero} · ${cuenta.moneda} · saldo ${nf(saldo)} → ajuste de ${nf(saldoUsd)} (${nf(montoBs)} Bs) · estado ${cuenta.estado}`);

    if (!APLICAR) continue;

    const t = await sequelize.transaction();
    try {
      const cxc = await CuentaPorCobrar.findByPk(cuenta.id, { transaction: t, lock: t.LOCK.UPDATE });
      const v = await Venta.findByPk(venta.id, { transaction: t, lock: t.LOCK.UPDATE });
      if (!(Number(cxc.saldoPendiente) > 0.005)) { await t.rollback(); continue; }

      const saldoActual = Number(cxc.saldoPendiente) || 0;
      const tasaCuenta = Number(cxc.tasaCambio) || Number(v.tasaCambio) || 1;
      const importeUsd = cxc.moneda === 'BS' ? r2(saldoActual / tasaCuenta) : r2(saldoActual);
      const importeBs = cxc.moneda === 'BS' ? r2(saldoActual) : r2(importeUsd * tasaCuenta);

      await Abono.create({
        ventaId: v.id,
        fechaPago: fecha,
        metodoPago: 'Ajuste de saldo',
        referencia: 'Cierre administración',
        montoUsd: importeUsd,
        montoVes: importeBs,
        montoBs: importeBs,
        tasaBcvAplicada: tasaCuenta,
        tasaCambio: tasaCuenta,
        notas: motivo.slice(0, 250),
      }, { transaction: t });

      cxc.saldoPendiente = 0;
      cxc.estado = 'Pagado';
      cxc.observacion = [cxc.observacion, `[${motivo}]`].filter(Boolean).join(' ').slice(0, 500);
      await cxc.save({ transaction: t });

      v.statusPago = 'Pagado';
      await v.save({ transaction: t });

      await t.commit();
      console.log(`   ✔ ajuste registrado · cuenta ${cxc.id} pagada`);
    } catch (e) {
      if (!t.finished) await t.rollback();
      console.error(`   ✘ ${numero}: ${e.message}`);
    }
  }

  if (!APLICAR) console.log('\n(En seco: no se escribió nada. Repite con --aplicar para ejecutarlo.)');
  await sequelize.close();
})().catch((e) => { console.error('ERROR', e.message); process.exit(1); });
