'use client';

// Globos del chat dentro de la barra superior: uno por sala, con la misma imagen que tenían los
// globos flotantes (WhatsApp para el equipo, la foto del empleado en los privados, el icono del grupo).
// El panel lo sigue montando <ChatFlotante /> en el layout: aquí solo se le pide abrir la sala.
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Avatar, Box, Tooltip } from '@mantine/core';
import { IconBrandWhatsapp, IconBuildingStore, IconUsersGroup } from '@tabler/icons-react';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/hooks/useAuth';
import classes from './chat.module.css';

const MAX_GLOBOS = 7;

export default function ChatLauncher() {
    const pathname = usePathname();
    const { user, loading, isAuthenticated } = useAuth();

    const habilitado = Boolean(isAuthenticated && !loading && user?.id && pathname !== '/login');
    const esCliente = Boolean(user?.clienteId);

    // Misma clave que usa ChatFlotante: React Query comparte la caché, así los globos también se
    // actualizan cuando el chat inyecta mensajes nuevos o marca una sala como leída.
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

    // Sala abierta y quiénes están en línea: ChatFlotante los avisa por eventos globales.
    const [estado, setEstado] = useState({ abierto: false, salaActivaId: null });
    const [onlineIds, setOnlineIds] = useState(() => new Set());

    useEffect(() => {
        const alEstado = (e) => setEstado({
            abierto: Boolean(e?.detail?.abierto),
            salaActivaId: e?.detail?.salaActivaId ?? null,
        });
        const alOnline = (e) => setOnlineIds(new Set(Array.isArray(e?.detail?.ids) ? e.detail.ids.map(Number) : []));
        window.addEventListener('mediquir:chat-estado', alEstado);
        window.addEventListener('mediquir:chat-online', alOnline);
        return () => {
            window.removeEventListener('mediquir:chat-estado', alEstado);
            window.removeEventListener('mediquir:chat-online', alOnline);
        };
    }, []);

    if (!habilitado) return null;

    const salas = data?.salas || [];
    const totalNoLeidos = Number(data?.totalNoLeidos || 0);
    // Mientras no llegan las salas se muestra el globo principal (el equipo o administración).
    const globos = salas.length > 0 ? salas.slice(0, MAX_GLOBOS) : [{
        id: 'default',
        tipo: esCliente ? 'CLIENTE_B2B' : 'GENERAL',
        nombre: esCliente ? 'Administración' : 'Equipo Mediquir',
        noLeidos: totalNoLeidos,
    }];

    const abrir = (s) => {
        if (s.id === 'default') {
            window.dispatchEvent(new CustomEvent('mediquir:alternar-chat'));
            return;
        }
        // Si la sala ya está abierta, ChatFlotante la cierra (como hacían los globos flotantes).
        window.dispatchEvent(new CustomEvent('mediquir:alternar-chat', { detail: { salaId: s.id } }));
    };

    return (
        <Box className={classes.cabeceraChat} role="group" aria-label="Chats">
            {globos.map((s) => {
                const esPrincipal = s.tipo === 'GENERAL' || (esCliente && s.tipo === 'CLIENTE_B2B');
                const esGrupo = s.tipo === 'GRUPO';
                const esDirecto = s.tipo === 'DIRECTO';
                const esB2BStaff = !esCliente && s.tipo === 'CLIENTE_B2B';
                const estaActiva = estado.abierto && Number(estado.salaActivaId) === Number(s.id);
                const estaOnline = esDirecto && s.otroUsuarioId && onlineIds.has(Number(s.otroUsuarioId));
                const noLeidos = Number(s.noLeidos) || 0;
                const tooltip = s.subtitulo ? `${s.nombre} · ${s.subtitulo}` : s.nombre;

                return (
                    <Tooltip key={s.id} label={tooltip} position="bottom" withArrow openDelay={250}>
                        <button
                            type="button"
                            className={[
                                classes.cabeceraBtn,
                                !esPrincipal ? classes.cabeceraBtnSecundario : '',
                                esGrupo ? classes.cabeceraBtnGrupo : '',
                                estaActiva ? classes.cabeceraBtnActivo : '',
                            ].filter(Boolean).join(' ')}
                            onClick={() => abrir(s)}
                            aria-label={noLeidos > 0 ? `Abrir chat ${s.nombre}, ${noLeidos} sin leer` : `Abrir chat ${s.nombre}`}
                        >
                            {esPrincipal && <IconBrandWhatsapp size={20} stroke={1.9} />}
                            {esGrupo && <IconUsersGroup size={18} stroke={1.9} />}
                            {esDirecto && (
                                <Avatar src={s.imagen || undefined} size="100%" radius="xl" color="cyan" style={{ width: '100%', height: '100%' }}>
                                    {String(s.nombre || '?').slice(0, 2).toUpperCase()}
                                </Avatar>
                            )}
                            {esB2BStaff && (
                                <Avatar src={s.imagen || undefined} size="100%" radius="xl" color="indigo" style={{ width: '100%', height: '100%' }}>
                                    <IconBuildingStore size={17} />
                                </Avatar>
                            )}
                            {estaOnline && <span className={classes.cabeceraOnline} />}
                            {noLeidos > 0 && (
                                <span className={classes.cabeceraBadge}>{noLeidos > 99 ? '99+' : noLeidos}</span>
                            )}
                        </button>
                    </Tooltip>
                );
            })}
        </Box>
    );
}
