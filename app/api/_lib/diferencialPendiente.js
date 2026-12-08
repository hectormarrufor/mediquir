import db from '../../../models/index.js';

const { sequelize } = db;

let columnasAseguradas = false;

/**
 * Asegura en caliente las columnas de seguimiento de diferencial cambiario en "Ventas"
 * (idempotente y cacheado por proceso, igual que asegurarColumnasEmpaqueNotas).
 */
export async function asegurarColumnasDiferencial() {
    if (columnasAseguradas) return;
    await sequelize.query(`
        ALTER TABLE "Ventas"
        ADD COLUMN IF NOT EXISTS "diferencialPendiente" BOOLEAN NOT NULL DEFAULT FALSE,
        ADD COLUMN IF NOT EXISTS "diferencialMarcadoAt" TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS "diferencialTasaRef" NUMERIC(10, 2),
        ADD COLUMN IF NOT EXISTS "diferencialNota" TEXT
    `);
    columnasAseguradas = true;
}

/**
 * Marca o desmarca una factura como pendiente de pago de diferencial cambiario.
 */
export async function marcarDiferencialPendiente({ ventaId, pendiente, tasaRef = null, nota = null, transaction = null }) {
    await asegurarColumnasDiferencial();
    const flag = Boolean(pendiente);
    await sequelize.query(
        `UPDATE "Ventas"
            SET "diferencialPendiente" = :flag,
                "diferencialMarcadoAt" = CASE WHEN :flag THEN COALESCE("diferencialMarcadoAt", NOW()) ELSE NULL END,
                "diferencialTasaRef" = CASE WHEN :flag THEN COALESCE(:tasaRef, "diferencialTasaRef") ELSE NULL END,
                "diferencialNota" = CASE WHEN :flag THEN COALESCE(:nota, "diferencialNota") ELSE NULL END
          WHERE id = :ventaId`,
        {
            replacements: {
                ventaId,
                flag,
                tasaRef: tasaRef !== null && tasaRef !== undefined ? Number(tasaRef) : null,
                nota: nota ? String(nota).trim().slice(0, 500) : null,
            },
            transaction,
        }
    );
}
