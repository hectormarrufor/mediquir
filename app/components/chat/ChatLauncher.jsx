'use client';

// Entrada al chat desde la barra superior: un solo botón con el total de mensajes sin leer.
// Sustituye a los globos flotantes de la esquina inferior derecha, que tapaban contenido y se
// multiplicaban por cada sala. El panel del chat lo sigue montando <ChatFlotante /> en el layout,
// que escucha el evento global para abrirse o cerrarse.
import { useQuery } from '@tanstack/react-query';
import { ActionIcon, Indicator, Tooltip } from '@mantine/core';
import { IconMessageCircle } from '@tabler/icons-react';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/hooks/useAuth';
import navClasses from '../nav/navigation.module.css';

export default function ChatLauncher() {
    const pathname = usePathname();
    const { user, loading, isAuthenticated } = useAuth();

    const habilitado = Boolean(isAuthenticated && !loading && user?.id && pathname !== '/login');
    const esCliente = Boolean(user?.clienteId);

    // Misma clave que usa ChatFlotante: React Query comparte la caché, así el contador del header
    // también se actualiza cuando el chat inyecta mensajes nuevos.
    const { data } = useQuery({
        queryKey: ['chat-salas'],
        enabled: habilitado,
        staleTime: 30_000,
        queryFn: async () => {
            const res = await fetch('/api/chat/salas');
            if (!res.ok) throw new Error('Error cargando chats');
            return res.json();
        },
    });

    if (!habilitado) return null;

    const noLeidos = Number(data?.totalNoLeidos || 0);
    const etiqueta = esCliente ? 'Chat con administración' : 'Chat del equipo';

    const alternar = () => {
        window.dispatchEvent(new CustomEvent('mediquir:alternar-chat'));
    };

    return (
        <Tooltip label={noLeidos > 0 ? `${etiqueta} · ${noLeidos} sin leer` : etiqueta} position="bottom" withArrow>
            <Indicator
                color="brand.6"
                size={noLeidos > 0 ? 18 : 0}
                label={noLeidos > 99 ? '99+' : noLeidos}
                offset={6}
                disabled={noLeidos === 0}
            >
                <ActionIcon
                    variant="transparent"
                    className={navClasses.iconBtn}
                    size={40}
                    radius="xl"
                    aria-label={noLeidos > 0 ? `${etiqueta}, ${noLeidos} sin leer` : etiqueta}
                    onClick={alternar}
                >
                    <IconMessageCircle size={22} stroke={1.6} />
                </ActionIcon>
            </Indicator>
        </Tooltip>
    );
}
