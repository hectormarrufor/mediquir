import { NextResponse } from 'next/server';
import { ChatSala, ChatMensaje } from '@/models';
import { getSesion } from '@/app/api/notificaciones/_lib';
import { puedeAccederSala, obtenerDestinatariosSala } from '@/app/api/_lib/chat';
import { emitirACanales } from '@/app/api/_lib/realtime';
import { rolDe } from '@/app/constants/roles';

export async function DELETE(_req, { params }) {
    try {
        const sesion = await getSesion();
        if (!sesion?.id) {
            return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
        }

        const { id, mensajeId } = await params;
        const salaId = Number(id);
        const msgId = Number(mensajeId);
        if (!Number.isInteger(salaId) || !Number.isInteger(msgId)) {
            return NextResponse.json({ error: 'Identificadores inválidos' }, { status: 400 });
        }

        const [sala, mensaje] = await Promise.all([
            ChatSala.findByPk(salaId),
            ChatMensaje.findByPk(msgId),
        ]);

        if (!sala || !puedeAccederSala(sesion, sala)) {
            return NextResponse.json({ error: 'Sin acceso a esta sala' }, { status: 403 });
        }
        if (!mensaje || Number(mensaje.salaId) !== salaId) {
            return NextResponse.json({ error: 'Mensaje no encontrado' }, { status: 404 });
        }

        const esAutor = Number(mensaje.usuarioId) === Number(sesion.id);
        const esAdmin = !sesion.clienteId && rolDe(sesion) === 'admin';
        if (!esAutor && !esAdmin) {
            return NextResponse.json({ error: 'No puedes eliminar este mensaje' }, { status: 403 });
        }

        await mensaje.update({
            eliminado: true,
            texto: '',
            adjuntoUrl: null,
            adjuntoNombre: null,
            adjuntoTipo: null,
            adjuntoTamano: null,
        });

        const destinatarioIds = await obtenerDestinatariosSala(sala);
        const canales = [...new Set([...destinatarioIds, Number(sesion.id)])].map((uid) => `private-chat-user-${uid}`);
        await emitirACanales(canales, 'chat:eliminado', { salaId, mensajeId: msgId });

        return NextResponse.json({ success: true, mensajeId: msgId });
    } catch (error) {
        console.error('[chat/mensajes DELETE] Error:', error);
        return NextResponse.json({ error: 'Error eliminando mensaje' }, { status: 500 });
    }
}
