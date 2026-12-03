// Ayudas del módulo de tareas (servidor). Todo se decide con la SESIÓN: antes el navegador mandaba su userId y si era "presidencia",
// así que cualquiera podía ver todas las tareas o modificar/borrar las de otros.
import { NextResponse } from 'next/server';
import { Op } from 'sequelize';
import db from '@/models';
import { getSesion } from '../notificaciones/_lib';
import { rolDe } from '@/app/constants/roles';
import { ABIERTA, esFechaIsoValida } from '@/app/constants/tareas';

const { Tarea, User, Empleado, Puesto, Departamento, MenuPermission, TareaComentario, sequelize } = db;

const minus = (t) => String(t ?? '').trim().toLowerCase();

export class ErrorTarea extends Error {
    constructor(mensaje, status = 400) { super(mensaje); this.status = status; }
}

export function parsearIdPositivo(valor) {
    const n = Number(valor);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
}

// Solo personal interno (los clientes del portal no tienen tareas)
export async function requerirPersonal() {
    const sesion = await getSesion();
    if (!sesion) return { error: NextResponse.json({ error: 'No autorizado' }, { status: 401 }) };
    if (sesion.clienteId) return { error: NextResponse.json({ error: 'Acceso restringido al personal' }, { status: 403 }) };
    return { sesion, ctx: await contextoDe(sesion) };
}

// Quién es quien llama y qué puede: administración/presidencia lo ve y hace todo; quien tiene permiso de asignar (configurable por puesto,
// departamento o usuario en el engranaje del panel) puede encargar tareas; todos pueden crear tareas para sí mismos.
export async function contextoDe(sesion) {
    const userId = Number(sesion.id);
    const puestos = (sesion.puestos || []).map((p) => minus(p?.nombre ?? p)).filter(Boolean);
    const departamentos = (sesion.departamentos || []).map((d) => minus(d?.nombre ?? d)).filter(Boolean);
    const puedeConfigurarPermisos = rolDe(sesion) === 'admin';
    const esAdmin = puedeConfigurarPermisos || userId === 1 || puestos.some((p) => p.includes('presidente')) || departamentos.some((d) => d.includes('presidencia'));

    let puedeAsignar = esAdmin;
    if (!puedeAsignar) {
        const cfg = await MenuPermission.findOne({ where: { href: 'config:asignar-tareas' } });
        const deps = (cfg?.allowedDepartments || []).map(minus).filter(Boolean);
        const pos = (cfg?.allowedPositions || []).map(minus).filter(Boolean);
        const users = (cfg?.allowedUsers || []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
        puedeAsignar = users.includes(userId)
            || deps.some((d) => departamentos.some((x) => x.includes(d)))
            || pos.some((p) => puestos.some((x) => x.includes(p)));
    }
    return {
        userId, esAdmin, puedeAsignar, puedeConfigurarPermisos,
        nombre: [sesion.nombre, sesion.apellido].filter(Boolean).join(' ') || 'Alguien',
        departamentos: (sesion.departamentos || []).map((d) => d?.nombre ?? d).filter(Boolean),
    };
}

export const nombreDeUsuario = (u) => (u?.empleado ? `${u.empleado.nombre} ${u.empleado.apellido}`.trim() : (u?.user || 'Usuario'));

// A quién puede encargarle tareas quien llama: administración a todo el personal activo (y admins sin ficha de empleado); los demás, a su propio departamento
export async function asignablesDe(ctx) {
    if (!ctx.puedeAsignar) return [];
    const empleados = await Empleado.findAll({
        where: { estado: 'Activo' },
        attributes: ['id', 'nombre', 'apellido'],
        include: [
            { model: User, as: 'usuario', required: true, where: { clienteId: null }, attributes: ['id'] },
            { model: Puesto, as: 'puestos', attributes: ['nombre'], include: [{ model: Departamento, as: 'departamento', attributes: ['nombre'] }] },
        ],
    });
    const misDeps = ctx.departamentos.map(minus);
    const lista = empleados
        .filter((e) => ctx.esAdmin || e.usuario.id === ctx.userId || (e.puestos || []).some((p) => misDeps.includes(minus(p.departamento?.nombre))))
        .map((e) => ({ id: e.usuario.id, nombre: `${e.nombre} ${e.apellido}`.trim(), puestos: (e.puestos || []).map((p) => p.nombre).join(', ') || 'General' }));

    if (ctx.esAdmin) {
        const existentes = new Set(lista.map((p) => p.id));
        const adminsSinFicha = await User.findAll({
            where: { isAdmin: true, empleadoId: null, clienteId: null },
            attributes: ['id', 'user'],
        });
        for (const u of adminsSinFicha) {
            if (!existentes.has(u.id)) {
                lista.push({ id: u.id, nombre: u.user || 'Admin', puestos: 'Administración' });
            }
        }
    }

    return lista.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}

// Valida si el usuario `ctx` puede asignar una tarea a `asignadoAId` (null = tarea general de equipo)
export async function validarAsignable(asignadoAId, ctx) {
    if (asignadoAId === null) {
        if (!ctx.puedeAsignar) throw new ErrorTarea('No tienes permiso para dejar una tarea sin responsable', 403);
        return;
    }
    if (!Number.isSafeInteger(asignadoAId) || asignadoAId <= 0) {
        throw new ErrorTarea('Responsable no válido', 400);
    }
    if (asignadoAId === ctx.userId) return;
    if (!ctx.puedeAsignar) {
        throw new ErrorTarea('No puedes asignarle tareas a esa persona', 403);
    }
    if (ctx.esAdmin) {
        const usuario = await User.findOne({ where: { id: asignadoAId, clienteId: null }, attributes: ['id'] });
        if (!usuario) throw new ErrorTarea('Responsable no encontrado', 400);
        return;
    }
    const permitidos = new Set((await asignablesDe(ctx)).map((p) => p.id));
    if (!permitidos.has(asignadoAId)) {
        throw new ErrorTarea('No puedes asignarle tareas a esa persona', 403);
    }
}

// ¿Esta persona puede ver la tarea? Administración todas; el resto las suyas, las que creó y las generales (sin responsable)
export const puedeVer = (tarea, ctx) => ctx.esAdmin || tarea.asignadoAId === ctx.userId || tarea.creadoPorId === ctx.userId || tarea.asignadoAId === null;

export const INCLUIR_PERSONAS = [
    { model: User, as: 'creador', attributes: ['id', 'user'], include: [{ model: Empleado, as: 'empleado', attributes: ['nombre', 'apellido'] }] },
    { model: User, as: 'responsable', attributes: ['id', 'user'], include: [{ model: Empleado, as: 'empleado', attributes: ['nombre', 'apellido'] }] },
];

// Forma que ve el navegador (sin datos de usuario innecesarios: antes se devolvía el usuario completo, con su contraseña cifrada)
export function serializar(t, comentarios = 0) {
    const j = typeof t.toJSON === 'function' ? t.toJSON() : t;
    return {
        id: j.id, titulo: j.titulo, descripcion: j.descripcion, estado: j.estado, prioridad: j.prioridad,
        fechaVencimiento: j.fechaVencimiento, subtareas: Array.isArray(j.subtareas) ? j.subtareas : [],
        creadoPorId: j.creadoPorId, asignadoAId: j.asignadoAId,
        creador: j.creador ? { id: j.creador.id, nombre: nombreDeUsuario(j.creador) } : null,
        responsable: j.responsable ? { id: j.responsable.id, nombre: nombreDeUsuario(j.responsable) } : null,
        completadaAt: j.completadaAt, iniciadaAt: j.iniciadaAt, createdAt: j.createdAt, updatedAt: j.updatedAt, comentarios,
    };
}

// Cantidad de comentarios (sin contar la bitácora) por tarea
export async function contarComentarios(ids) {
    if (!ids.length) return new Map();
    const filas = await TareaComentario.findAll({
        attributes: ['tareaId', [sequelize.fn('COUNT', sequelize.col('id')), 'n']],
        where: { tareaId: { [Op.in]: ids }, tipo: 'COMENTARIO' }, group: ['tareaId'], raw: true,
    });
    return new Map(filas.map((f) => [f.tareaId, Number(f.n)]));
}

export const anotar = (tareaId, usuarioId, texto, tipo = 'ACTIVIDAD', transaction) => TareaComentario.create({ tareaId, usuarioId, tipo, texto: String(texto).slice(0, 2000) }, { transaction });

// Lista de pasos que llega del navegador -> lista limpia [{ id, texto, hecha }]
export function limpiarSubtareas(entrada) {
    if (!Array.isArray(entrada)) return null;
    const usados = new Set();
    return entrada.slice(0, 30).map((s, i) => {
        const texto = String(typeof s === 'string' ? s : s?.texto ?? '').trim().slice(0, 200);
        let id = String(typeof s === 'object' && s?.id ? s.id : `${Date.now().toString(36)}${i}`).slice(0, 24);
        while (usados.has(id)) id += 'x';
        usados.add(id);
        return texto ? { id, texto, hecha: Boolean(typeof s === 'object' && s?.hecha) } : null;
    }).filter(Boolean);
}

export { ABIERTA, Tarea, User, Empleado, esFechaIsoValida };
export const FECHA_ISO = /^\d{4}-\d{2}-\d{2}$/;
