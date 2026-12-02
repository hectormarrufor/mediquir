import { NextResponse } from 'next/server';
import { QueryTypes } from 'sequelize';
import { ChatSala, User, Empleado, Cliente, sequelize } from '@/models';
import { getSesion } from '@/app/api/notificaciones/_lib';
import {
    puedeAccederSala,
    marcarSalaLeida,
    upsertLectura,
    nombreLimpio,
    primerNombreDe,
} from '@/app/api/_lib/chat';
import { emitirACanales } from '@/app/api/_lib/realtime';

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

        let ultimoMensajeId = null;
        try {
            const body = await req.json();
            if (body?.ultimoMensajeId) ultimoMensajeId = Number(body.ultimoMensajeId);
        } catch {
            // Body opcional
        }

        const uid = Number(sesion.id);
        const { ultimoMensajeLeidoId, cambio } = await marcarSalaLeida(salaId, uid, ultimoMensajeId);

        const urlsSala = [`/superuser?chat=${salaId}`, `/b2b?chat=${salaId}`];
        await sequelize.query(
            `INSERT INTO "NotificacionesLeidas" ("notificacionId", "usuarioId", "leidaAt")
             SELECT n."id", :uid, NOW()
             FROM "Notificaciones" n
             WHERE n."usuarioId" = :uid
               AND n."url" IN (:urls)
               AND NOT EXISTS (
                   SELECT 1 FROM "NotificacionesLeidas" l
                   WHERE l."notificacionId" = n."id" AND l."usuarioId" = :uid
               )
             ON CONFLICT ("notificacionId", "usuarioId") DO NOTHING`,
            { replacements: { uid, urls: urlsSala }, type: QueryTypes.INSERT }
        ).catch((err) => {
            console.error('[chat/leer POST] Error marcando NotificacionesLeidas:', err?.message || err);
        });

        if (cambio && ultimoMensajeLeidoId > 0) {
            const usuario = await User.findByPk(uid, {
                attributes: ['id', 'user', 'clienteId'],
                include: [
                    { model: Empleado, as: 'empleado', attributes: ['nombre', 'apellido'] },
                    { model: Cliente, as: 'cliente', attributes: ['id', 'nombre'] },
                ],
            });
            const esCli = Boolean(usuario?.clienteId || usuario?.cliente);
            const nombreBase = esCli
                ? (nombreLimpio(usuario?.cliente?.nombre) || usuario?.user || `Cliente #${usuario?.clienteId}`)
                : (nombreLimpio(usuario?.empleado?.nombre, usuario?.empleado?.apellido) || sesion.nombre || usuario?.user || 'Equipo Mediquir');
            const nombre = sala.tipo === 'CLIENTE_B2B' && !esCli ? `${nombreBase} (Administración)` : nombreBase;

            await emitirACanales([`presence-chat-sala-${salaId}`], 'chat:leido', {
                salaId,
                usuarioId: uid,
                nombre,
                primerNombre: primerNombreDe(nombreBase),
                ultimoMensajeLeidoId,
                leidoAt: new Date().toISOString(),
            });
        }

        return NextResponse.json({ success: true, ultimoMensajeLeidoId, cambio });
    } catch (error) {
        console.error('[chat/leer POST] Error:', error);
        return NextResponse.json({ error: 'Error marcando lectura' }, { status: 500 });
    }
}

export async function PATCH(req, { params }) {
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
        const silenciado = Boolean(body?.silenciado);
        await upsertLectura(salaId, Number(sesion.id), { silenciado });

        return NextResponse.json({ success: true, silenciado });
    } catch (error) {
        console.error('[chat/leer PATCH] Error:', error);
        return NextResponse.json({ error: 'Error actualizando preferencia' }, { status: 500 });
    }
}
