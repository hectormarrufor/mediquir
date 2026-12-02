import { NextResponse } from 'next/server';
import { ChatSala, User, Empleado, Cliente } from '@/models';
import { getSesion } from '@/app/api/notificaciones/_lib';
import { puedeAccederSala, nombreLimpio } from '@/app/api/_lib/chat';
import { emitirACanales } from '@/app/api/_lib/realtime';

export async function POST(_req, { params }) {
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

        const [sala, usuario] = await Promise.all([
            ChatSala.findByPk(salaId),
            User.findByPk(Number(sesion.id), {
                attributes: ['id', 'user', 'clienteId'],
                include: [
                    { model: Empleado, as: 'empleado', attributes: ['nombre', 'apellido'] },
                    { model: Cliente, as: 'cliente', attributes: ['nombre'] },
                ],
            }),
        ]);

        if (!sala || !puedeAccederSala(sesion, sala)) {
            return NextResponse.json({ error: 'Sin acceso a esta sala' }, { status: 403 });
        }

        const nombre = usuario?.clienteId
            ? (nombreLimpio(usuario.cliente?.nombre) || usuario.user || 'Cliente')
            : (nombreLimpio(usuario?.empleado?.nombre, usuario?.empleado?.apellido) || sesion.nombre || 'Compañero');

        await emitirACanales([`presence-chat-sala-${salaId}`], 'chat:typing', {
            salaId,
            usuarioId: Number(sesion.id),
            nombre,
        });

        return NextResponse.json({ success: true });
    } catch (error) {
        console.error('[chat/typing POST] Error:', error);
        return NextResponse.json({ error: 'Error notificando escritura' }, { status: 500 });
    }
}
