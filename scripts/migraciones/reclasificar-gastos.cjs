// Reclasifica los gastos del periodo del Balance (desde 2026-11-01) con categorías útiles,
// a partir de lo que dice el historial: proveedor y descripción. Solo toca gastos (no compras de
// mercancía, que ya están en "Compras de Mercancía").
//   node scripts/migraciones/reclasificar-gastos.cjs            -> SIMULACIÓN (no escribe)
//   node scripts/migraciones/reclasificar-gastos.cjs --aplicar  -> aplica y guarda respaldo en datos/privado/
const fs = require('fs');
const path = require('path');
const APLICAR = process.argv.includes('--aplicar');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const { Client } = require('pg');

const DESDE = '2026-11-01';
const HOY = new Date().toISOString().slice(0, 10);

// El orden importa: la primera regla que coincida gana.
const REGLAS = [
    {
        destino: 'Fletes y transporte',
        proveedores: [/TEALCA/i, /ZOOM/i, /TRANSUAMINCA/i, /UNION LINEA ALBERTO ADRIANI/i, /JOSGAR/i, /MULTITIENDA FARMA SERVICIOS/i],
        palabras: [/flete/i, /terminal/i, /transporte/i, /delivery/i, /env[ií]o/i],
    },
    {
        destino: 'Comida y bebida',
        proveedores: [/KING HOUSE/i, /ASADEROS TORBES/i, /SUPER MARKET FAST FOOD/i, /PICATA GRILL/i, /PADOVANOS/i, /VIVERES DE CANDIDO/i],
        palabras: [/comida/i, /almuerzo/i, /supermercado/i],
    },
    {
        destino: 'Ferretería y herramientas',
        proveedores: [/FERRETERIA/i, /FREECOLORS/i],
        palabras: [/herramienta/i, /herraje/i, /pintura/i],
    },
    {
        destino: 'Equipos y tecnología',
        proveedores: [/SIMAX/i],
        palabras: [/monitor/i, /computador/i, /tecnolog/i],
    },
    {
        destino: 'Servicios (luz, agua, internet)',
        proveedores: [/COMERTEL/i],
        palabras: [/internet/i, /telefon/i, /luz/i, /agua/i],
    },
    {
        destino: 'Compras de Mercancía',
        proveedores: [/REDVITAL/i, /FARMATODO/i, /JORVAN/i],
        palabras: [/mercanc[ií]a/i, /sillas de ruedas/i],
    },
];
// Proveedores cuyo gasto no se puede deducir del historial: se mandan a "Otros gastos" para que se revisen a mano.
const REVISAR = [/ADORNOS Y CONFECCIONES CLARITA/i];

function clasificar(proveedor, descripcion) {
    const p = String(proveedor || '');
    const d = String(descripcion || '');
    if (REVISAR.some((r) => r.test(p))) return { destino: 'Otros gastos', revisar: true };
    for (const r of REGLAS) {
        if (r.proveedores.some((re) => re.test(p)) || r.palabras.some((re) => re.test(d))) return { destino: r.destino, revisar: false };
    }
    return null;
}

(async () => {
    const db = new Client({ connectionString: process.env.DB_URI, ssl: { rejectUnauthorized: false } });
    await db.connect();
    try {
        const cats = (await db.query(`SELECT id, nombre FROM "CategoriasFinancieras" WHERE tipo = 'GASTO'`)).rows;
        const idDe = new Map(cats.map((c) => [c.nombre, c.id]));
        const faltan = [...new Set([...REGLAS.map((r) => r.destino), 'Otros gastos'])].filter((n) => !idDe.has(n));
        if (faltan.length) throw new Error(`Faltan categorías: ${faltan.join(', ')}. Corre primero categorias-gastos.cjs`);

        const movs = (await db.query(`
            SELECT m.id, m.fecha::text AS fecha, m."categoriaId", COALESCE(c.nombre, '(sin categoría)') AS categoria,
                   m."montoUsd"::float AS usd, m.descripcion, m."facturaCompraId",
                   f."esGasto" AS es_gasto, f."numeroDocumento" AS doc, f."categoriaGastoId",
                   p.nombre AS proveedor
            FROM "MovimientosFinancieros" m
            LEFT JOIN "CategoriasFinancieras" c ON c.id = m."categoriaId"
            LEFT JOIN "FacturasCompras" f ON f.id = m."facturaCompraId"
            LEFT JOIN "Proveedores" p ON p.id = f."proveedorId"
            WHERE m.tipo = 'GASTO' AND m.fecha >= $1
            ORDER BY m.fecha, m.id`, [DESDE])).rows;

        const cambios = [];
        for (const m of movs) {
            // Solo gastos: las compras de mercancía ya están bien en su categoría.
            if (m.facturaCompraId && m.es_gasto !== true) continue;
            const r = clasificar(m.proveedor, m.descripcion);
            if (!r || r.destino === m.categoria) continue;
            cambios.push({ ...m, destino: r.destino, destinoId: idDe.get(r.destino), revisar: r.revisar });
        }

        console.log(`Gastos revisados desde ${DESDE}: ${movs.length}`);
        console.log(`Cambios propuestos: ${cambios.length}\n`);
        for (const c of cambios) {
            console.log(`${c.fecha}  ${String(c.proveedor || 'manual').slice(0, 38).padEnd(38)}  ${String(c.doc || '').padEnd(10)}  ${c.categoria} -> ${c.destino}${c.revisar ? '   (REVISAR)' : ''}   $${c.usd.toFixed(2)}`);
        }
        console.log(`\nResumen: ${cambios.filter((c) => c.revisar).length} para revisar a mano.`);

        if (!APLICAR) {
            console.log('\nSimulación: no se escribió nada. Usa --aplicar para guardar.');
            return;
        }
        if (!cambios.length) { console.log('\nNo hay nada que cambiar.'); return; }

        const dir = path.join(__dirname, 'datos', 'privado');
        fs.mkdirSync(dir, { recursive: true });
        const archivo = path.join(dir, `reclasificacion-gastos-${HOY}.json`);
        fs.writeFileSync(archivo, JSON.stringify(cambios.map((c) => ({
            movimientoId: c.id, fecha: c.fecha, proveedor: c.proveedor, doc: c.doc, montoUsd: c.usd,
            categoriaAntes: c.categoria, categoriaDespues: c.destino, categoriaAntesId: c.categoriaId, facturaCompraId: c.facturaCompraId,
        })), null, 1), 'utf8');
        console.log(`\nRespaldo: ${path.relative(process.cwd(), archivo)}`);

        await db.query('BEGIN');
        for (const c of cambios) {
            await db.query(`UPDATE "MovimientosFinancieros" SET "categoriaId" = $1, "updatedAt" = NOW() WHERE id = $2`, [c.destinoId, c.id]);
            if (c.facturaCompraId && c.es_gasto === true) {
                await db.query(`UPDATE "FacturasCompras" SET "categoriaGastoId" = $1, "updatedAt" = NOW() WHERE id = $2`, [c.destinoId, c.facturaCompraId]);
            }
        }
        await db.query('COMMIT');
        console.log(`Aplicado: ${cambios.length} movimientos.`);
    } catch (e) {
        await db.query('ROLLBACK').catch(() => {});
        console.error('Falló:', e.message);
        process.exitCode = 1;
    } finally {
        await db.end();
    }
})();
