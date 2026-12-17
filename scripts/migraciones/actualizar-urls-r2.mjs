import 'dotenv/config';
import db from '../../models/index.js';

const { sequelize } = db;
const NUEVA_BASE = (process.env.NEXT_PUBLIC_BLOB_BASE_URL || 'https://media.mediquir.com').replace(/\/+$/, '');
const PATRON_VIEJO = 'https://[^\\s"\'<>]*\\.public\\.blob\\.vercel-storage\\.com';

async function main() {
    const columnas = await sequelize.query(
        `SELECT table_name, column_name, data_type
         FROM information_schema.columns
         WHERE table_schema = 'public'
           AND data_type IN ('text', 'character varying', 'jsonb', 'json')`,
        { type: sequelize.QueryTypes.SELECT }
    );

    const t = await sequelize.transaction();
    let totalFilas = 0;

    try {
        for (const { table_name, column_name, data_type } of columnas) {
            const esJson = data_type === 'jsonb' || data_type === 'json';
            const expr = esJson ? `"${column_name}"::text` : `"${column_name}"`;
            const nuevoValor = esJson
                ? `regexp_replace(${expr}, :patron, :nuevaBase, 'g')::${data_type}`
                : `regexp_replace(${expr}, :patron, :nuevaBase, 'g')`;

            const [, meta] = await sequelize.query(
                `UPDATE "${table_name}"
                 SET "${column_name}" = ${nuevoValor}
                 WHERE ${expr} ~ :patron`,
                {
                    replacements: { patron: PATRON_VIEJO, nuevaBase: NUEVA_BASE },
                    transaction: t,
                }
            );

            const afectadas = meta?.rowCount || 0;
            if (afectadas > 0) {
                totalFilas += afectadas;
                console.log(`Actualizado ${table_name}.${column_name}: ${afectadas} fila(s)`);
            }
        }

        await t.commit();
        console.log(`Listo. Total de campos/filas actualizadas: ${totalFilas}`);
    } catch (e) {
        await t.rollback();
        throw e;
    } finally {
        await sequelize.close();
    }
}

main().catch((e) => {
    console.error('Error actualizando URLs:', e);
    process.exit(1);
});
