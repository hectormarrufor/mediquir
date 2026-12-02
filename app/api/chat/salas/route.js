import { NextResponse } from 'next/server';
import { Op } from 'sequelize';
import {
    ChatSala,
    ChatLectura,
    User,
    Empleado,
    Puesto,
    Cliente,
    sequelize,
} from '@/models';
import { getSesion } from '@/app/api/notificaciones/_lib';
import {
    puedeAtenderClientesB2B,
    asegurarSalaGeneral,
    asegurarSalaCliente,
    nombreLimpio,
    primerNombreDe,
    normalizarImagenUrl,
} from '@/app/api/_lib/chat';
import { emitirACanales } from '@/app/api/_lib/realtime';

export async function GET() {
    try {
        const sesion = await getSesion();
        if (!sesion?.id) {
            return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
        }

        const uid = Number(sesion.id);
        const esCliente = Boolean(sesion.clienteId);
        const puedeClientes = !esCliente && puedeAtenderClientesB2B(sesion);

        if (esCliente) {
            const salaCliente = await asegurarSalaCliente(sesion.clienteId);
            if (!salaCliente) {
                return NextResponse.json({
                    salas: [],
                    totalNoLeidos: 0,
                    salaPredeterminadaId: null,
                    puedeAtenderClientes: false,
                    contactosInternos: [],
                    clientesB2B: [],
                });
            }

            const lectura = await ChatLectura.findOne({ where: { salaId: salaCliente.id, usuarioId: uid } });
            const leidoId = lectura?.ultimoMensajeLeidoId || 0;
            const [{ noLeidos = 0 } = {}] = await sequelize.query(
                `SELECT COUNT(m."id")::int AS "noLeidos"
                 FROM "ChatMensajes" m
                 WHERE m."salaId" = :salaId
                   AND m."eliminado" = false
                   AND m."usuarioId" <> :uid
                   AND m."id" > :leidoId`,
                {
                    replacements: { salaId: salaCliente.id, uid, leidoId },
                    type: sequelize.QueryTypes.SELECT,
                }
            );

            const salaItem = {
                id: salaCliente.id,
                tipo: salaCliente.tipo,
                clave: salaCliente.clave,
                nombre: 'Administración Mediquir',
                subtitulo: 'Soporte y pedidos B2B',
                clienteId: salaCliente.clienteId,
                ultimoMensajeAt: salaCliente.ultimoMensajeAt,
                ultimoMensajeTexto: salaCliente.ultimoMensajeTexto,
                ultimoMensajeAutor: salaCliente.ultimoMensajeAutor,
                noLeidos: Number(noLeidos) || 0,
                silenciado: Boolean(lectura?.silenciado),
                ultimoMensajeLeidoId: leidoId,
            };

            return NextResponse.json({
                salas: [salaItem],
                totalNoLeidos: salaItem.noLeidos,
                salaPredeterminadaId: salaItem.id,
                puedeAtenderClientes: false,
                contactosInternos: [],
                clientesB2B: [],
            });
        }

        // Personal interno
        const salaGeneral = await asegurarSalaGeneral();

        const condiciones = [
            { id: salaGeneral.id },
            { tipo: 'DIRECTO', participantes: { [Op.contains]: [uid] } },
            { tipo: 'GRUPO', participantes: { [Op.contains]: [uid] } },
        ];
        if (puedeClientes) {
            condiciones.push({ tipo: 'CLIENTE_B2B' });
        }

        const [salasDb, usuariosInternos, clientesConUsuario] = await Promise.all([
            ChatSala.findAll({
                where: { [Op.or]: condiciones },
                include: [{ model: Cliente, as: 'cliente', attributes: ['id', 'nombre', 'identificacion', 'imagen'] }],
                order: [['ultimoMensajeAt', 'DESC NULLS LAST'], ['id', 'ASC']],
            }),
            User.findAll({
                where: { clienteId: null },
                attributes: ['id', 'user', 'isAdmin'],
                include: [{
                    model: Empleado,
                    as: 'empleado',
                    attributes: ['nombre', 'apellido', 'imagen', 'estado'],
                    include: [{ model: Puesto, as: 'puestos', attributes: ['nombre'] }],
                }],
            }),
            puedeClientes
                ? User.findAll({
                    where: { clienteId: { [Op.ne]: null } },
                    attributes: ['id', 'clienteId'],
                    include: [{ model: Cliente, as: 'cliente', attributes: ['id', 'nombre', 'identificacion', 'imagen'] }],
                })
                : Promise.resolve([]),
        ]);

        const salaIds = salasDb.map((s) => s.id);
        const [lecturas, conteos] = salaIds.length
            ? await Promise.all([
                ChatLectura.findAll({ where: { salaId: { [Op.in]: salaIds }, usuarioId: uid } }),
                sequelize.query(
                    `SELECT m."salaId", COUNT(m."id")::int AS "noLeidos"
                     FROM "ChatMensajes" m
                     LEFT JOIN "ChatLecturas" l ON l."salaId" = m."salaId" AND l."usuarioId" = :uid
                     WHERE m."salaId" IN (:salaIds)
                       AND m."eliminado" = false
                       AND m."usuarioId" <> :uid
                       AND m."id" > COALESCE(l."ultimoMensajeLeidoId", 0)
                     GROUP BY m."salaId"`,
                    {
                        replacements: { uid, salaIds },
                        type: sequelize.QueryTypes.SELECT,
                    }
                ),
            ])
            : [[], []];

        const lecturaMap = new Map(lecturas.map((l) => [l.salaId, l]));
        const noLeidosMap = new Map(conteos.map((r) => [Number(r.salaId), Number(r.noLeidos) || 0]));
        const usuariosMap = new Map(usuariosInternos.map((u) => [u.id, u]));

        const salas = salasDb.map((s) => {
            const lectura = lecturaMap.get(s.id);
            const noLeidos = noLeidosMap.get(s.id) || 0;
            let nombre = s.nombre;
            let subtitulo = null;
            let imagen = null;
            let otroUsuarioId = null;
            let participantesIds = null;

            if (s.tipo === 'GENERAL') {
                subtitulo = 'Chat grupal interno';
            } else if (s.tipo === 'GRUPO') {
                participantesIds = (s.participantes || []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
                const nombresMiembros = participantesIds.map((pid) => {
                    const u = usuariosMap.get(pid);
                    const n = u ? (nombreLimpio(u.empleado?.nombre, u.empleado?.apellido) || u.user) : null;
                    return n ? primerNombreDe(n) : null;
                }).filter(Boolean);
                subtitulo = nombresMiembros.length
                    ? `Grupo (${participantesIds.length}): ${nombresMiembros.join(', ')}`
                    : `Grupo (${participantesIds.length})`;
            } else if (s.tipo === 'DIRECTO') {
                const otroId = (s.participantes || []).map(Number).find((p) => p !== uid) ?? uid;
                const otro = usuariosMap.get(otroId);
                otroUsuarioId = otroId;
                nombre = otro
                    ? (nombreLimpio(otro.empleado?.nombre, otro.empleado?.apellido) || otro.user)
                    : s.nombre;
                subtitulo = otro?.empleado?.puestos?.map((p) => p.nombre).join(' · ') || 'Personal interno';
                imagen = normalizarImagenUrl(otro?.empleado?.imagen);
            } else if (s.tipo === 'CLIENTE_B2B') {
                nombre = nombreLimpio(s.cliente?.nombre) || s.nombre;
                subtitulo = s.cliente?.identificacion ? `Cliente B2B · ${s.cliente.identificacion}` : 'Cliente B2B';
                imagen = normalizarImagenUrl(s.cliente?.imagen);
            }

            return {
                id: s.id,
                tipo: s.tipo,
                clave: s.clave,
                nombre,
                subtitulo,
                imagen,
                clienteId: s.clienteId || null,
                otroUsuarioId,
                participantesIds,
                ultimoMensajeAt: s.ultimoMensajeAt,
                ultimoMensajeTexto: s.ultimoMensajeTexto,
                ultimoMensajeAutor: s.ultimoMensajeAutor,
                noLeidos,
                silenciado: Boolean(lectura?.silenciado),
                ultimoMensajeLeidoId: lectura?.ultimoMensajeLeidoId || 0,
            };
        });

        // Asegurar GENERAL siempre primero
        salas.sort((a, b) => {
            if (a.tipo === 'GENERAL') return -1;
            if (b.tipo === 'GENERAL') return 1;
            const fa = a.ultimoMensajeAt ? new Date(a.ultimoMensajeAt).getTime() : 0;
            const fb = b.ultimoMensajeAt ? new Date(b.ultimoMensajeAt).getTime() : 0;
            return fb - fa || a.id - b.id;
        });

        const contactosInternos = usuariosInternos
            .filter((u) => u.id === 1 || u.empleado?.estado === 'Activo')
            .map((u) => ({
                id: u.id,
                user: u.user,
                nombre: nombreLimpio(u.empleado?.nombre, u.empleado?.apellido) || u.user,
                puesto: u.empleado?.puestos?.map((p) => p.nombre).join(' · ') || (u.isAdmin ? 'Administrador' : 'Personal'),
                imagen: normalizarImagenUrl(u.empleado?.imagen),
            }))
            .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));

        const salaPorCliente = new Map(
            salas.filter((s) => s.tipo === 'CLIENTE_B2B' && s.clienteId).map((s) => [s.clienteId, s.id])
        );
        const clientesUnicosMap = new Map();
        for (const u of clientesConUsuario) {
            if (!u.cliente || clientesUnicosMap.has(u.cliente.id)) continue;
            clientesUnicosMap.set(u.cliente.id, {
                clienteId: u.cliente.id,
                nombre: nombreLimpio(u.cliente.nombre) || u.cliente.identificacion,
                identificacion: u.cliente.identificacion,
                imagen: normalizarImagenUrl(u.cliente.imagen),
                salaId: salaPorCliente.get(u.cliente.id) || null,
            });
        }
        const clientesB2B = [...clientesUnicosMap.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));

        const totalNoLeidos = salas.reduce((acc, s) => acc + (s.noLeidos || 0), 0);

        return NextResponse.json({
            salas,
            totalNoLeidos,
            salaPredeterminadaId: salaGeneral.id,
            puedeAtenderClientes: puedeClientes,
            contactosInternos,
            clientesB2B,
        });
    } catch (error) {
        console.error('[chat/salas GET] Error:', error);
        return NextResponse.json({ error: 'Error cargando salas de chat' }, { status: 500 });
    }
}

export async function POST(req) {
    try {
        const sesion = await getSesion();
        if (!sesion?.id) {
            return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
        }
        if (sesion.clienteId) {
            return NextResponse.json({ error: 'Los clientes no pueden crear salas' }, { status: 403 });
        }

        const uid = Number(sesion.id);
        const body = await req.json();
        const { tipo, destinatarioId, clienteId, nombre, participantes } = body || {};

        if (tipo === 'GRUPO') {
            const nombreGrupo = String(nombre || '').replace(/\s+/g, ' ').trim().slice(0, 80);
            if (nombreGrupo.length < 2) {
                return NextResponse.json({ error: 'Indica un nombre para el grupo (mínimo 2 caracteres)' }, { status: 400 });
            }
            const seleccionados = [...new Set((Array.isArray(participantes) ? participantes : []).map(Number))]
                .filter((n) => Number.isInteger(n) && n > 0 && n !== uid);
            if (seleccionados.length < 1) {
                return NextResponse.json({ error: 'Selecciona al menos un compañero para el grupo' }, { status: 400 });
            }
            const validos = await User.findAll({
                where: { id: { [Op.in]: seleccionados }, clienteId: null },
                attributes: ['id'],
            });
            const idsFinales = [uid, ...validos.map((u) => Number(u.id))];
            if (idsFinales.length < 2) {
                return NextResponse.json({ error: 'No se encontraron compañeros válidos' }, { status: 400 });
            }

            const clave = `grupo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            const sala = await ChatSala.create({
                tipo: 'GRUPO',
                clave,
                nombre: nombreGrupo,
                participantes: idsFinales,
            });

            await emitirACanales(
                idsFinales.map((idM) => `private-chat-user-${idM}`),
                'chat:sala-nueva',
                { salaId: sala.id }
            );

            return NextResponse.json({ sala }, { status: 201 });
        }

        if (tipo === 'DIRECTO') {
            const targetId = Number(destinatarioId);
            if (!Number.isInteger(targetId) || targetId <= 0 || targetId === uid) {
                return NextResponse.json({ error: 'Destinatario inválido' }, { status: 400 });
            }
            const target = await User.findByPk(targetId, {
                attributes: ['id', 'user', 'clienteId'],
                include: [{ model: Empleado, as: 'empleado', attributes: ['nombre', 'apellido', 'imagen', 'estado'] }],
            });
            if (!target || target.clienteId) {
                return NextResponse.json({ error: 'Usuario interno no encontrado' }, { status: 404 });
            }

            const [a, b] = [uid, targetId].sort((x, y) => x - y);
            const clave = `dm-${a}-${b}`;
            const nombreTarget = nombreLimpio(target.empleado?.nombre, target.empleado?.apellido) || target.user;
            const [sala] = await ChatSala.findOrCreate({
                where: { clave },
                defaults: {
                    tipo: 'DIRECTO',
                    clave,
                    nombre: nombreTarget,
                    participantes: [a, b],
                },
            });
            return NextResponse.json({ sala });
        }

        if (tipo === 'CLIENTE_B2B') {
            if (!puedeAtenderClientesB2B(sesion)) {
                return NextResponse.json({ error: 'Solo administración puede abrir chats con clientes B2B' }, { status: 403 });
            }
            const cid = Number(clienteId);
            if (!Number.isInteger(cid) || cid <= 0) {
                return NextResponse.json({ error: 'clienteId inválido' }, { status: 400 });
            }
            const sala = await asegurarSalaCliente(cid);
            if (!sala) {
                return NextResponse.json({ error: 'Cliente no encontrado' }, { status: 404 });
            }
            return NextResponse.json({ sala });
        }

        return NextResponse.json({ error: 'Tipo de sala inválido' }, { status: 400 });
    } catch (error) {
        console.error('[chat/salas POST] Error:', error);
        return NextResponse.json({ error: 'Error creando sala de chat' }, { status: 500 });
    }
}
