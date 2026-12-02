import webpush from 'web-push';
import { Op, QueryTypes } from 'sequelize';
import {
    ChatSala,
    ChatMensaje,
    ChatLectura,
    Notificacion,
    User,
    Empleado,
    Puesto,
    Departamento,
    Cliente,
    PushSubscription,
    sequelize,
} from '@/models';
import { rolDe } from '@/app/constants/roles';
import { emitirRealtime } from '@/app/api/_lib/realtime';

let vapidConfigurado = false;

function asegurarVapid() {
    if (vapidConfigurado) return true;
    const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim().replace(/=+$/, '');
    const priv = process.env.VAPID_PRIVATE_KEY?.trim().replace(/=+$/, '');
    if (!pub || !priv) return false;
    try {
        webpush.setVapidDetails('mailto:hectormmarrufor@gmail.com', pub, priv);
        vapidConfigurado = true;
        return true;
    } catch (err) {
        console.error('[chat] Error configurando VAPID:', err?.message || err);
        return false;
    }
}

export function nombreLimpio(...partes) {
    return partes
        .filter(Boolean)
        .map((p) => String(p))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
}

export function normalizarImagenUrl(img) {
    if (!img) return null;
    const valor = String(img).trim();
    if (!valor || valor.startsWith('data:') || valor.length > 300) return null;
    if (valor.startsWith('http://') || valor.startsWith('https://') || valor.startsWith('/')) {
        return valor;
    }
    const base = process.env.NEXT_PUBLIC_IMG_BASE?.trim().replace(/\/+$/, '');
    return base ? `${base}/${valor.replace(/^\/+/, '')}` : null;
}

const normalizarLista = (items, key = 'nombre') =>
    (Array.isArray(items) ? items : [])
        .map((item) => String(item?.[key] ?? item ?? '').trim().toLowerCase())
        .filter(Boolean);

export function puedeAtenderClientesB2B(sesion) {
    if (!sesion || sesion.clienteId) return false;
    if (rolDe(sesion) === 'admin') return true;
    const puestos = normalizarLista(sesion.puestos);
    if (puestos.includes('administrador') || puestos.includes('administradora')) return true;
    const deptos = normalizarLista(sesion.departamentos);
    return deptos.some((d) => ['administracion', 'administración', 'presidencia', 'it'].includes(d));
}

export function puedeAccederSala(sesion, sala) {
    if (!sesion || !sala) return false;
    if (sala.tipo === 'GENERAL') return !sesion.clienteId;
    if (sala.tipo === 'CLIENTE_B2B') {
        if (sesion.clienteId) return Number(sesion.clienteId) === Number(sala.clienteId);
        return puedeAtenderClientesB2B(sesion);
    }
    if (sala.tipo === 'DIRECTO' || sala.tipo === 'GRUPO') {
        if (sesion.clienteId) return false;
        const participantes = Array.isArray(sala.participantes) ? sala.participantes.map(Number) : [];
        return participantes.includes(Number(sesion.id));
    }
    return false;
}

export function formatearAutor(usuario, { paraClienteB2B = false } = {}) {
    if (!usuario) {
        return { id: null, nombre: 'Usuario', rolLabel: '', isCliente: false, imagen: null };
    }
    const esCliente = Boolean(usuario.clienteId || usuario.cliente);
    if (esCliente) {
        const nombre = nombreLimpio(usuario.cliente?.nombre) || usuario.user || `Cliente #${usuario.clienteId}`;
        return {
            id: usuario.id,
            nombre,
            rolLabel: 'Cliente',
            isCliente: true,
            imagen: normalizarImagenUrl(usuario.cliente?.imagen),
        };
    }

    const nombre = nombreLimpio(usuario.empleado?.nombre, usuario.empleado?.apellido) || usuario.user || 'Equipo Mediquir';
    const puestos = usuario.empleado?.puestos?.map((p) => p.nombre).filter(Boolean) || [];
    const rolLabel = paraClienteB2B
        ? 'Administración'
        : puestos.length > 0
            ? puestos.join(' · ')
            : (usuario.isAdmin ? 'Administrador' : 'Personal');

    return {
        id: usuario.id,
        nombre,
        rolLabel,
        isCliente: false,
        imagen: normalizarImagenUrl(usuario.empleado?.imagen),
    };
}

export function serializarMensaje(mensaje, { paraClienteB2B = false } = {}) {
    if (!mensaje) return null;
    const eliminado = Boolean(mensaje.eliminado);
    const autor = formatearAutor(mensaje.autor, { paraClienteB2B });
    const respondeA = mensaje.respondeA
        ? {
            id: mensaje.respondeA.id,
            eliminado: Boolean(mensaje.respondeA.eliminado),
            texto: mensaje.respondeA.eliminado ? 'Mensaje eliminado' : String(mensaje.respondeA.texto || ''),
            adjuntoNombre: mensaje.respondeA.eliminado ? null : mensaje.respondeA.adjuntoNombre || null,
            autorNombre: formatearAutor(mensaje.respondeA.autor, { paraClienteB2B }).nombre,
        }
        : null;

    return {
        id: mensaje.id,
        salaId: mensaje.salaId,
        usuarioId: mensaje.usuarioId,
        texto: eliminado ? '' : String(mensaje.texto || ''),
        adjuntoUrl: eliminado ? null : (mensaje.adjuntoUrl || null),
        adjuntoNombre: eliminado ? null : (mensaje.adjuntoNombre || null),
        adjuntoTipo: eliminado ? null : (mensaje.adjuntoTipo || null),
        adjuntoTamano: eliminado ? null : (mensaje.adjuntoTamano ?? null),
        respondeAId: mensaje.respondeAId || null,
        respondeA,
        menciones: Array.isArray(mensaje.menciones) ? mensaje.menciones.map(Number).filter(Number.isInteger) : [],
        eliminado,
        createdAt: mensaje.createdAt,
        autor,
    };
}

export async function asegurarSalaGeneral() {
    const [sala] = await ChatSala.findOrCreate({
        where: { clave: 'general' },
        defaults: {
            tipo: 'GENERAL',
            clave: 'general',
            nombre: 'Equipo Mediquir',
            participantes: [],
        },
    });
    return sala;
}

export async function asegurarSalaCliente(clienteId) {
    const cid = Number(clienteId);
    if (!Number.isInteger(cid) || cid <= 0) throw new Error('clienteId inválido');
    const cliente = await Cliente.findByPk(cid, { attributes: ['id', 'nombre', 'identificacion'] });
    if (!cliente) return null;
    const nombre = nombreLimpio(cliente.nombre) || cliente.identificacion || `Cliente #${cid}`;
    const [sala] = await ChatSala.findOrCreate({
        where: { clave: `cliente-${cid}` },
        defaults: {
            tipo: 'CLIENTE_B2B',
            clave: `cliente-${cid}`,
            nombre,
            clienteId: cid,
            participantes: [],
        },
    });
    if (sala.nombre !== nombre) {
        await sala.update({ nombre });
    }
    return sala;
}

function esUsuarioInternoActivo(u) {
    if (!u || u.clienteId) return false;
    if (u.id === 1) return true;
    return u.empleado?.estado === 'Activo';
}

export async function obtenerDestinatariosSala(sala) {
    if (!sala) return [];
    if (sala.tipo === 'DIRECTO' || sala.tipo === 'GRUPO') {
        return [...new Set((sala.participantes || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
    }

    if (sala.tipo === 'GENERAL') {
        const usuarios = await User.findAll({
            where: { clienteId: null },
            attributes: ['id', 'clienteId'],
            include: [{ model: Empleado, as: 'empleado', attributes: ['estado'] }],
        });
        return usuarios.filter(esUsuarioInternoActivo).map((u) => u.id);
    }

    if (sala.tipo === 'CLIENTE_B2B') {
        const [clientesUsers, internos] = await Promise.all([
            User.findAll({ where: { clienteId: sala.clienteId }, attributes: ['id'] }),
            User.findAll({
                where: { clienteId: null },
                attributes: ['id', 'isAdmin', 'clienteId'],
                include: [{
                    model: Empleado,
                    as: 'empleado',
                    attributes: ['estado'],
                    include: [{
                        model: Puesto,
                        as: 'puestos',
                        attributes: ['nombre'],
                        include: [{ model: Departamento, as: 'departamento', attributes: ['nombre'] }],
                    }],
                }],
            }),
        ]);

        const staffElegible = internos.filter((u) => {
            if (!esUsuarioInternoActivo(u)) return false;
            return puedeAtenderClientesB2B({
                id: u.id,
                isAdmin: u.isAdmin,
                clienteId: null,
                puestos: u.empleado?.puestos || [],
                departamentos: u.empleado?.puestos?.map((p) => p.departamento).filter(Boolean) || [],
            });
        });

        return [...new Set([
            ...clientesUsers.map((u) => u.id),
            ...staffElegible.map((u) => u.id),
        ])];
    }

    return [];
}

export async function upsertLectura(salaId, usuarioId, campos) {
    const existing = await ChatLectura.findOne({ where: { salaId, usuarioId } });
    if (existing) {
        return existing.update(campos);
    }
    try {
        return await ChatLectura.create({ salaId, usuarioId, ...campos });
    } catch (err) {
        if (err?.name === 'SequelizeUniqueConstraintError') {
            const retry = await ChatLectura.findOne({ where: { salaId, usuarioId } });
            if (retry) return retry.update(campos);
        }
        throw err;
    }
}

export function primerNombreDe(nombre) {
    const limpio = nombreLimpio(nombre);
    if (!limpio) return 'Usuario';
    return limpio.split(/\s+/)[0] || limpio;
}

export async function marcarSalaLeida(salaId, usuarioId, ultimoMensajeId = null) {
    let targetId = Number(ultimoMensajeId);
    if (!Number.isInteger(targetId) || targetId <= 0) {
        const maxId = await ChatMensaje.max('id', { where: { salaId } });
        targetId = Number(maxId) || 0;
    }
    const existing = await ChatLectura.findOne({ where: { salaId, usuarioId } });
    if (existing) {
        const previo = Number(existing.ultimoMensajeLeidoId) || 0;
        if (targetId > previo) {
            await existing.update({ ultimoMensajeLeidoId: targetId });
            return { ultimoMensajeLeidoId: targetId, cambio: true };
        }
        return { ultimoMensajeLeidoId: previo, cambio: false };
    }
    await upsertLectura(salaId, usuarioId, { ultimoMensajeLeidoId: targetId });
    return { ultimoMensajeLeidoId: targetId, cambio: targetId > 0 };
}

export async function obtenerLecturasSala(salaId, { paraClienteB2B = false } = {}) {
    const lecturas = await ChatLectura.findAll({
        where: { salaId, ultimoMensajeLeidoId: { [Op.gt]: 0 } },
        include: [{
            model: User,
            as: 'usuario',
            attributes: ['id', 'user', 'clienteId'],
            include: [
                { model: Empleado, as: 'empleado', attributes: ['nombre', 'apellido'] },
                { model: Cliente, as: 'cliente', attributes: ['id', 'nombre'] },
            ],
        }],
        order: [['updatedAt', 'DESC']],
    });

    return lecturas.map((l) => {
        const u = l.usuario;
        const esCli = Boolean(u?.clienteId || u?.cliente);
        const nombreBase = esCli
            ? (nombreLimpio(u?.cliente?.nombre) || u?.user || `Cliente #${u?.clienteId}`)
            : (nombreLimpio(u?.empleado?.nombre, u?.empleado?.apellido) || u?.user || 'Equipo Mediquir');
        const nombre = paraClienteB2B && !esCli ? `${nombreBase} (Administración)` : nombreBase;
        return {
            usuarioId: l.usuarioId,
            nombre,
            primerNombre: primerNombreDe(nombreBase),
            ultimoMensajeLeidoId: Number(l.ultimoMensajeLeidoId) || 0,
            leidoAt: l.updatedAt,
        };
    });
}

export async function enviarPushChat({ sala, mensaje, autorNombre, destinatarioIds, menciones = [] }) {
    try {
        const remitenteId = Number(mensaje.usuarioId);
        const receptores = [...new Set((destinatarioIds || []).map(Number))]
            .filter((uid) => Number.isInteger(uid) && uid > 0 && uid !== remitenteId);
        if (!receptores.length) return;

        const mencionesSet = new Set((menciones || []).map(Number));
        const lecturas = await ChatLectura.findAll({
            where: { salaId: sala.id, usuarioId: { [Op.in]: receptores } },
        });
        const lecturaPorUsuario = new Map(lecturas.map((l) => [l.usuarioId, l]));

        const elegibles = receptores.filter((uid) => {
            const fueMencionado = mencionesSet.has(uid);
            const lectura = lecturaPorUsuario.get(uid);
            if (lectura?.silenciado && !fueMencionado) return false;
            return true;
        });
        if (!elegibles.length) return;

        const [subscripciones, usuariosReceptores] = await Promise.all([
            PushSubscription.findAll({
                where: { activo: true, usuarioId: { [Op.in]: elegibles } },
            }),
            User.findAll({
                where: { id: { [Op.in]: elegibles } },
                attributes: ['id', 'clienteId'],
            }),
        ]);

        const esClienteMap = new Map(usuariosReceptores.map((u) => [u.id, Boolean(u.clienteId)]));
        const clientId = process.env.NEXT_PUBLIC_CLIENT_ID || 'mediquir';
        const basePathIcons = `/tenants/${clientId}/icons`;

        const textoRaw = String(mensaje.texto || '').trim();
        const cuerpo = textoRaw
            ? (textoRaw.length > 140 ? `${textoRaw.slice(0, 137)}...` : textoRaw)
            : (mensaje.adjuntoNombre ? `📎 ${mensaje.adjuntoNombre}` : 'Nuevo mensaje');

        const construirTitulo = (uid) => {
            const esCli = esClienteMap.get(uid);
            const fueMencionado = mencionesSet.has(uid);
            if (fueMencionado) {
                return `🔔 ${autorNombre} te mencionó en ${sala.nombre}`;
            }
            if (sala.tipo === 'GENERAL' || sala.tipo === 'GRUPO') {
                return `💬 ${autorNombre} en ${sala.nombre}`;
            }
            if (sala.tipo === 'CLIENTE_B2B' && esCli) {
                return '💬 Administración Mediquir';
            }
            if (sala.tipo === 'CLIENTE_B2B') {
                return `💬 Cliente ${sala.nombre}`;
            }
            return `💬 ${autorNombre}`;
        };

        // Guardar en Notificaciones (Últimas notificaciones) limpiando no leídas previas de la misma sala para no apilar duplicados
        const fechaCaracas = new Date().toLocaleString('es-VE', {
            timeZone: 'America/Caracas',
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: true,
        });
        const urlsSala = [`/superuser?chat=${sala.id}`, `/b2b?chat=${sala.id}`];

        const registrarNotificaciones = async () => {
            try {
                await sequelize.query(
                    `DELETE FROM "Notificaciones" n
                     WHERE n."usuarioId" IN (:usuarioIds)
                       AND n."url" IN (:urls)
                       AND NOT EXISTS (
                           SELECT 1 FROM "NotificacionesLeidas" l
                           WHERE l."notificacionId" = n."id" AND l."usuarioId" = n."usuarioId"
                       )`,
                    { replacements: { usuarioIds: elegibles, urls: urlsSala }, type: QueryTypes.DELETE }
                );

                const registros = elegibles.map((uid) => {
                    const esCli = esClienteMap.get(uid);
                    const fueMencionado = mencionesSet.has(uid);
                    return {
                        usuarioId: uid,
                        titulo: construirTitulo(uid),
                        mensaje: cuerpo,
                        url: esCli ? `/b2b?chat=${sala.id}` : `/superuser?chat=${sala.id}`,
                        tipo: fueMencionado ? 'Alerta' : 'Info',
                        fechaHoraCaracas: fechaCaracas,
                    };
                });

                await Notificacion.bulkCreate(registros);
                await emitirRealtime('notificacion:nueva', { tipo: 'chat', salaId: sala.id });
            } catch (err) {
                console.error('[chat] Error guardando notificación de chat:', err?.message || err);
            }
        };

        const notificados = new Set();
        const enviarWebPush = async () => {
            if (!asegurarVapid() || !subscripciones.length) return;

            await Promise.allSettled(
                subscripciones.map(async (sub) => {
                    const esCli = esClienteMap.get(sub.usuarioId);
                    const payloadPush = JSON.stringify({
                        title: construirTitulo(sub.usuarioId),
                        body: cuerpo,
                        url: esCli ? `/b2b?chat=${sala.id}` : `/superuser?chat=${sala.id}`,
                        icon: `${basePathIcons}/icon-192x192.png`,
                        badge: `${basePathIcons}/android-launchericon-96-96.png`,
                        tag: `chat-sala-${sala.id}`,
                        renotify: true,
                        vibrate: [160, 70, 160, 70, 220],
                        data: { tipo: 'chat', salaId: sala.id, mensajeId: mensaje.id },
                    });

                    try {
                        await webpush.sendNotification(
                            { endpoint: sub.endpoint, keys: sub.keys },
                            payloadPush,
                            { urgency: 'high', TTL: 3600 }
                        );
                        notificados.add(sub.usuarioId);
                    } catch (err) {
                        if (err?.statusCode === 410 || err?.statusCode === 404) {
                            await sub.destroy().catch(() => {});
                        } else {
                            console.error(`[chat] Error web-push usuario ${sub.usuarioId}:`, err?.message || err);
                        }
                    }
                })
            );
        };

        await Promise.allSettled([registrarNotificaciones(), enviarWebPush()]);

        if (notificados.size > 0) {
            const ahora = new Date();
            await Promise.allSettled(
                [...notificados].map((uid) => upsertLectura(sala.id, uid, { ultimoPushAt: ahora }))
            );
        }
    } catch (err) {
        console.error('[chat] Error en enviarPushChat:', err?.message || err);
    }
}
