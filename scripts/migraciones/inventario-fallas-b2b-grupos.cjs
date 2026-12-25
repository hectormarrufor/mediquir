// Migración aditiva e idempotente: sistema de fallas, auditoría progresiva (rojo/naranja/verde),
// tabla de historial AuditoriasInventario y soporte de grupos de equivalencia en B2B/empaque.
// Ejecutar: node scripts/migraciones/inventario-fallas-b2b-grupos.cjs
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env.local') });
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const { Client } = require('pg');

(async () => {
    const db = new Client({ connectionString: process.env.DB_URI, ssl: { rejectUnauthorized: false } });
    await db.connect();
    try {
        await db.query('BEGIN');

        // 1. Productos: control de fallas (confirmado en 0 / rojo)
        await db.query(`ALTER TABLE "Productos" ADD COLUMN IF NOT EXISTS "enFalla" boolean NOT NULL DEFAULT false`);
        await db.query(`ALTER TABLE "Productos" ADD COLUMN IF NOT EXISTS "fallaReportadaAt" timestamptz NULL`);
        await db.query(`ALTER TABLE "Productos" ADD COLUMN IF NOT EXISTS "fallaReportadaPorId" integer NULL`);

        // 2. VentaDetalles: soporte de pedidos por grupo ("cualquier marca")
        await db.query(`ALTER TABLE "VentaDetalles" ADD COLUMN IF NOT EXISTS "grupoEquivalenciaId" integer NULL`);
        await db.query(`ALTER TABLE "VentaDetalles" ADD COLUMN IF NOT EXISTS "cualquierMarca" boolean NOT NULL DEFAULT false`);

        // 3. VentaEmpaqueItems: registro de qué marca(s) se empacaron realmente en un renglón de grupo
        await db.query(`ALTER TABLE "VentaEmpaqueItems" ADD COLUMN IF NOT EXISTS "repartoMarcas" jsonb NULL`);

        // 4. Tabla de historial de auditorías y fallas
        await db.query(`
            CREATE TABLE IF NOT EXISTS "AuditoriasInventario" (
                "id" SERIAL PRIMARY KEY,
                "productoId" integer NOT NULL REFERENCES "Productos"("id") ON DELETE CASCADE,
                "grupoEquivalenciaId" integer NULL,
                "accion" varchar(32) NOT NULL,
                "stockAnterior" numeric(20,3) NOT NULL DEFAULT 0,
                "stockNuevo" numeric(20,3) NOT NULL DEFAULT 0,
                "auditadoAnterior" boolean NOT NULL DEFAULT false,
                "auditadoNuevo" boolean NOT NULL DEFAULT false,
                "enFallaAnterior" boolean NOT NULL DEFAULT false,
                "enFallaNuevo" boolean NOT NULL DEFAULT false,
                "usuarioId" integer NULL,
                "nota" text NULL,
                "createdAt" timestamptz NOT NULL DEFAULT NOW()
            )
        `);

        // 5. Índices para rendimiento en filtros de fallas, hoja e historial
        await db.query(`CREATE INDEX IF NOT EXISTS "idx_productos_en_falla" ON "Productos"("enFalla")`);
        await db.query(`CREATE INDEX IF NOT EXISTS "idx_auditorias_inv_producto" ON "AuditoriasInventario"("productoId", "createdAt" DESC)`);
        await db.query(`CREATE INDEX IF NOT EXISTS "idx_auditorias_inv_grupo" ON "AuditoriasInventario"("grupoEquivalenciaId", "createdAt" DESC)`);
        await db.query(`CREATE INDEX IF NOT EXISTS "idx_auditorias_inv_fecha" ON "AuditoriasInventario"("createdAt" DESC)`);

        await db.query('COMMIT');
        console.log('Migración lista: Productos (fallas), VentaDetalles (grupo/cualquierMarca), VentaEmpaqueItems (repartoMarcas) y AuditoriasInventario.');
    } catch (e) {
        await db.query('ROLLBACK');
        console.error('Falló la migración inventario-fallas-b2b-grupos:', e.message);
        process.exitCode = 1;
    } finally {
        await db.end();
    }
})();
