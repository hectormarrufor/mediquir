import { NextResponse } from 'next/server';
import { getSesion } from '@/app/api/notificaciones/_lib';
import { obtenerPusher } from '@/app/api/_lib/realtime';
import {
    puedeAccederSala,
    nombreLimpio,
    normalizarImagenUrl,
} from '@/app/api/_lib/chat';
import { ChatSala, User, Empleado, Cliente } from '@/models';

async function leerParametros(req) {
    const contentType = req.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
        return await req.json();
    }
    const text = await req.text();
    const params = new URLSearchParams(text);
    return {
        socket_id: params.get('socket_id'),
        channel_name: params.get('channel_name'),
    };
}

export async function POST(req) {
    try {
        const sesion = await getSesion();
        if (!sesion?.id) {
            return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
        }

        const pusher = obtenerPusher();
        if (!pusher) {
            return NextResponse.json({ error: 'Pusher no configurado' }, { status: 503 });
        }

        const { socket_id: socketId, channel_name: channelName } = await leerParametros(req);
        if (!socketId || !channelName) {
            return NextResponse.json({ error: 'Faltan socket_id o channel_name' }, { status: 400 });
        }

        const uid = Number(sesion.id);

        if (channelName.startsWith('private-chat-user-')) {
            const targetId = Number(channelName.replace('private-chat-user-', ''));
            if (targetId !== uid) {
                return NextResponse.json({ error: 'Canal privado no autorizado' }, { status: 403 });
            }
            return NextResponse.json(pusher.authorizeChannel(socketId, channelName));
        }

        const cargarInfoUsuario = async () => {
            const usuario = await User.findByPk(uid, {
                attributes: ['id', 'user', 'clienteId'],
                include: [
                    { model: Empleado, as: 'empleado', attributes: ['nombre', 'apellido', 'imagen'] },
                    { model: Cliente, as: 'cliente', attributes: ['nombre', 'imagen'] },
                ],
            });
            if (!usuario) return { nombre: sesion.nombre || 'Usuario', imagen: null, isCliente: Boolean(sesion.clienteId) };
            const esCli = Boolean(usuario.clienteId);
            const nombre = esCli
                ? (nombreLimpio(usuario.cliente?.nombre) || usuario.user || `Cliente #${usuario.clienteId}`)
                : (nombreLimpio(usuario.empleado?.nombre, usuario.empleado?.apellido) || usuario.user || 'Equipo');
            const imagen = esCli
                ? normalizarImagenUrl(usuario.cliente?.imagen)
                : normalizarImagenUrl(usuario.empleado?.imagen);
            return { nombre, imagen, isCliente: esCli };
        };

        if (channelName === 'presence-chat-interno') {
            if (sesion.clienteId) {
                return NextResponse.json({ error: 'Solo personal interno' }, { status: 403 });
            }
            const info = await cargarInfoUsuario();
            const auth = pusher.authorizeChannel(socketId, channelName, {
                user_id: String(uid),
                user_info: {
                    id: uid,
                    nombre: info.nombre,
                    imagen: info.imagen,
                },
            });
            return NextResponse.json(auth);
        }

        if (channelName.startsWith('presence-chat-sala-')) {
            const salaId = Number(channelName.replace('presence-chat-sala-', ''));
            if (!Number.isInteger(salaId) || salaId <= 0) {
                return NextResponse.json({ error: 'Sala inválida' }, { status: 400 });
            }
            const sala = await ChatSala.findByPk(salaId);
            if (!sala || !puedeAccederSala(sesion, sala)) {
                return NextResponse.json({ error: 'Sin acceso a esta sala' }, { status: 403 });
            }
            const info = await cargarInfoUsuario();
            const auth = pusher.authorizeChannel(socketId, channelName, {
                user_id: String(uid),
                user_info: {
                    id: uid,
                    nombre: info.nombre,
                    isCliente: info.isCliente,
                    rolLabel: info.isCliente ? 'Cliente' : 'Administración',
                },
            });
            return NextResponse.json(auth);
        }

        return NextResponse.json({ error: 'Canal no permitido' }, { status: 403 });
    } catch (error) {
        console.error('[pusher/auth] Error autorizando canal:', error);
        return NextResponse.json({ error: 'Error autorizando canal' }, { status: 500 });
    }
}
