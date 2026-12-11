// Categorías de gasto para el Balance, hechas a partir del historial de compras y gastos.
//   · Agrega categorías que faltaban (comida, ferretería, equipos).
//   · Unifica la categoría duplicada "Gasto por Fletes" en "Fletes y transporte".
// Es aditiva y se puede ejecutar varias veces.
//   node scripts/migraciones/categorias-gastos.cjs            -> SIMULACIÓN (no escribe)
//   node scripts/migraciones/categorias-gastos.cjs --aplicar  -> aplica los cambios
const path = require('path');
const APLICAR = process.argv.includes('--aplicar');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const { Client } = require('pg');

const NUEVAS = ['Comida y bebida', 'Ferretería y herramientas', 'Equipos y tecnología'];
const ORIGEN = 'Gasto por Fletes';
const DESTINO = 'Fletes y transporte';

(async () => {
    const db = new Client({ connectionString: process.env.DB_URI, ssl: { rejectUnauthorized: false } });
    await db.connect();
    try {
        await db.query('BEGIN');
        const q = async (sql, p) => (await db.query(sql, p)).rows;

        const existentes = await q(`SELECT id, nombre FROM "CategoriasFinancieras" WHERE tipo = 'GASTO'`);
        const porNombre = new Map(existentes.map((c) => [c.nombre.toLowerCase(), c]));

        const faltantes = NUEVAS.filter((n) => !porNombre.has(n.toLowerCase()));
        console.log('Categorías nuevas a crear:', faltantes.length ? faltantes.join(', ') : '(ninguna)');
        for (const nombre of faltantes) {
            await q(`INSERT INTO "CategoriasFinancieras" (nombre, tipo) VALUES ($1::varchar, 'GASTO') RETURNING id`, [nombre]);
        }

        // Unificar la categoría duplicada de fletes
        const origen = porNombre.get(ORIGEN.toLowerCase());
        let destino = porNombre.get(DESTINO.toLowerCase());
        let movidos = 0;
        if (origen && origen.id !== destino?.id) {
            if (!destino) {
                await db.query(`UPDATE "CategoriasFinancieras" SET nombre = $1 WHERE id = $2`, [DESTINO, origen.id]);
                destino = { id: origen.id };
            } else {
                movidos = Number((await q(`SELECT COUNT(*)::int AS n FROM "MovimientosFinancieros" WHERE "categoriaId" = $1`, [origen.id]))[0].n);
                await db.query(`UPDATE "MovimientosFinancieros" SET "categoriaId" = $1 WHERE "categoriaId" = $2`, [destino.id, origen.id]);
                await db.query(`UPDATE "FacturasCompras" SET "categoriaGastoId" = $1 WHERE "categoriaGastoId" = $2`, [destino.id, origen.id]);
                await db.query(`DELETE FROM "CategoriasFinancieras" WHERE id = $1`, [origen.id]);
            }
        }
        console.log(`Fletes: ${movidos} movimiento(s) pasan de "${ORIGEN}" a "${DESTINO}"`);

        if (APLICAR) {
            await db.query('COMMIT');
            console.log('\nAplicado.');
        } else {
            await db.query('ROLLBACK');
            console.log('\nSimulación: no se escribió nada. Usa --aplicar para guardar.');
        }
    } catch (e) {
        await db.query('ROLLBACK').catch(() => {});
        console.error('Falló (se revirtió todo):', e.message);
        process.exitCode = 1;
    } finally {
        await db.end();
    }
})();
