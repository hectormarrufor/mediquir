// 2026-12-01: Crea índices CONCURRENTLY en tablas calientes para eliminar seq_scan y evitar colas en el pool de Aiven.
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { Client } = require('pg');

const INDICES = [
    ['idx_cxc_venta_id', 'CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_cxc_venta_id ON "CuentasPorCobrar" ("ventaId")'],
    ['idx_cxc_cliente_estado', 'CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_cxc_cliente_estado ON "CuentasPorCobrar" ("clienteId", estado)'],
    ['idx_cxc_estado_vence', 'CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_cxc_estado_vence ON "CuentasPorCobrar" (estado, "fechaVencimiento")'],
    ['idx_venta_detalles_venta_id', 'CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_venta_detalles_venta_id ON "VentaDetalles" ("ventaId")'],
    ['idx_venta_detalles_producto_id', 'CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_venta_detalles_producto_id ON "VentaDetalles" ("productoId")'],
    ['idx_abonos_venta_id', 'CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_abonos_venta_id ON "Abonos" ("ventaId")'],
    ['idx_abonos_fecha_pago', 'CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_abonos_fecha_pago ON "Abonos" ("fechaPago" DESC)'],
    ['idx_notificaciones_created_at', 'CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_notificaciones_created_at ON "Notificaciones" ("createdAt" DESC)'],
    ['idx_notificaciones_usuario_created', 'CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_notificaciones_usuario_created ON "Notificaciones" ("usuarioId", "createdAt" DESC)'],
    ['idx_mov_fin_venta_id', 'CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_mov_fin_venta_id ON "MovimientosFinancieros" ("ventaId")'],
    ['idx_mov_fin_abono_id', 'CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_mov_fin_abono_id ON "MovimientosFinancieros" ("abonoId")'],
    ['idx_mov_fin_fecha', 'CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_mov_fin_fecha ON "MovimientosFinancieros" (fecha DESC)'],
    ['idx_salidas_inv_venta_id', 'CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_salidas_inv_venta_id ON "SalidasInventario" (venta_id)'],
    ['idx_salidas_inv_producto_id', 'CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_salidas_inv_producto_id ON "SalidasInventario" (producto_id)'],
];

(async () => {
    const db = new Client({ connectionString: process.env.DB_URI, ssl: { rejectUnauthorized: false } });
    await db.connect();

    try {
        for (const [nombre, sql] of INDICES) {
            await db.query(sql);
            console.log(`OK: ${nombre}`);
        }
        await db.query('ANALYZE "CuentasPorCobrar", "VentaDetalles", "Abonos", "Notificaciones", "MovimientosFinancieros", "SalidasInventario"');
        console.log('ANALYZE completado en las 6 tablas.');
    } finally {
        await db.end();
    }
})().catch((err) => {
    console.error('Error creando índices:', err);
    process.exit(1);
});
