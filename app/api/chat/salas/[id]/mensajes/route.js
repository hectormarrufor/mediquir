import { NextResponse } from 'next/server';
import { Op } from 'sequelize';
import {
    ChatSala,
    ChatMensaje,
    User,
    Empleado,
    Puesto,
    Cliente,
} from '@/models';
import { getSesion } from '@/app/api/notificaciones/_lib';
import {
    puedeAccederSala,
    serializarMensaje,
    marcarSalaLeida,
    obtenerLecturasSala,
    obtenerDestinatariosSala,
    enviarPushChat,
} from '@/app/api/_lib/chat';
import { emitirACanales } from '@/app/api/_lib/realtime';

const crearIncludeMensaje = () => [
    {
        model: User,
        as: 'autor',
        attributes: ['id', 'user', 'isAdmin', 'clienteId'],
        include: [
            {
                model: Empleado,
                as: 'empleado',
                attributes: ['nombre', 'apellido', 'imagen'],
                include: [{ model: Puesto, as: 'puestos', attributes: ['nombre'] }],
            },
            {
                model: Cliente,
                as: 'cliente',
                attributes: ['id', 'nombre', 'imagen'],
            },
        ],
    },
    {
        model: ChatMensaje,
        as: 'respondeA',
        attributes: ['id', 'texto', 'adjuntoNombre', 'eliminado', 'usuarioId'],
        include: [
            {
                model: User,
                as: 'autor',
                attributes: ['id', 'user', 'isAdmin', 'clienteId'],
                include: [
                    { model: Empleado, as: 'empleado', attributes: ['nombre', 'apellido'] },
                    { model: Cliente, as: 'cliente', attributes: ['id', 'nombre'] },
                ],
            },
        ],
    },
];

export async function GET(req, { params }) {
    try {
        const sesion = await getSesion();
        if (!sesion?.id) {
            return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
        }

        const { id } = await params;
        const salaId = Number(id);
        if (!Number.isInteger(salaId) || salaId <= 0) {
            return NextResponse.json({ error: 'Sala inválida' }, { status: 400 });
        }

        const sala = await ChatSala.findByPk(salaId);
        if (!sala || !puedeAccederSala(sesion, sala)) {
            return NextResponse.json({ error: 'Sin acceso a esta sala' }, { status: 403 });
        }

        const searchParams = new URL(req.url).searchParams;
        const limit = Math.min(Math.max(parseInt(searchParams.get('limit'), 10) || 40, 1), 80);
        const cursor = parseInt(searchParams.get('cursor'), 10);

        const where = { salaId };
        if (Number.isInteger(cursor) && cursor > 0) {
            where.id = { [Op.lt]: cursor };
        }

        const esPrimeraPagina = !Number.isInteger(cursor) || cursor <= 0;
        const paraClienteB2B = Boolean(sesion.clienteId);

        const [filas, lecturas] = await Promise.all([
            ChatMensaje.findAll({
                where,
                include: crearIncludeMensaje(),
                order: [['id', 'DESC']],
                limit: limit + 1,
            }),
            esPrimeraPagina ? obtenerLecturasSala(salaId, { paraClienteB2B }) : Promise.resolve(undefined),
        ]);

        const hayMas = filas.length > limit;
        const paginaDesc = hayMas ? filas.slice(0, limit) : filas;
        const mensajes = paginaDesc.reverse().map((m) => serializarMensaje(m, { paraClienteB2B }));
        const nextCursor = hayMas && mensajes.length ? mensajes[0].id : null;

        return NextResponse.json({
            mensajes,
            nextCursor,
            hayMas,
            ...(lecturas !== undefined ? { lecturas } : {}),
        });
    } catch (error) {
        console.error('[chat/mensajes GET] Error:', error);
        return NextResponse.json({ error: 'Error cargando mensajes' }, { status: 500 });
    }
}

export async function POST(req, { params }) {
    try {
        const sesion = await getSesion();
        if (!sesion?.id) {
            return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
        }

        const { id } = await params;
        const salaId = Number(id);
        if (!Number.isInteger(salaId) || salaId <= 0) {
            return NextResponse.json({ error: 'Sala inválida' }, { status: 400 });
        }

        const sala = await ChatSala.findByPk(salaId);
        if (!sala || !puedeAccederSala(sesion, sala)) {
            return NextResponse.json({ error: 'Sin acceso a esta sala' }, { status: 403 });
        }

        const body = await req.json();
        const texto = String(body?.texto ?? '').trim();
        const adjunto = body?.adjunto || null;
        const respondeAId = body?.respondeAId ? Number(body.respondeAId) : null;
        const mencionesRaw = Array.isArray(body?.menciones) ? body.menciones : [];
        const menciones = sala.tipo === 'CLIENTE_B2B'
            ? []
            : [...new Set(mencionesRaw.map(Number).filter((n) => Number.isInteger(n) && n > 0))];

        if (texto.length > 4000) {
            return NextResponse.json({ error: 'El mensaje supera los 4000 caracteres' }, { status: 400 });
        }

        let adjuntoUrl = null;
        let adjuntoNombre = null;
        let adjuntoTipo = null;
        let adjuntoTamano = null;
        if (adjunto?.url) {
            const url = String(adjunto.url).trim();
            if (!url.startsWith('https://')) {
                return NextResponse.json({ error: 'URL de adjunto inválida' }, { status: 400 });
            }
            adjuntoUrl = url;
            adjuntoNombre = adjunto.nombre ? String(adjunto.nombre).slice(0, 255) : 'archivo';
            adjuntoTipo = adjunto.tipo ? String(adjunto.tipo).slice(0, 120) : null;
            adjuntoTamano = Number.isInteger(Number(adjunto.tamano)) ? Number(adjunto.tamano) : null;
        }

        if (!texto && !adjuntoUrl) {
            return NextResponse.json({ error: 'Escribe un mensaje o adjunta un archivo' }, { status: 400 });
        }

        let validRespondeAId = null;
        if (respondeAId) {
            if (!Number.isInteger(respondeAId) || respondeAId <= 0) {
                return NextResponse.json({ error: 'Mensaje citado inválido' }, { status: 400 });
            }
            const citado = await ChatMensaje.findOne({ where: { id: respondeAId, salaId }, attributes: ['id'] });
            if (!citado) {
                return NextResponse.json({ error: 'El mensaje citado no pertenece a esta sala' }, { status: 400 });
            }
            validRespondeAId = citado.id;
        }

        const nuevo = await ChatMensaje.create({
            salaId,
            usuarioId: Number(sesion.id),
            texto,
            adjuntoUrl,
            adjuntoNombre,
            adjuntoTipo,
            adjuntoTamano,
            respondeAId: validRespondeAId,
            menciones,
        });

        const completo = await ChatMensaje.findByPk(nuevo.id, { include: crearIncludeMensaje() });
        const paraClienteB2B = sala.tipo === 'CLIENTE_B2B';
        const mensajeBroadcast = serializarMensaje(completo, { paraClienteB2B });
        const mensajeRespuesta = sesion.clienteId
            ? mensajeBroadcast
            : serializarMensaje(completo, { paraClienteB2B: false });

        const resumenTexto = texto
            ? (texto.length > 200 ? `${texto.slice(0, 197)}...` : texto)
            : (adjuntoNombre ? `📎 ${adjuntoNombre}`.slice(0, 200) : 'Adjunto');
        const autorNombre = mensajeBroadcast.autor?.nombre || 'Usuario';

        await Promise.all([
            sala.update({
                ultimoMensajeAt: nuevo.createdAt,
                ultimoMensajeTexto: resumenTexto,
                ultimoMensajeAutor: autorNombre.slice(0, 120),
            }),
            marcarSalaLeida(salaId, Number(sesion.id), nuevo.id),
        ]);

        const destinatarioIds = await obtenerDestinatariosSala(sala);
        const canales = [...new Set([...destinatarioIds, Number(sesion.id)])].map((uid) => `private-chat-user-${uid}`);

        await Promise.race([
            Promise.allSettled([
                emitirACanales(canales, 'chat:nuevo', {
                    salaId,
                    mensaje: mensajeBroadcast,
                    salaResumen: {
                        id: sala.id,
                        tipo: sala.tipo,
                        nombre: sala.nombre,
                        ultimoMensajeAt: nuevo.createdAt,
                        ultimoMensajeTexto: resumenTexto,
                        ultimoMensajeAutor: autorNombre.slice(0, 120),
                    },
                }),
                enviarPushChat({
                    sala,
                    mensaje: nuevo,
                    autorNombre,
                    destinatarioIds,
                    menciones,
                }),
            ]),
            new Promise((resolve) => setTimeout(resolve, 7000)),
        ]);

        return NextResponse.json({ mensaje: mensajeRespuesta }, { status: 201 });
    } catch (error) {
        console.error('[chat/mensajes POST] Error:', error);
        return NextResponse.json({ error: 'Error enviando mensaje' }, { status: 500 });
    }
}
