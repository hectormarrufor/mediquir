// 2026-12-01: Revierte la transferencia ref. 4433 ($600.00) y las 3 retenciones de IVA erróneas
// declaradas sobre las facturas F-146337, F-146338 y F-146339 de FARMACIA FARMACLICK, C.A (clienteId = 885).
// Uso:
//   node scripts/migraciones/revertir-farmaclick-ref4433.cjs           -> simulación (rollback)
//   node scripts/migraciones/revertir-farmaclick-ref4433.cjs --aplicar -> ejecuta y confirma en BD
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { Client } = require('pg');

const APLICAR = process.argv.includes('--aplicar');

const VENTAS_IDS = [
    '2b5d9c0f-6375-45ca-a7dc-5b71ba091722', // F-146337
    '28bf25f0-8880-4389-9511-398337bd6aff', // F-146338
    '693315e0-c854-4186-9bd3-0bac54b5bf3b', // F-146339
];
const ABONOS_TRANSFERENCIA_IDS = [850, 852, 854, 855];
const ABONOS_TODOS_REVERTIR_IDS = [849, 850, 851, 852, 853, 854, 855];
const RETENCIONES_IDS = [8282, 8283, 8284];
const COMISIONES_ABONO_IDS = [1168, 1169];
const RECIBOS_IDS = [48, 49, 50, 51];

(async () => {
    const db = new Client({ connectionString: process.env.DB_URI, ssl: { rejectUnauthorized: false } });
    await db.connect();

    try {
        await db.query('BEGIN');

        // 1. Verificar que ninguna comisión a borrar esté PAGADA
        const comisiones = (await db.query(
            `SELECT id, concepto, "documentoTexto", "comisionUsd"::float AS comision, "estatusComision", observacion
               FROM "ComisionesVenta"
              WHERE id = ANY($1::int[])`,
            [COMISIONES_ABONO_IDS],
        )).rows;
        for (const c of comisiones) {
            if (c.estatusComision === 'PAGADA') {
                throw new Error(`La comisión ${c.id} (${c.documentoTexto}) ya está PAGADA; no se puede revertir automáticamente.`);
            }
        }
        console.log('Comisiones ABONO a eliminar:', comisiones.length, comisiones);

        // 2. Verificar abonos y retenciones presentes antes de borrar
        const abonosPrev = (await db.query(
            `SELECT id, "ventaId", "metodoPago", referencia, "montoUsd"::float AS "montoUsd", "montoVes"::float AS "montoVes"
               FROM "Abonos"
              WHERE id = ANY($1::int[]) AND "ventaId" = ANY($2::uuid[])`,
            [ABONOS_TODOS_REVERTIR_IDS, VENTAS_IDS],
        )).rows;
        console.log('Abonos a eliminar (retenciones + ref 4433):', abonosPrev.length);

        // 3. Eliminar MovimientosFinancieros asociados a los abonos de la transferencia 4433
        const delMovs = await db.query(
            `DELETE FROM "MovimientosFinancieros" WHERE "abonoId" = ANY($1::int[]) RETURNING id, tipo, "abonoId", "montoUsd"::float AS "montoUsd"`,
            [ABONOS_TRANSFERENCIA_IDS],
        );
        console.log('MovimientosFinancieros eliminados:', delMovs.rowCount);

        // 4. Eliminar RetencionesIva erróneas
        const delRets = await db.query(
            `DELETE FROM "RetencionesIva" WHERE id = ANY($1::int[]) AND "ventaId" = ANY($2::uuid[]) RETURNING id, "facturaAfectada", "ivaRetenido"::float AS "ivaRetenido"`,
            [RETENCIONES_IDS, VENTAS_IDS],
        );
        console.log('RetencionesIva eliminadas:', delRets.rowCount);

        // 5. Eliminar ComisionesVenta ABONO generadas por la transferencia 4433
        const delCom = await db.query(
            `DELETE FROM "ComisionesVenta" WHERE id = ANY($1::int[]) AND concepto = 'ABONO' AND "estatusComision" <> 'PAGADA' RETURNING id, "documentoTexto", "comisionUsd"::float AS "comisionUsd"`,
            [COMISIONES_ABONO_IDS],
        );
        console.log('ComisionesVenta (ABONO) eliminadas:', delCom.rowCount);

        // 6. Eliminar Abonos (retenciones + transferencia 4433); conservar abono 498 (Nota de crédito $3.05 de F-146337)
        const delAbonos = await db.query(
            `DELETE FROM "Abonos" WHERE id = ANY($1::int[]) AND "ventaId" = ANY($2::uuid[]) RETURNING id, "metodoPago", referencia, "montoUsd"::float AS "montoUsd"`,
            [ABONOS_TODOS_REVERTIR_IDS, VENTAS_IDS],
        );
        console.log('Abonos eliminados:', delAbonos.rowCount);

        // 7. Anular recibos de referencia 4433 (no eliminar para preservar correlativo)
        const updRecibos = await db.query(
            `UPDATE "Recibos" SET anulado = true WHERE id = ANY($1::int[]) AND referencia = '4433' AND anulado = false RETURNING id, numero, referencia, anulado`,
            [RECIBOS_IDS],
        );
        console.log('Recibos marcados como anulados:', updRecibos.rowCount);

        // 8. Recalcular CuentasPorCobrar y Ventas.statusPago usando la misma regla de recalcularCobro()
        for (const ventaId of VENTAS_IDS) {
            const venta = (await db.query(
                `SELECT id, "numeroDocumento", moneda, "totalFinal"::float AS "totalFinal", "tasaCambio"::float AS "tasaCambio", "statusPago"
                   FROM "Ventas" WHERE id = $1`,
                [ventaId],
            )).rows[0];
            const abonosRest = (await db.query(
                `SELECT "montoUsd"::float AS "montoUsd", "montoVes"::float AS "montoVes" FROM "Abonos" WHERE "ventaId" = $1`,
                [ventaId],
            )).rows;
            const cxc = (await db.query(
                `SELECT id, moneda, "montoTotal"::float AS "montoTotal", "tasaCambio"::float AS "tasaCambio", "notaId"
                   FROM "CuentasPorCobrar" WHERE "ventaId" = $1`,
                [ventaId],
            )).rows[0];

            const abonadoUsd = abonosRest.reduce((a, x) => a + Number(x.montoUsd), 0);
            let pagada = false;

            if (cxc && !cxc.notaId) {
                const abonado = cxc.moneda === 'USD'
                    ? abonadoUsd
                    : abonosRest.reduce((a, x) => a + Number(x.montoVes), 0);
                const pendiente = Math.max(0, Number((Number(cxc.montoTotal) - abonado).toFixed(2)));
                const tasaCuenta = Number(cxc.tasaCambio) || Number(venta.tasaCambio) || 1;
                const saldoUsd = cxc.moneda === 'BS' ? pendiente / tasaCuenta : pendiente;
                const nuevoSaldo = saldoUsd <= 0.005 ? 0 : pendiente;
                const nuevoEstado = saldoUsd <= 0.005 ? 'Pagado' : 'Pendiente';

                await db.query(
                    `UPDATE "CuentasPorCobrar" SET "saldoPendiente" = $1, estado = $2, "updatedAt" = NOW() WHERE id = $3`,
                    [nuevoSaldo, nuevoEstado, cxc.id],
                );
                pagada = nuevoEstado === 'Pagado';
                console.log(`Factura ${venta.numeroDocumento}: cxcId=${cxc.id} (${cxc.moneda}) montoTotal=${cxc.montoTotal} -> saldoPendiente=${nuevoSaldo}, estado=${nuevoEstado}`);
            }

            const nuevoStatusPago = pagada ? 'Pagado' : 'Pendiente';
            await db.query(
                `UPDATE "Ventas" SET "statusPago" = $1, "updatedAt" = NOW() WHERE id = $2`,
                [nuevoStatusPago, ventaId],
            );
        }

        if (APLICAR) {
            await db.query('COMMIT');
            console.log('COMMIT aplicado correctamente.');
        } else {
            await db.query('ROLLBACK');
            console.log('Simulación terminada (ROLLBACK). Ejecuta con --aplicar para guardar.');
        }
    } catch (err) {
        await db.query('ROLLBACK');
        console.error('Error, ROLLBACK aplicado:', err);
        process.exitCode = 1;
    } finally {
        await db.end();
    }
})();
