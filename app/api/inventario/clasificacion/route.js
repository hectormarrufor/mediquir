import { NextResponse } from 'next/server';
import { Op, fn, col } from 'sequelize';
import { Categoria, Marca, GrupoEquivalencia, Producto, sequelize } from '@/models';
import { requerirStaff, puedeEditarInventario } from '../_lib';
import { cargarGrupos } from '../_grupos';

// Cuántos productos usan cada categoría / marca / grupo (una consulta agrupada por campo)
const conteo = async (Modelo, campo) => {
    const filas = await Modelo.findAll({
        attributes: [campo, [fn('COUNT', col('id')), 'n']],
        where: { [campo]: { [Op.ne]: null } },
        group: [campo],
        raw: true,
    });
    return new Map(filas.map((f) => [f[campo], Number(f.n)]));
};

// GET /api/inventario/clasificacion -> marcas, categorías y grupos de equivalencia con cuántos productos usan cada uno,
// para la pantalla "Marcas, categorías y grupos" (y si la persona puede modificarlos).
export async function GET() {
    try {
        const { sesion, error } = await requerirStaff();
        if (error) return error;

        const [categorias, marcas, grupos, porCategoria, porMarca, porGrupo, gruposPorCategoria, puedeEditar, diffsRows] = await Promise.all([
            Categoria.findAll({ attributes: ['id', 'nombre', 'descripcion'], order: [['nombre', 'ASC']], raw: true }),
            Marca.findAll({ attributes: ['id', 'nombre', 'imagen'], order: [['nombre', 'ASC']], raw: true }),
            GrupoEquivalencia.findAll({ attributes: ['id', 'nombre', 'imagen', 'stockMinimoGlobal', 'categoriaId'], order: [['nombre', 'ASC']], raw: true }),
            conteo(Producto, 'categoriaId'),
            conteo(Producto, 'marcaId'),
            conteo(Producto, 'grupoEquivalenciaId'),
            conteo(GrupoEquivalencia, 'categoriaId'),
            puedeEditarInventario(sesion),
            sequelize.query(
                `SELECT "grupoEquivalenciaId" AS id,
                        (MAX(COALESCE("precio6", 0)) - MIN(COALESCE("precio6", 0))) >= 0.001 AS "diffPrecio6",
                        (MAX(COALESCE("precio7", 0)) - MIN(COALESCE("precio7", 0))) >= 0.001 AS "diffPrecio7",
                        COUNT(DISTINCT COALESCE("porcentajeIva", 0)) > 1 AS "diffIva",
                        COUNT(DISTINCT COALESCE("presentacion", 'unidad')) > 1 AS "diffPresentacion",
                        COUNT(DISTINCT COALESCE("unidadesPorCaja", 0)) > 1 AS "diffCaja",
                        COUNT(DISTINCT COALESCE("unidadesPorBulto", 0)) > 1 AS "diffBulto"
                 FROM "Productos"
                 WHERE "grupoEquivalenciaId" IS NOT NULL
                   AND COALESCE("enFalla", false) = false
                   AND NOT ("inventarioAuditado" = true AND "stockAlmacen" <= 0)
                 GROUP BY "grupoEquivalenciaId"
                 HAVING COUNT(*) >= 2`,
                { type: sequelize.QueryTypes.SELECT }
            ),
        ]);

        const diffsMap = new Map(diffsRows.map((d) => {
            const precio6 = Boolean(d.diffPrecio6);
            const precio7 = Boolean(d.diffPrecio7);
            const iva = Boolean(d.diffIva);
            const presentacion = Boolean(d.diffPresentacion);
            const caja = Boolean(d.diffCaja);
            const bulto = Boolean(d.diffBulto);
            return [Number(d.id), {
                precio6,
                precio7,
                iva,
                presentacion,
                caja,
                bulto,
                bloqueaMediquirDecide: precio6 || iva || presentacion,
                alguna: precio6 || precio7 || iva || presentacion || caja || bulto,
            }];
        }));

        const gruposInfo = grupos.length ? await cargarGrupos(grupos.map((g) => g.id)) : new Map();
        const nombreCategoria = new Map(categorias.map((c) => [c.id, c.nombre]));
        return NextResponse.json({
            categorias: categorias.map((c) => ({ ...c, nProductos: porCategoria.get(c.id) || 0, nGrupos: gruposPorCategoria.get(c.id) || 0 })),
            marcas: marcas.map((m) => ({ ...m, nProductos: porMarca.get(m.id) || 0 })),
            grupos: grupos.map((g) => {
                const info = gruposInfo.get(g.id);
                return {
                    ...g,
                    categoria: nombreCategoria.get(g.categoriaId) || null,
                    nProductos: porGrupo.get(g.id) || 0,
                    stockTotal: info?.stockTotal ?? 0,
                    estadoAuditoria: info?.estadoAuditoria || 'pendiente',
                    parcial: Boolean(info?.parcial),
                    nAuditados: info?.nAuditados ?? 0,
                    nFalla: info?.nFalla ?? 0,
                    nPendientes: info?.nPendientes ?? 0,
                    diferencias: diffsMap.get(Number(g.id)) || {
                        precio6: false,
                        precio7: false,
                        iva: false,
                        presentacion: false,
                        caja: false,
                        bulto: false,
                        bloqueaMediquirDecide: false,
                        alguna: false,
                    },
                };
            }),
            permisos: { editar: puedeEditar },
        });
    } catch (err) {
        console.error('Error cargando marcas, categorías y grupos:', err);
        return NextResponse.json({ error: 'No se pudieron cargar las marcas, categorías y grupos' }, { status: 500 });
    }
}
