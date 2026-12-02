// Migración aditiva e idempotente: cantidad de bultos empacados en Ventas para etiqueta de envío.
// Ejecutar: node scripts/migraciones/venta-bultos-empaque.cjs
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env.local') });
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const { Client } = require('pg');

(async () => {
    const db = new Client({ connectionString: process.env.DB_URI, ssl: { rejectUnauthorized: false } });
    await db.connect();
    try {
        await db.query('BEGIN');
        await db.query(`ALTER TABLE "Ventas" ADD COLUMN IF NOT EXISTS "bultosEmpaque" integer NULL`);
        await db.query('COMMIT');
        console.log('Migración lista: Ventas.bultosEmpaque');
    } catch (e) {
        await db.query('ROLLBACK');
        console.error('Falló la migración venta-bultos-empaque:', e.message);
        process.exitCode = 1;
    } finally {
        await db.end();
    }
})();
