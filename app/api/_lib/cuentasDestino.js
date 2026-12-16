// Catálogo editable de cuentas destino de pago (Banco de Venezuela, Provincial, Banesco, Mercantil, Zelle, Efectivo...)
// y esquema aditivo de transferencias multi-factura en CxC.
// Imports relativos con extensión (sin alias "@/") para poder probarlo con un script de Node.
import db from '../../../models/index.js';

const { sequelize } = db;

export const METODO_DESCUENTO = 'Descuento';
export const ES_NO_DINERO_RE = /retenci|nota de cr|descuento/i;

export const CUENTAS_INICIALES = [
    { nombre: 'Banco de Venezuela', banco: 'Banco de Venezuela (0102)', moneda: 'BS', tipo: 'TRANSFERENCIA', orden: 10 },
    { nombre: 'Banco Provincial', banco: 'Banco Provincial (0108)', moneda: 'BS', tipo: 'TRANSFERENCIA', orden: 20 },
    { nombre: 'Banesco', banco: 'Banesco (0134)', moneda: 'BS', tipo: 'TRANSFERENCIA', orden: 30 },
    { nombre: 'Banco Mercantil', banco: 'Banco Mercantil (0105)', moneda: 'BS', tipo: 'TRANSFERENCIA', orden: 40 },
    { nombre: 'Zelle', banco: 'Zelle', moneda: 'USD', tipo: 'ZELLE', orden: 50 },
    { nombre: 'Efectivo ($)', banco: 'Caja divisas', moneda: 'USD', tipo: 'EFECTIVO', orden: 60 },
    { nombre: 'Efectivo (Bs)', banco: 'Caja bolívares', moneda: 'BS', tipo: 'EFECTIVO', orden: 70 },
];

const TIPOS_VALIDOS = new Set(['TRANSFERENCIA', 'PAGO_MOVIL', 'ZELLE', 'EFECTIVO', 'OTRO']);
const MONEDAS_VALIDAS = new Set(['BS', 'USD']);

let esquemaPromesa = null;

/**
 * Asegura en caliente las tablas y columnas de cuentas destino y transferencias CxC.
 * Idempotente y cacheado por proceso (como asegurarColumnasDiferencial).
 */
export async function asegurarEsquemaTransferencias() {
    if (esquemaPromesa) return esquemaPromesa;
    esquemaPromesa = (async () => {
        await sequelize.query(`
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

        const [{ total }] = await sequelize.query(
            `SELECT COUNT(*)::int AS total FROM "CuentasDestinoPago"`,
            { type: sequelize.QueryTypes.SELECT },
        );
        if (total === 0) {
            for (const c of CUENTAS_INICIALES) {
                await sequelize.query(
                    `INSERT INTO "CuentasDestinoPago" (nombre, banco, moneda, tipo, orden)
                     VALUES (:nombre, :banco, :moneda, :tipo, :orden)
                     ON CONFLICT (nombre) DO NOTHING`,
                    { replacements: c },
                );
            }
        }

        await sequelize.query(`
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

        await sequelize.query(`CREATE INDEX IF NOT EXISTS idx_transferencias_cxc_cliente ON "TransferenciasCxc" ("clienteId", "fechaPago" DESC)`);
        await sequelize.query(`CREATE INDEX IF NOT EXISTS idx_transferencias_cxc_cuenta ON "TransferenciasCxc" ("cuentaDestinoId")`);

        await sequelize.query(`
            ALTER TABLE "Abonos"
            ADD COLUMN IF NOT EXISTS "cuentaDestinoId" INTEGER NULL REFERENCES "CuentasDestinoPago"(id) ON DELETE SET NULL,
            ADD COLUMN IF NOT EXISTS "cuentaDestinoNombre" VARCHAR(120) NULL,
            ADD COLUMN IF NOT EXISTS "transferenciaId" INTEGER NULL REFERENCES "TransferenciasCxc"(id) ON DELETE SET NULL
        `);
        await sequelize.query(`CREATE INDEX IF NOT EXISTS idx_abonos_transferencia ON "Abonos" ("transferenciaId")`);
        await sequelize.query(`CREATE INDEX IF NOT EXISTS idx_abonos_cuenta_destino ON "Abonos" ("cuentaDestinoId")`);

        await sequelize.query(`
            ALTER TABLE "MovimientosFinancieros"
            ADD COLUMN IF NOT EXISTS "cuentaDestinoId" INTEGER NULL,
            ADD COLUMN IF NOT EXISTS "cuentaDestinoNombre" VARCHAR(120) NULL
        `);
    })().catch((err) => {
        esquemaPromesa = null;
        throw err;
    });
    return esquemaPromesa;
}

export async function listarCuentasDestino({ incluirInactivas = false } = {}) {
    await asegurarEsquemaTransferencias();
    return sequelize.query(
        `SELECT id, nombre, banco, moneda, tipo, "numeroCuenta", titular, activo, orden
           FROM "CuentasDestinoPago"
          ${incluirInactivas ? '' : 'WHERE activo = TRUE'}
          ORDER BY activo DESC, orden ASC, nombre ASC`,
        { type: sequelize.QueryTypes.SELECT },
    );
}

export async function resolverCuentaDestino({ cuentaDestinoId = null, cuentaDestinoNombre = null, transaction = null } = {}) {
    await asegurarEsquemaTransferencias();
    const idNum = cuentaDestinoId ? Number(cuentaDestinoId) : null;
    if (idNum && Number.isInteger(idNum) && idNum > 0) {
        const [row] = await sequelize.query(
            `SELECT id, nombre, banco, moneda, tipo FROM "CuentasDestinoPago" WHERE id = :id LIMIT 1`,
            { replacements: { id: idNum }, type: sequelize.QueryTypes.SELECT, transaction },
        );
        if (row) return { id: row.id, nombre: row.nombre, banco: row.banco, moneda: row.moneda, tipo: row.tipo };
    }
    const nombreLimpio = String(cuentaDestinoNombre || '').trim().slice(0, 120);
    if (nombreLimpio) {
        return { id: null, nombre: nombreLimpio, banco: nombreLimpio, moneda: null, tipo: null };
    }
    return { id: null, nombre: null, banco: null, moneda: null, tipo: null };
}

export async function crearCuentaDestino({ nombre, banco = null, moneda = 'BS', tipo = 'TRANSFERENCIA', numeroCuenta = null, titular = null, orden = 100 }) {
    await asegurarEsquemaTransferencias();
    const nombreLimpio = String(nombre || '').trim().slice(0, 120);
    if (nombreLimpio.length < 2) throw Object.assign(new Error('Escribe el nombre de la cuenta destino (mínimo 2 caracteres)'), { status: 400 });
    const monedaVal = MONEDAS_VALIDAS.has(String(moneda || '').toUpperCase()) ? String(moneda).toUpperCase() : 'BS';
    const tipoVal = TIPOS_VALIDOS.has(String(tipo || '').toUpperCase()) ? String(tipo).toUpperCase() : 'TRANSFERENCIA';

    const [existente] = await sequelize.query(
        `SELECT id FROM "CuentasDestinoPago" WHERE LOWER(nombre) = LOWER(:nombre) LIMIT 1`,
        { replacements: { nombre: nombreLimpio }, type: sequelize.QueryTypes.SELECT },
    );
    if (existente) throw Object.assign(new Error(`Ya existe una cuenta llamada «${nombreLimpio}»`), { status: 409 });

    const [creada] = await sequelize.query(
        `INSERT INTO "CuentasDestinoPago" (nombre, banco, moneda, tipo, "numeroCuenta", titular, orden)
         VALUES (:nombre, :banco, :moneda, :tipo, :numeroCuenta, :titular, :orden)
         RETURNING id, nombre, banco, moneda, tipo, "numeroCuenta", titular, activo, orden`,
        {
            replacements: {
                nombre: nombreLimpio,
                banco: String(banco || '').trim().slice(0, 120) || null,
                moneda: monedaVal,
                tipo: tipoVal,
                numeroCuenta: String(numeroCuenta || '').trim().slice(0, 60) || null,
                titular: String(titular || '').trim().slice(0, 120) || null,
                orden: Number.isFinite(Number(orden)) ? Math.round(Number(orden)) : 100,
            },
            type: sequelize.QueryTypes.SELECT,
        },
    );
    return creada;
}

export async function actualizarCuentaDestino(id, campos = {}) {
    await asegurarEsquemaTransferencias();
    const idNum = Number(id);
    if (!Number.isInteger(idNum) || idNum <= 0) throw Object.assign(new Error('Cuenta destino inválida'), { status: 400 });

    const sets = [];
    const replacements = { id: idNum };

    if (Object.prototype.hasOwnProperty.call(campos, 'nombre')) {
        const nombreLimpio = String(campos.nombre || '').trim().slice(0, 120);
        if (nombreLimpio.length < 2) throw Object.assign(new Error('El nombre debe tener al menos 2 caracteres'), { status: 400 });
        const [dup] = await sequelize.query(
            `SELECT id FROM "CuentasDestinoPago" WHERE LOWER(nombre) = LOWER(:nombre) AND id <> :id LIMIT 1`,
            { replacements: { nombre: nombreLimpio, id: idNum }, type: sequelize.QueryTypes.SELECT },
        );
        if (dup) throw Object.assign(new Error(`Ya existe otra cuenta llamada «${nombreLimpio}»`), { status: 409 });
        sets.push('nombre = :nombre');
        replacements.nombre = nombreLimpio;
    }
    if (Object.prototype.hasOwnProperty.call(campos, 'banco')) {
        sets.push('banco = :banco');
        replacements.banco = String(campos.banco || '').trim().slice(0, 120) || null;
    }
    if (Object.prototype.hasOwnProperty.call(campos, 'moneda')) {
        const m = String(campos.moneda || '').toUpperCase();
        if (!MONEDAS_VALIDAS.has(m)) throw Object.assign(new Error('Moneda inválida (BS o USD)'), { status: 400 });
        sets.push('moneda = :moneda');
        replacements.moneda = m;
    }
    if (Object.prototype.hasOwnProperty.call(campos, 'tipo')) {
        const t = String(campos.tipo || '').toUpperCase();
        if (!TIPOS_VALIDOS.has(t)) throw Object.assign(new Error('Tipo de cuenta inválido'), { status: 400 });
        sets.push('tipo = :tipo');
        replacements.tipo = t;
    }
    if (Object.prototype.hasOwnProperty.call(campos, 'numeroCuenta')) {
        sets.push('"numeroCuenta" = :numeroCuenta');
        replacements.numeroCuenta = String(campos.numeroCuenta || '').trim().slice(0, 60) || null;
    }
    if (Object.prototype.hasOwnProperty.call(campos, 'titular')) {
        sets.push('titular = :titular');
        replacements.titular = String(campos.titular || '').trim().slice(0, 120) || null;
    }
    if (Object.prototype.hasOwnProperty.call(campos, 'activo')) {
        sets.push('activo = :activo');
        replacements.activo = Boolean(campos.activo);
    }
    if (Object.prototype.hasOwnProperty.call(campos, 'orden') && Number.isFinite(Number(campos.orden))) {
        sets.push('orden = :orden');
        replacements.orden = Math.round(Number(campos.orden));
    }

    if (!sets.length) throw Object.assign(new Error('No hay cambios para guardar'), { status: 400 });
    sets.push('"updatedAt" = NOW()');

    const [actualizada] = await sequelize.query(
        `UPDATE "CuentasDestinoPago" SET ${sets.join(', ')} WHERE id = :id
         RETURNING id, nombre, banco, moneda, tipo, "numeroCuenta", titular, activo, orden`,
        { replacements, type: sequelize.QueryTypes.SELECT },
    );
    if (!actualizada) throw Object.assign(new Error('Esa cuenta destino ya no existe'), { status: 404 });
    return actualizada;
}
