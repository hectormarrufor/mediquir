// 2026-11-17: el «sin IVA» (baseUsd) de los abonos de las hojas de comisión salía igual al monto abonado. Se prorratea el IVA en cada abono según su factura:
//   razón = base sin IVA de la factura / lo que el cliente paga en dinero (monto de la factura − IVA retenido, si lo hay; tope 1)
//   base del abono = monto abonado × razón · comisión del abono = base × % del abono (el suyo; si no tiene, el de la factura)
// Cuando los abonos ya cubren todo lo que el cliente paga, el último absorbe el redondeo para que la suma de las bases sea EXACTAMENTE la de la factura:
// así, al pagar todo, el vendedor acumula solo la comisión del monto sin IVA.
// No toca: las comisiones ya PAGADAS (solo las informa si cambiarían), las notas de crédito, ni las facturas sin base o sin monto.
//   node scripts/migraciones/comisiones-prorratear-iva.cjs            -> simulación (no guarda nada)
//   node scripts/migraciones/comisiones-prorratear-iva.cjs --aplicar  -> guarda y deja un respaldo de las filas cambiadas en scripts/migraciones/datos/
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const APLICAR = process.argv.includes('--aplicar');
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const dif = (a, b) => Math.abs(Number(a ?? 0) - Number(b ?? 0)) > 0.004;

(async () => {
    const db = new Client({ connectionString: process.env.DB_URI, ssl: { rejectUnauthorized: false } });
    await db.connect();
    try {
        await db.query('BEGIN');
        const padres = (await db.query(
            `SELECT id, "vendedorId", "ventaId", "documentoTexto", "montoUsd"::float AS monto, "baseUsd"::float AS base, porcentaje::float AS pct, "comisionUsd"::float AS comision
               FROM "ComisionesVenta" WHERE concepto = 'FACTURA' AND "montoUsd" > 0 AND "baseUsd" IS NOT NULL ORDER BY "vendedorId", id`,
        )).rows;
        const cambios = []; // { id, antes, despues }
        const informe = [];
        let sinAbonos = 0, iguales = 0, pagadasQueCambiarian = 0, pagadoDeMas = 0;
        for (const p of padres) {
            const abonos = (await db.query(
                `SELECT id, fecha::text AS fecha, "montoUsd"::float AS monto, "baseUsd"::float AS base, porcentaje::float AS pct, "comisionUsd"::float AS comision, "estatusComision" AS estatus
                   FROM "ComisionesVenta" WHERE concepto = 'ABONO' AND "vendedorId" = $1 AND ("ventaId" = $2 OR "documentoTexto" = $3) AND "montoUsd" IS NOT NULL ORDER BY fecha, id`,
                [p.vendedorId, p.ventaId, p.documentoTexto],
            )).rows;
            if (!abonos.length) { sinAbonos++; continue; }
            const retenido = p.ventaId ? Number((await db.query(`SELECT COALESCE(SUM("montoUsd"), 0) AS s FROM "Abonos" WHERE "ventaId" = $1 AND "metodoPago" = 'Retención IVA'`, [p.ventaId])).rows[0].s) : 0;
            const aCobrar = p.monto - retenido;
            if (!(aCobrar > 0.01)) continue;
            const razon = Math.min(1, p.base / aCobrar);
            let acumuladoMonto = 0, acumuladoBase = 0;
            const lineas = [];
            abonos.forEach((a, i) => {
                const importe = Math.abs(a.monto);
                acumuladoMonto += importe;
                let base = r2(importe * razon);
                // el último abono que completa lo que paga el cliente absorbe el redondeo
                if (acumuladoMonto >= aCobrar - 0.01 && i === abonos.length - 1) base = Math.max(0, r2(p.base - acumuladoBase));
                acumuladoBase += base;
                const pct = a.pct !== null && a.pct !== undefined ? a.pct : p.pct;
                const comision = pct !== null && pct !== undefined ? r2((base * pct) / 100) : a.comision;
                lineas.push({ a, base, comision, pct });
            });
            const filas = lineas.filter((l) => dif(l.a.base, l.base) || dif(l.a.comision, l.comision));
            if (!filas.length) { iguales++; continue; }
            informe.push({ factura: p.documentoTexto, monto: p.monto, base: p.base, retenido, razon: r2(razon * 10000) / 10000, filas });
            for (const l of filas) {
                if (l.a.estatus === 'PAGADA') { pagadasQueCambiarian++; pagadoDeMas += Number(l.a.comision || 0) - Number(l.comision || 0); continue; } // lo ya pagado al vendedor no se toca
                cambios.push({ id: l.a.id, antes: { baseUsd: l.a.base, comisionUsd: l.a.comision }, despues: { baseUsd: l.base, comisionUsd: l.comision } });
            }
        }
        for (const x of cambios) await db.query(`UPDATE "ComisionesVenta" SET "baseUsd" = $2, "comisionUsd" = $3, "updatedAt" = now() WHERE id = $1`, [x.id, x.despues.baseUsd, x.despues.comisionUsd]);

        for (const f of informe) {
            console.log(`\nFactura ${f.factura}: monto ${f.monto} · sin IVA ${f.base}${f.retenido ? ` · IVA retenido ${f.retenido}` : ''} · razón ${f.razon}`);
            for (const l of f.filas) console.log(`   abono ${l.a.fecha} ${Math.abs(l.a.monto)}: sin IVA ${l.a.base} → ${l.base} · comisión ${l.a.comision} → ${l.comision}${l.a.estatus === 'PAGADA' ? '  (YA PAGADA: no se toca)' : ''}`);
        }
        const antes = r2(cambios.reduce((t, x) => t + Number(x.antes.comisionUsd || 0), 0));
        const despues = r2(cambios.reduce((t, x) => t + Number(x.despues.comisionUsd || 0), 0));
        console.log(`\nFacturas con abonos: ${padres.length - sinAbonos} · ya correctas: ${iguales} · a corregir: ${informe.length}`);
        console.log(`Abonos por corregir: ${cambios.length} · comisión de esos abonos: ${antes} → ${despues} (${r2(despues - antes)})`);
        if (pagadasQueCambiarian) console.log(`⚠️ ${pagadasQueCambiarian} abono(s) YA PAGADOS al vendedor tendrían otro valor; no se tocan (revisar a mano). Lo ya pagado de más por esos abonos: ${r2(pagadoDeMas)}.`);

        if (APLICAR && cambios.length) {
            const carpeta = path.join(__dirname, 'datos');
            fs.mkdirSync(carpeta, { recursive: true });
            const archivo = path.join(carpeta, `comisiones-prorrateo-iva-respaldo-${new Date().toISOString().slice(0, 10)}.json`);
            fs.writeFileSync(archivo, JSON.stringify(cambios, null, 2));
            console.log(`Respaldo de lo anterior: ${archivo}`);
        }
        if (APLICAR) { await db.query('COMMIT'); console.log('✅ CAMBIOS GUARDADOS'); } else { await db.query('ROLLBACK'); console.log('🧪 SIMULACIÓN (no se guardó nada): para aplicar, --aplicar'); }
    } catch (e) { await db.query('ROLLBACK').catch(() => {}); console.error('❌', e.message); process.exitCode = 1; } finally { await db.end(); }
})();
