// Migración aditiva e idempotente:
//  - Catálogo editable de cuentas destino de pago ("CuentasDestinoPago") con precarga de bancos/medios comunes
//  - Cabecera de transferencias / lotes de pago multi-factura ("TransferenciasCxc")
//  - Columnas "cuentaDestinoId", "cuentaDestinoNombre" y "transferenciaId" en "Abonos"
//  - Columnas "cuentaDestinoId" y "cuentaDestinoNombre" en "MovimientosFinancieros"
// Ejecutar: node scripts/migraciones/cxc-abonos-multiples-y-cuentas.cjs
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env.local') });
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const { Client } = require('pg');

const CUENTAS_INICIALES = [
    { nombre: 'Banco de Venezuela', banco: 'Banco de Venezuela (0102)', moneda: 'BS', tipo: 'TRANSFERENCIA', orden: 10 },
    { nombre: 'Banco Provincial', banco: 'Banco Provincial (0108)', moneda: 'BS', tipo: 'TRANSFERENCIA', orden: 20 },
    { nombre: 'Banesco', banco: 'Banesco (0134)', moneda: 'BS', tipo: 'TRANSFERENCIA', orden: 30 },
    { nombre: 'Banco Mercantil', banco: 'Banco Mercantil (0105)', moneda: 'BS', tipo: 'TRANSFERENCIA', orden: 40 },
    { nombre: 'Zelle', banco: 'Zelle', moneda: 'USD', tipo: 'ZELLE', orden: 50 },
    { nombre: 'Efectivo ($)', banco: 'Caja divisas', moneda: 'USD', tipo: 'EFECTIVO', orden: 60 },
    { nombre: 'Efectivo (Bs)', banco: 'Caja bolívares', moneda: 'BS', tipo: 'EFECTIVO', orden: 70 },
];

(async () => {
    const db = new Client({ connectionString: process.env.DB_URI, ssl: { rejectUnauthorized: false } });
    await db.connect();
    try {
        await db.query('BEGIN');

        await db.query(`
            CREATE TABLE IF NOT EXISTS "CuentasDestinoPago" (
                id SERIAL PRIMARY KEY,
                nombre VARCHAR(120) NOT NULL UNIQUE,
                banco VARCHAR(120) NULL,
                moneda VARCHAR(6) NOT NULL DEFAULT 'BS',
                tipo VARCHAR(30) NOT NULL DEFAULT 'TRANSFERENCIA',
                "numeroCuenta" VARCHAR(60) NULL,
                titular VARCHAR(120) NULL,
                activo BOOLEAN NOT NULL DEFAULT TRUE,
                orden INTEGER NOT NULL DEFAULT 100,
                "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        `);

        for (const c of CUENTAS_INICIALES) {
            await db.query(
                `INSERT INTO "CuentasDestinoPago" (nombre, banco, moneda, tipo, orden)
                 VALUES ($1, $2, $3, $4, $5)
                 ON CONFLICT (nombre) DO NOTHING`,
                [c.nombre, c.banco, c.moneda, c.tipo, c.orden],
            );
        }

        await db.query(`
            CREATE TABLE IF NOT EXISTS "TransferenciasCxc" (
                id SERIAL PRIMARY KEY,
                "clienteId" INTEGER NOT NULL REFERENCES "Clientes"(id) ON DELETE RESTRICT,
                "fechaPago" DATE NOT NULL,
                moneda VARCHAR(6) NOT NULL DEFAULT 'USD',
                "montoOriginal" NUMERIC(14, 2) NOT NULL,
                "montoUsd" NUMERIC(12, 2) NOT NULL,
                "montoBs" NUMERIC(14, 2) NOT NULL,
                "tasaBcv" NUMERIC(12, 4) NOT NULL,
                "metodoPago" VARCHAR(60) NOT NULL,
                "cuentaDestinoId" INTEGER NULL REFERENCES "CuentasDestinoPago"(id) ON DELETE SET NULL,
                "cuentaDestinoNombre" VARCHAR(120) NULL,
                referencia VARCHAR(100) NULL,
                "modoFaltante" VARCHAR(20) NULL,
                "descuentoTotalUsd" NUMERIC(12, 2) NOT NULL DEFAULT 0,
                "retencionTotalUsd" NUMERIC(12, 2) NOT NULL DEFAULT 0,
                notas TEXT NULL,
                "creadoPorId" INTEGER NULL,
                "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        `);

        await db.query(`CREATE INDEX IF NOT EXISTS idx_transferencias_cxc_cliente ON "TransferenciasCxc" ("clienteId", "fechaPago" DESC)`);
        await db.query(`CREATE INDEX IF NOT EXISTS idx_transferencias_cxc_cuenta ON "TransferenciasCxc" ("cuentaDestinoId")`);

        await db.query(`
            ALTER TABLE "Abonos"
            ADD COLUMN IF NOT EXISTS "cuentaDestinoId" INTEGER NULL REFERENCES "CuentasDestinoPago"(id) ON DELETE SET NULL,
            ADD COLUMN IF NOT EXISTS "cuentaDestinoNombre" VARCHAR(120) NULL,
            ADD COLUMN IF NOT EXISTS "transferenciaId" INTEGER NULL REFERENCES "TransferenciasCxc"(id) ON DELETE SET NULL
        `);
        await db.query(`CREATE INDEX IF NOT EXISTS idx_abonos_transferencia ON "Abonos" ("transferenciaId")`);
        await db.query(`CREATE INDEX IF NOT EXISTS idx_abonos_cuenta_destino ON "Abonos" ("cuentaDestinoId")`);

        await db.query(`
            ALTER TABLE "MovimientosFinancieros"
            ADD COLUMN IF NOT EXISTS "cuentaDestinoId" INTEGER NULL,
            ADD COLUMN IF NOT EXISTS "cuentaDestinoNombre" VARCHAR(120) NULL
        `);

        await db.query('COMMIT');
        console.log('Migración lista: CuentasDestinoPago, TransferenciasCxc, columnas en Abonos y MovimientosFinancieros.');
    } catch (e) {
        await db.query('ROLLBACK');
        console.error('Falló la migración cxc-abonos-multiples-y-cuentas:', e.message);
        process.exitCode = 1;
    } finally {
        await db.end();
    }
})();
