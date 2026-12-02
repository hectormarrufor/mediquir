import { NextResponse } from 'next/server';
import { ChatSala } from '@/models';
import { getSesion } from '@/app/api/notificaciones/_lib';
import { puedeAccederSala, marcarSalaLeida, upsertLectura } from '@/app/api/_lib/chat';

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

        const ultimoLeido = await marcarSalaLeida(salaId, Number(sesion.id), ultimoMensajeId);
        return NextResponse.json({ success: true, ultimoMensajeLeidoId: ultimoLeido });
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
