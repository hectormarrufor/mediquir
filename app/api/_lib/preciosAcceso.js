import { sequelize, CambioPrecio } from '@/models';
import { rolDe, tienePuestoAdmin } from '@/app/constants/roles';

// Personal con puesto de Administración puede cambiar precios desde el Consultor de precios.
export async function puedeCambiarPrecios(sesion) {
    if (!sesion || rolDe(sesion) !== 'admin') return false;
    if (tienePuestoAdmin(sesion)) return true;
    const [fila] = await sequelize.query(
        `SELECT 1 AS ok
         FROM "Usuarios" u
         JOIN "EmpleadoPuestos" ep ON ep."empleadoId" = u."empleadoId"
         JOIN "Puestos" p ON p.id = ep."puestoId"
         WHERE u.id = :id AND u."clienteId" IS NULL AND lower(trim(p.nombre)) = 'administrador'
         LIMIT 1`,
        { replacements: { id: Number(sesion.id) }, type: sequelize.QueryTypes.SELECT },
    ).catch(() => []);
    return Boolean(fila?.ok);
}

// El historial (y con él la reversión) necesita la tabla CambiosPrecio: sin ella no se ofrece cambiar precios (ver scripts/migraciones/cambios-precio.cjs)
let tablaLista = false;
export async function historialDisponible() {
    if (tablaLista) return true;
    try { await CambioPrecio.findOne({ attributes: ['id'] }); tablaLista = true; return true; } catch { return false; }
}
