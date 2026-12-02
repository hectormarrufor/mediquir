// Corrección puntual e idempotente: factura de compra 24169 (WORLD SUPPLY 10-10, C.A)
// Registrada por error con moneda = 'USD' cuando los montos venían en bolívares (tasa 930 Bs/$).
// Ajusta:
//   - "FacturasCompras" (9a00918a-398b-49bb-b098-a65911e7a51c): moneda -> 'BS'
//   - "EntradasInventario" (id 151): costo_unitario 489.3676 -> 489.3676 / 930 = 0.52620172
//   - "Productos" (id 65): costoUsd 479.78980 -> ((10 * 0.90) + (500 * 489.3676 / 930)) / 510 = 0.53353
//   - "MovimientosFinancieros" (id 33611): montoUsd -> 263.10, montoVes -> 244683.80
// Ejecutar: node scripts/migraciones/corregir-compra-24169.cjs
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env.local') });
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const { Client } = require('pg');

const FACTURA_ID = '9a00918a-398b-49bb-b098-a65911e7a51c';
const ENTRADA_ID = 151;
const PRODUCTO_ID = 65;
const MOVIMIENTO_ID = 33611;

(async () => {
    const db = new Client({ connectionString: process.env.DB_URI, ssl: { rejectUnauthorized: false } });
    await db.connect();
    try {
        await db.query('BEGIN');

        const { rows: [factura] } = await db.query(
            `SELECT id, "numeroDocumento", moneda, "tasaCambio", subtotal, "totalFinal"
             FROM "FacturasCompras" WHERE id = $1 FOR UPDATE`,
            [FACTURA_ID]
        );
        if (!factura) {
            throw new Error(`No se encontró la factura ${FACTURA_ID}`);
        }

        const { rows: [entrada] } = await db.query(
            `SELECT id, cantidad, costo_unitario AS "costoUnitario" FROM "EntradasInventario" WHERE id = $1 FOR UPDATE`,
            [ENTRADA_ID]
        );
        const { rows: [producto] } = await db.query(
            `SELECT id, nombre, "stockAlmacen", "costoUsd" FROM "Productos" WHERE id = $1 FOR UPDATE`,
            [PRODUCTO_ID]
        );
        const { rows: [mov] } = await db.query(
            `SELECT id, "montoUsd", "montoVes", "tasaBcvAplicada", referencia FROM "MovimientosFinancieros" WHERE id = $1 FOR UPDATE`,
            [MOVIMIENTO_ID]
        );

        console.log('ANTES:', { factura, entrada, producto, mov });

        if (factura.moneda === 'BS') {
            await db.query('ROLLBACK');
            console.log('La factura 24169 ya estaba corregida a moneda = BS. No se realizaron cambios.');
            return;
        }

        if (!producto || Math.abs(Number(producto.costoUsd) - 479.7898) > 1 || Number(producto.stockAlmacen) !== 510) {
            throw new Error(`Estado inesperado del producto 65: stock=${producto?.stockAlmacen}, costoUsd=${producto?.costoUsd}`);
        }

        const tasa = Number(factura.tasaCambio) || 930;
        const costoUnitNuevo = Number((489.3676 / tasa).toFixed(8)); // 0.52620172
        const costoProductoNuevo = Number((((10 * 0.90) + (500 * (489.3676 / tasa))) / 510).toFixed(5)); // 0.53353
        const montoVesNuevo = Number((244683.80).toFixed(2));
        const montoUsdNuevo = Number((244683.80 / tasa).toFixed(2)); // 263.10

        await db.query(
            `UPDATE "FacturasCompras" SET moneda = 'BS', "updatedAt" = NOW() WHERE id = $1`,
            [FACTURA_ID]
        );
        await db.query(
            `UPDATE "EntradasInventario" SET costo_unitario = $1, updated_at = NOW() WHERE id = $2`,
            [costoUnitNuevo, ENTRADA_ID]
        );
        await db.query(
            `UPDATE "Productos" SET "costoUsd" = $1, "updatedAt" = NOW() WHERE id = $2`,
            [costoProductoNuevo, PRODUCTO_ID]
        );
        await db.query(
            `UPDATE "MovimientosFinancieros" SET "montoUsd" = $1, "montoVes" = $2, "tasaBcvAplicada" = $3, "updatedAt" = NOW() WHERE id = $4`,
            [montoUsdNuevo, montoVesNuevo, tasa, MOVIMIENTO_ID]
        );

        const { rows: [facturaDesp] } = await db.query(
            `SELECT id, "numeroDocumento", moneda, "tasaCambio", subtotal, "totalFinal" FROM "FacturasCompras" WHERE id = $1`,
            [FACTURA_ID]
        );
        const { rows: [entradaDesp] } = await db.query(
            `SELECT id, cantidad, costo_unitario AS "costoUnitario" FROM "EntradasInventario" WHERE id = $1`,
            [ENTRADA_ID]
        );
        const { rows: [productoDesp] } = await db.query(
            `SELECT id, nombre, "stockAlmacen", "costoUsd" FROM "Productos" WHERE id = $1`,
            [PRODUCTO_ID]
        );
        const { rows: [movDesp] } = await db.query(
            `SELECT id, "montoUsd", "montoVes", "tasaBcvAplicada", referencia FROM "MovimientosFinancieros" WHERE id = $1`,
            [MOVIMIENTO_ID]
        );

        await db.query('COMMIT');
        console.log('DESPUES:', {
            factura: facturaDesp,
            entrada: entradaDesp,
            producto: productoDesp,
            mov: movDesp,
        });
    } catch (e) {
        await db.query('ROLLBACK');
        console.error('Error corrigiendo compra 24169:', e.message);
        process.exitCode = 1;
    } finally {
        await db.end();
    }
})();
