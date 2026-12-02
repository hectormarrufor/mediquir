'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import {
    ActionIcon,
    Avatar,
    Box,
    Button,
    Center,
    Group,
    Image,
    Loader,
    Modal,
    Paper,
    Popover,
    Stack,
    Text,
    Textarea,
    Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
    IconArrowDown,
    IconArrowLeft,
    IconBell,
    IconBellOff,
    IconChecks,
    IconCornerUpLeft,
    IconDownload,
    IconFileText,
    IconLayoutSidebarLeftCollapse,
    IconLayoutSidebarLeftExpand,
    IconMaximize,
    IconMinimize,
    IconMoodSmile,
    IconPaperclip,
    IconSend,
    IconTrash,
    IconUsersGroup,
    IconVolume,
    IconVolumeOff,
    IconX,
} from '@tabler/icons-react';
import { ZONA_CARACAS, fechaCaracas } from '@/app/constants/hora';
import { OPCIONES_SONIDO_CHAT } from './sonidoChat';
import classes from './chat.module.css';

const COLORES_AUTOR = [
    '#0f766e', '#1d4ed8', '#7e22ce', '#b45309', '#be123c', '#0369a1', '#4d7c0f', '#9333ea',
];

const EMOJIS_CHAT = {
    caras: ['😀', '😁', '😂', '🤣', '😊', '😍', '😉', '😎', '🤔', '😅', '😢', '😡', '🥳', '🤯', '🙏', '👍', '👎', '👏', '🤝', '👌', '💪', '🙌', '❤️', '🔥'],
    trabajo: ['✅', '❌', '⚠️', '📌', '📦', '🚚', '🧾', '💵', '💰', '📞', '📱', '🏥', '🩺', '💊', '🩹', '💉', '🧪', '🧤', '😷', '⏰', '📅', '📝', '🎉', '⭐'],
};

function colorAutor(usuarioId) {
    const idx = Math.abs(Number(usuarioId) || 0) % COLORES_AUTOR.length;
    return COLORES_AUTOR[idx];
}

function etiquetaDia(fechaStr) {
    const diaMsg = fechaCaracas(fechaStr);
    const hoy = fechaCaracas();
    const ayer = fechaCaracas(Date.now() - 86_400_000);
    if (diaMsg === hoy) return 'Hoy';
    if (diaMsg === ayer) return 'Ayer';
    return new Date(fechaStr).toLocaleDateString('es-VE', {
        timeZone: ZONA_CARACAS,
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
    });
}

function horaMensaje(fechaStr) {
    try {
        return new Date(fechaStr).toLocaleTimeString('es-VE', {
            timeZone: ZONA_CARACAS,
            hour: '2-digit',
            minute: '2-digit',
            hour12: true,
        });
    } catch {
        return '';
    }
}

function formatearTamano(bytes) {
    if (!bytes) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function renderTextoConFormato(texto) {
    if (!texto) return null;
    // Separa URLs y menciones @Palabra
    const regex = /(https?:\/\/[^\s]+|@[A-Za-zÁÉÍÓÚáéíóúÑñ0-9._-]+(?:\s+[A-Za-zÁÉÍÓÚáéíóúÑñ0-9._-]+)?)/g;
    const partes = String(texto).split(regex);
    return partes.map((parte, idx) => {
        if (/^https?:\/\//i.test(parte)) {
            return (
                <a
                    key={idx}
                    href={parte}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: '#0284c7', textDecoration: 'underline' }}
                >
                    {parte}
                </a>
            );
        }
        if (parte.startsWith('@') && parte.length > 1) {
            return (
                <span key={idx} className={classes.mencionTag}>
                    {parte}
                </span>
            );
        }
        return <React.Fragment key={idx}>{parte}</React.Fragment>;
    });
}

export default function ChatConversacion({
    sala,
    miUsuarioId,
    esCliente,
    esAdmin,
    mostrarToggleSidebar,
    sidebarAbierta,
    onToggleSidebar,
    pantallaCompleta = false,
    onTogglePantallaCompleta,
    onVolverLista,
    onCerrar,
    onlineUserIds = new Set(),
    onlineUsuarios = [],
    typingUsuarios = [],
    miembrosEnSala = [],
    contactosInternos = [],
    silenciado = false,
    onToggleSilencio,
    modoSonido = 'latido',
    onCambiarSonido,
    onProbarSonido,
    onMarcarLeida,
    onMensajeEnviado,
}) {
    const queryClient = useQueryClient();
    const viewportRef = useRef(null);
    const fileInputRef = useRef(null);
    const textareaRef = useRef(null);
    const prevScrollRef = useRef(null);
    const prevLastIdRef = useRef(null);
    const ultimoTypingEmitRef = useRef(0);
    const ultimoMarcadoRef = useRef(null);

    const [texto, setTexto] = useState('');
    const [respondeA, setRespondeA] = useState(null);
    const [adjunto, setAdjunto] = useState(null);
    const [subiendoAdjunto, setSubiendoAdjunto] = useState(false);
    const [enviando, setEnviando] = useState(false);
    const [imagenVisor, setImagenVisor] = useState(null);
    const [mostrarBajar, setMostrarBajar] = useState(false);
    const [mencionesSeleccionadas, setMencionesSeleccionadas] = useState([]);
    const [mentionMatch, setMentionMatch] = useState(null); // { start, end, query }
    const [emojisAbierto, setEmojisAbierto] = useState(false);
    const [categoriaEmoji, setCategoriaEmoji] = useState('caras');

    const queryKey = useMemo(() => ['chat-mensajes', sala?.id], [sala?.id]);

    const {
        data,
        isLoading,
        isFetchingNextPage,
        hasNextPage,
        fetchNextPage,
    } = useInfiniteQuery({
        queryKey,
        enabled: Boolean(sala?.id),
        initialPageParam: null,
        staleTime: 15_000,
        queryFn: async ({ pageParam }) => {
            const url = pageParam
                ? `/api/chat/salas/${sala.id}/mensajes?limit=40&cursor=${pageParam}`
                : `/api/chat/salas/${sala.id}/mensajes?limit=40`;
            const res = await fetch(url);
            if (!res.ok) throw new Error('No se pudieron cargar los mensajes');
            return res.json();
        },
        getNextPageParam: (lastPage) => (lastPage?.hayMas ? lastPage.nextCursor : undefined),
    });

    const lecturas = useMemo(
        () => (Array.isArray(data?.pages?.[0]?.lecturas) ? data.pages[0].lecturas : []),
        [data]
    );

    const mensajes = useMemo(() => {
        if (!data?.pages?.length) return [];
        const vistos = new Set();
        const salida = [];
        const paginasOrdenadas = [...data.pages].reverse();
        for (const p of paginasOrdenadas) {
            for (const m of (p.mensajes || [])) {
                if (!vistos.has(m.id)) {
                    vistos.add(m.id);
                    salida.push(m);
                }
            }
        }
        return salida;
    }, [data]);

    const scrollAlFondo = useCallback((smooth = false) => {
        const el = viewportRef.current;
        if (!el) return;
        el.scrollTo({
            top: el.scrollHeight,
            behavior: smooth ? 'smooth' : 'auto',
        });
        setMostrarBajar(false);
    }, []);

    // Reset al cambiar de sala
    useEffect(() => {
        prevLastIdRef.current = null;
        prevScrollRef.current = null;
        ultimoMarcadoRef.current = null;
        setRespondeA(null);
        setAdjunto(null);
        setMentionMatch(null);
        setMencionesSeleccionadas([]);
        setMostrarBajar(false);
        setEmojisAbierto(false);
    }, [sala?.id]);

    const insertarEmoji = useCallback((emoji) => {
        const ta = textareaRef.current;
        const start = ta?.selectionStart ?? texto.length;
        const end = ta?.selectionEnd ?? start;
        const next = `${texto.slice(0, start)}${emoji}${texto.slice(end)}`;
        const nuevaPos = start + emoji.length;
        setTexto(next);
        requestAnimationFrame(() => {
            const el = textareaRef.current;
            if (!el) return;
            el.focus();
            if (typeof el.setSelectionRange === 'function') {
                el.setSelectionRange(nuevaPos, nuevaPos);
            }
        });
    }, [texto]);

    // Al abrir mensajes nuevos de otro usuario en pantalla visible, asegurar confirmación de lectura
    useEffect(() => {
        if (!sala?.id || !mensajes.length || !onMarcarLeida) return;
        const ultimo = mensajes[mensajes.length - 1];
        if (!ultimo?.id || Number(ultimo.usuarioId) === Number(miUsuarioId)) return;
        const clave = `${sala.id}:${ultimo.id}`;
        if (ultimoMarcadoRef.current === clave || document.hidden) return;
        ultimoMarcadoRef.current = clave;
        onMarcarLeida(sala.id, ultimo.id);
    }, [sala?.id, mensajes, miUsuarioId, onMarcarLeida]);

    // Auto-scroll inicial o al llegar un mensaje nuevo (si estaba cerca del fondo o lo envié yo)
    useEffect(() => {
        const el = viewportRef.current;
        if (!el || !mensajes.length) return;

        // Restaurar posición tras cargar mensajes antiguos
        if (prevScrollRef.current !== null) {
            const diff = el.scrollHeight - prevScrollRef.current;
            el.scrollTop = diff;
            prevScrollRef.current = null;
            return;
        }

        const ultimo = mensajes[mensajes.length - 1];
        const prevUltimoId = prevLastIdRef.current;
        prevLastIdRef.current = ultimo.id;

        if (prevUltimoId === null) {
            requestAnimationFrame(() => scrollAlFondo(false));
            return;
        }

        if (ultimo.id !== prevUltimoId) {
            const distanciaFondo = el.scrollHeight - el.scrollTop - el.clientHeight;
            if (distanciaFondo < 160 || Number(ultimo.usuarioId) === Number(miUsuarioId)) {
                requestAnimationFrame(() => scrollAlFondo(true));
            } else {
                setMostrarBajar(true);
            }
        }
    }, [mensajes, miUsuarioId, scrollAlFondo]);

    const alHacerScroll = () => {
        const el = viewportRef.current;
        if (!el) return;
        const distanciaFondo = el.scrollHeight - el.scrollTop - el.clientHeight;
        setMostrarBajar(distanciaFondo > 180);
    };

    const cargarAnteriores = async () => {
        const el = viewportRef.current;
        if (el) prevScrollRef.current = el.scrollHeight;
        await fetchNextPage();
    };

    const emitirTyping = useCallback(() => {
        if (!sala?.id) return;
        const ahora = Date.now();
        if (ahora - ultimoTypingEmitRef.current < 2500) return;
        ultimoTypingEmitRef.current = ahora;
        fetch(`/api/chat/salas/${sala.id}/typing`, { method: 'POST' }).catch(() => {});
    }, [sala?.id]);

    const actualizarDeteccionMencion = (valor, cursorPos) => {
        if (esCliente || !['GENERAL', 'GRUPO'].includes(sala?.tipo)) {
            setMentionMatch(null);
            return;
        }
        const antes = valor.slice(0, cursorPos);
        const match = /(^|\s)@([^\s@]{0,25})$/.exec(antes);
        if (match) {
            const start = cursorPos - match[2].length - 1;
            setMentionMatch({ start, end: cursorPos, query: match[2].toLowerCase() });
        } else {
            setMentionMatch(null);
        }
    };

    const sugerenciasMencion = useMemo(() => {
        if (!mentionMatch) return [];
        const permitidos = sala?.tipo === 'GRUPO' && Array.isArray(sala?.participantesIds)
            ? new Set(sala.participantesIds.map(Number))
            : null;
        return contactosInternos
            .filter((c) => Number(c.id) !== Number(miUsuarioId))
            .filter((c) => !permitidos || permitidos.has(Number(c.id)))
            .filter((c) => !mentionMatch.query || c.nombre.toLowerCase().includes(mentionMatch.query) || c.user.toLowerCase().includes(mentionMatch.query))
            .slice(0, 6);
    }, [mentionMatch, contactosInternos, miUsuarioId, sala?.tipo, sala?.participantesIds]);

    const insertarMencion = (contacto) => {
        if (!mentionMatch) return;
        const etiqueta = `@${contacto.nombre} `;
        const nuevoTexto = texto.slice(0, mentionMatch.start) + etiqueta + texto.slice(mentionMatch.end);
        setTexto(nuevoTexto);
        setMencionesSeleccionadas((prev) => [...new Set([...prev, Number(contacto.id)])]);
        setMentionMatch(null);
        requestAnimationFrame(() => textareaRef.current?.focus());
    };

    const subirArchivo = async (file) => {
        if (!file) return;
        if (file.size > 8 * 1024 * 1024) {
            notifications.show({ title: 'Archivo muy grande', message: 'El límite es de 8 MB.', color: 'red' });
            return;
        }
        setSubiendoAdjunto(true);
        try {
            const formData = new FormData();
            formData.append('file', file);
            const res = await fetch('/api/chat/adjunto', { method: 'POST', body: formData });
            const json = await res.json();
            if (!res.ok) throw new Error(json.error || 'Error subiendo archivo');
            setAdjunto(json);
        } catch (err) {
            notifications.show({ title: 'Error', message: err.message, color: 'red' });
        } finally {
            setSubiendoAdjunto(false);
        }
    };

    const manejarPaste = (e) => {
        const items = e.clipboardData?.items;
        if (!items) return;
        for (const item of items) {
            if (item.type?.startsWith('image/')) {
                const file = item.getAsFile();
                if (file) {
                    e.preventDefault();
                    subirArchivo(file);
                    break;
                }
            }
        }
    };

    const enviarMensaje = async () => {
        const limpio = texto.trim();
        if ((!limpio && !adjunto) || enviando || subiendoAdjunto || !sala?.id) return;

        setEnviando(true);
        const mencionesFinales = mencionesSeleccionadas.filter((uid) => {
            const c = contactosInternos.find((x) => Number(x.id) === uid);
            return c && limpio.includes(`@${c.nombre}`);
        });

        try {
            const res = await fetch(`/api/chat/salas/${sala.id}/mensajes`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    texto: limpio,
                    adjunto,
                    respondeAId: respondeA?.id || null,
                    menciones: mencionesFinales,
                }),
            });
            const json = await res.json();
            if (!res.ok) throw new Error(json.error || 'No se pudo enviar');

            setTexto('');
            setAdjunto(null);
            setRespondeA(null);
            setMencionesSeleccionadas([]);
            setMentionMatch(null);

            if (json.mensaje) {
                onMensajeEnviado?.(sala.id, json.mensaje);
            }
            requestAnimationFrame(() => scrollAlFondo(true));
        } catch (err) {
            notifications.show({ title: 'Error enviando mensaje', message: err.message, color: 'red' });
        } finally {
            setEnviando(false);
        }
    };

    const eliminarMensaje = async (msg) => {
        if (!sala?.id || !msg?.id) return;
        try {
            const res = await fetch(`/api/chat/salas/${sala.id}/mensajes/${msg.id}`, {
                method: 'DELETE',
            });
            if (!res.ok) {
                const json = await res.json().catch(() => ({}));
                throw new Error(json.error || 'No se pudo eliminar');
            }
            queryClient.setQueryData(queryKey, (old) => {
                if (!old?.pages) return old;
                return {
                    ...old,
                    pages: old.pages.map((p) => ({
                        ...p,
                        mensajes: (p.mensajes || []).map((m) =>
                            m.id === msg.id ? { ...m, eliminado: true, texto: '', adjuntoUrl: null, adjuntoNombre: null } : m
                        ),
                    })),
                };
            });
        } catch (err) {
            notifications.show({ title: 'Error', message: err.message, color: 'red' });
        }
    };

    const irAMensajeCitado = (msgId) => {
        const target = viewportRef.current?.querySelector(`[data-msg-id="${msgId}"]`);
        if (target) {
            target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
    };

    // Estado de cabecera
    const estadoSubtitulo = useMemo(() => {
        const otrosEscribiendo = typingUsuarios.filter((u) => Number(u.usuarioId) !== Number(miUsuarioId));
        if (otrosEscribiendo.length === 1) {
            return `${otrosEscribiendo[0].nombre} está escribiendo...`;
        }
        if (otrosEscribiendo.length > 1) {
            return `${otrosEscribiendo.length} personas están escribiendo...`;
        }
        if (sala?.tipo === 'GENERAL') {
            if (onlineUsuarios.length > 0) {
                const nombresOnline = onlineUsuarios.map((u) => u.primerNombre);
                return `En línea (${nombresOnline.length}): ${nombresOnline.join(', ')}`;
            }
            const nombresEnChat = miembrosEnSala
                .map((m) => String(m.nombre || '').trim().split(/\s+/)[0])
                .filter(Boolean);
            if (nombresEnChat.length > 0) {
                return `En línea (${nombresEnChat.length}): ${nombresEnChat.join(', ')}`;
            }
            if (onlineUserIds.size > 0) {
                return `${onlineUserIds.size} en línea`;
            }
            return 'Chat grupal interno';
        }
        if (sala?.tipo === 'DIRECTO' && sala?.otroUsuarioId) {
            return onlineUserIds.has(Number(sala.otroUsuarioId)) ? 'En línea' : (sala.subtitulo || 'Personal interno');
        }
        if (sala?.tipo === 'CLIENTE_B2B') {
            const otros = miembrosEnSala.filter((m) => Number(m.id) !== Number(miUsuarioId));
            return otros.length ? 'Conectado ahora' : (esCliente ? 'Administración Mediquir' : 'Cliente B2B');
        }
        return sala?.subtitulo || '';
    }, [typingUsuarios, miUsuarioId, sala, miembrosEnSala, onlineUserIds, onlineUsuarios, esCliente]);

    if (!sala) {
        return (
            <Center flex={1} bg="#efeae2" p="xl">
                <Text c="dimmed" size="sm">Selecciona una conversación para comenzar</Text>
            </Center>
        );
    }

    return (
        <Box className={classes.chatColumna}>
            {/* CABECERA */}
            <Box className={classes.chatHeader}>
                <Group gap={8} wrap="nowrap" style={{ minWidth: 0, flex: 1 }}>
                    {onVolverLista && (
                        <ActionIcon
                            variant="subtle"
                            color="gray.0"
                            size="sm"
                            radius="xl"
                            hiddenFrom="sm"
                            onClick={onVolverLista}
                            aria-label="Volver a salas"
                        >
                            <IconArrowLeft size={18} />
                        </ActionIcon>
                    )}

                    {mostrarToggleSidebar && (
                        <Tooltip label={sidebarAbierta ? 'Ocultar lista' : 'Mostrar salas'} withArrow>
                            <ActionIcon
                                variant="subtle"
                                color="gray.0"
                                size="sm"
                                radius="xl"
                                visibleFrom="sm"
                                onClick={onToggleSidebar}
                                aria-label="Alternar lista de salas"
                            >
                                {sidebarAbierta ? <IconLayoutSidebarLeftCollapse size={18} /> : <IconLayoutSidebarLeftExpand size={18} />}
                            </ActionIcon>
                        </Tooltip>
                    )}

                    <Avatar
                        src={sala.imagen || undefined}
                        radius="xl"
                        size={36}
                        color="teal.2"
                        variant="filled"
                    >
                        {sala.tipo === 'GENERAL' || sala.tipo === 'GRUPO' ? <IconUsersGroup size={18} color="#075e54" /> : String(sala.nombre || '?').slice(0, 2).toUpperCase()}
                    </Avatar>

                    <Box style={{ minWidth: 0, flex: 1 }}>
                        <Text fw={700} size="sm" truncate c="#ffffff">
                            {sala.nombre}
                        </Text>
                        <Tooltip label={estadoSubtitulo} disabled={!estadoSubtitulo || estadoSubtitulo.length < 28} withArrow>
                            <Text
                                size="11px"
                                truncate
                                c={typingUsuarios.length ? 'teal.2' : 'rgba(255,255,255,0.88)'}
                                fw={typingUsuarios.length ? 700 : 400}
                            >
                                {estadoSubtitulo}
                            </Text>
                        </Tooltip>
                    </Box>
                </Group>

                <Group gap={4} wrap="nowrap">
                    {onTogglePantallaCompleta && (
                        <Tooltip label={pantallaCompleta ? 'Salir de pantalla completa' : 'Pantalla completa'} withArrow>
                            <ActionIcon
                                variant="subtle"
                                color="gray.0"
                                size="md"
                                radius="xl"
                                visibleFrom="sm"
                                onClick={onTogglePantallaCompleta}
                                aria-label={pantallaCompleta ? 'Salir de pantalla completa' : 'Pantalla completa'}
                            >
                                {pantallaCompleta ? <IconMinimize size={18} /> : <IconMaximize size={18} />}
                            </ActionIcon>
                        </Tooltip>
                    )}
                    <Tooltip label={silenciado ? 'Activar notificaciones de esta sala' : 'Silenciar notificaciones'} withArrow>
                        <ActionIcon
                            variant="subtle"
                            color="gray.0"
                            size="md"
                            radius="xl"
                            onClick={() => onToggleSilencio?.(sala.id, !silenciado)}
                            aria-label={silenciado ? 'Activar notificaciones' : 'Silenciar notificaciones'}
                        >
                            {silenciado ? <IconBellOff size={18} /> : <IconBell size={18} />}
                        </ActionIcon>
                    </Tooltip>
                    <Popover position="bottom-end" withArrow shadow="md" zIndex={460} width={270}>
                        <Popover.Target>
                            <Tooltip label="Sonido de notificaciones" withArrow>
                                <ActionIcon
                                    variant="subtle"
                                    color="gray.0"
                                    size="md"
                                    radius="xl"
                                    aria-label="Configurar sonido del chat"
                                >
                                    {modoSonido === 'silencio' ? <IconVolumeOff size={18} /> : <IconVolume size={18} />}
                                </ActionIcon>
                            </Tooltip>
                        </Popover.Target>
                        <Popover.Dropdown p="xs">
                            <Stack gap={6}>
                                <Group justify="space-between" align="center">
                                    <Text size="xs" fw={800} c="navy.9">Sonido del chat</Text>
                                    <Button
                                        size="compact-xs"
                                        variant="light"
                                        color="teal"
                                        onClick={() => onProbarSonido?.(modoSonido)}
                                        disabled={modoSonido === 'silencio'}
                                    >
                                        Probar
                                    </Button>
                                </Group>
                                {OPCIONES_SONIDO_CHAT.map((op) => {
                                    const activo = modoSonido === op.value;
                                    return (
                                        <Button
                                            key={op.value}
                                            variant={activo ? 'light' : 'subtle'}
                                            color={activo ? 'teal' : 'gray'}
                                            size="xs"
                                            fullWidth
                                            justify="flex-start"
                                            h="auto"
                                            py={6}
                                            onClick={() => onCambiarSonido?.(op.value)}
                                        >
                                            <Box ta="left" style={{ whiteSpace: 'normal' }}>
                                                <Text size="xs" fw={activo ? 800 : 600} lh={1.2}>
                                                    {activo ? `✓ ${op.label}` : op.label}
                                                </Text>
                                                <Text size="10px" c="dimmed" lh={1.25}>
                                                    {op.descripcion}
                                                </Text>
                                            </Box>
                                        </Button>
                                    );
                                })}
                                <Text size="10px" c="dimmed" lh={1.25} pt={2}>
                                    El tono suena con la app abierta. Con el teléfono bloqueado suena el tono del sistema.
                                </Text>
                            </Stack>
                        </Popover.Dropdown>
                    </Popover>
                    <ActionIcon
                        variant="subtle"
                        color="gray.0"
                        size="md"
                        radius="xl"
                        onClick={onCerrar}
                        aria-label="Cerrar chat"
                    >
                        <IconX size={18} />
                    </ActionIcon>
                </Group>
            </Box>

            {/* MENSAJES */}
            <Box ref={viewportRef} className={classes.mensajesViewport} onScroll={alHacerScroll}>
                {hasNextPage && (
                    <Center mb="sm">
                        <Button
                            size="xs"
                            variant="white"
                            color="teal"
                            radius="xl"
                            loading={isFetchingNextPage}
                            onClick={cargarAnteriores}
                        >
                            Cargar mensajes anteriores
                        </Button>
                    </Center>
                )}

                {isLoading ? (
                    <Center h="100%">
                        <Loader color="teal" size="sm" />
                    </Center>
                ) : mensajes.length === 0 ? (
                    <Center h="100%">
                        <Paper p="sm" radius="md" bg="rgba(255,255,255,0.85)" shadow="xs">
                            <Text size="xs" c="dimmed" ta="center">
                                No hay mensajes todavía. Escribe el primero para iniciar la conversación.
                            </Text>
                        </Paper>
                    </Center>
                ) : (
                    mensajes.map((msg, idx) => {
                        const esMio = Number(msg.usuarioId) === Number(miUsuarioId);
                        const diaActual = etiquetaDia(msg.createdAt);
                        const diaPrevio = idx > 0 ? etiquetaDia(mensajes[idx - 1].createdAt) : null;
                        const mostrarFecha = diaActual !== diaPrevio;
                        const mostrarAutor = !esMio && sala.tipo !== 'DIRECTO' && (
                            idx === 0
                            || mostrarFecha
                            || Number(mensajes[idx - 1].usuarioId) !== Number(msg.usuarioId)
                        );
                        const puedeEliminar = !msg.eliminado && (esMio || esAdmin);
                        const esImagen = Boolean(msg.adjuntoTipo?.startsWith('image/'));
                        const lectores = esMio && !msg.eliminado
                            ? lecturas.filter((l) => Number(l.usuarioId) !== Number(miUsuarioId) && Number(l.ultimoMensajeLeidoId) >= Number(msg.id))
                            : [];
                        const esUltimoMensaje = idx === mensajes.length - 1;
                        const accionesMsg = !msg.eliminado ? (
                            <Box className={classes.burbujaAcciones}>
                                <Tooltip label="Responder" withArrow>
                                    <ActionIcon
                                        size="xs"
                                        variant="subtle"
                                        color="dark"
                                        radius="xl"
                                        onClick={() => {
                                            setRespondeA(msg);
                                            textareaRef.current?.focus();
                                        }}
                                    >
                                        <IconCornerUpLeft size={13} />
                                    </ActionIcon>
                                </Tooltip>
                                {puedeEliminar && (
                                    <Tooltip label="Eliminar" withArrow>
                                        <ActionIcon
                                            size="xs"
                                            variant="subtle"
                                            color="red"
                                            radius="xl"
                                            onClick={() => eliminarMensaje(msg)}
                                        >
                                            <IconTrash size={13} />
                                        </ActionIcon>
                                    </Tooltip>
                                )}
                            </Box>
                        ) : null;

                        return (
                            <React.Fragment key={msg.id}>
                                {mostrarFecha && (
                                    <Box className={classes.fechaPillWrap}>
                                        <span className={classes.fechaPill}>{diaActual}</span>
                                    </Box>
                                )}

                                <Box
                                    data-msg-id={msg.id}
                                    className={`${classes.burbujaFila} ${esMio ? classes.burbujaFilaPropia : classes.burbujaFilaAjena}`}
                                >
                                    {esMio && accionesMsg}
                                    <Box className={`${classes.burbuja} ${esMio ? classes.burbujaPropia : classes.burbujaAjena}`}>

                                        {mostrarAutor && (
                                            <Group gap={6} mb={2} wrap="nowrap">
                                                <Text size="xs" fw={700} style={{ color: colorAutor(msg.usuarioId) }}>
                                                    {msg.autor?.nombre || 'Usuario'}
                                                </Text>
                                                {msg.autor?.rolLabel && (
                                                    <Text size="10px" c="dimmed">
                                                        {msg.autor.rolLabel}
                                                    </Text>
                                                )}
                                            </Group>
                                        )}

                                        {!msg.eliminado && msg.respondeA && (
                                            <Box
                                                className={classes.citaBox}
                                                onClick={() => irAMensajeCitado(msg.respondeA.id)}
                                            >
                                                <Text size="11px" fw={700} c="teal.8" truncate>
                                                    {msg.respondeA.autorNombre}
                                                </Text>
                                                <Text size="11px" c="dimmed" truncate>
                                                    {msg.respondeA.texto || (msg.respondeA.adjuntoNombre ? `📎 ${msg.respondeA.adjuntoNombre}` : 'Mensaje')}
                                                </Text>
                                            </Box>
                                        )}

                                        {msg.eliminado ? (
                                            <Text size="xs" className={classes.burbujaEliminada}>
                                                Mensaje eliminado
                                            </Text>
                                        ) : (
                                            <Stack gap={4}>
                                                {msg.adjuntoUrl && esImagen && (
                                                    <Image
                                                        src={msg.adjuntoUrl}
                                                        alt={msg.adjuntoNombre || 'Imagen'}
                                                        radius="sm"
                                                        mah={220}
                                                        fit="cover"
                                                        style={{ cursor: 'pointer', maxWidth: 260 }}
                                                        onClick={() => setImagenVisor(msg.adjuntoUrl)}
                                                    />
                                                )}

                                                {msg.adjuntoUrl && !esImagen && (
                                                    <Paper
                                                        component="a"
                                                        href={msg.adjuntoUrl}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        p={8}
                                                        radius="sm"
                                                        withBorder
                                                        bg="rgba(255,255,255,0.75)"
                                                        style={{ textDecoration: 'none', color: 'inherit' }}
                                                    >
                                                        <Group gap={8} wrap="nowrap">
                                                            <IconFileText size={20} color="#075e54" />
                                                            <Box style={{ minWidth: 0, flex: 1 }}>
                                                                <Text size="xs" fw={600} truncate>
                                                                    {msg.adjuntoNombre || 'Archivo adjunto'}
                                                                </Text>
                                                                {msg.adjuntoTamano && (
                                                                    <Text size="10px" c="dimmed">
                                                                        {formatearTamano(msg.adjuntoTamano)}
                                                                    </Text>
                                                                )}
                                                            </Box>
                                                            <IconDownload size={16} color="#075e54" />
                                                        </Group>
                                                    </Paper>
                                                )}

                                                {msg.texto && (
                                                    <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
                                                        {renderTextoConFormato(msg.texto)}
                                                    </Text>
                                                )}
                                            </Stack>
                                        )}

                                        <Group gap={4} justify="flex-end" align="center" mt={2} wrap="nowrap">
                                            <Text size="10px" c="dimmed">
                                                {horaMensaje(msg.createdAt)}
                                            </Text>
                                            {esMio && !msg.eliminado && (
                                                <Popover position="top-end" withArrow shadow="md" zIndex={450}>
                                                    <Popover.Target>
                                                        <ActionIcon
                                                            variant="transparent"
                                                            size={16}
                                                            title={lectores.length > 0
                                                                ? `Visto por: ${lectores.map((l) => l.primerNombre).join(', ')}`
                                                                : 'Enviado · Sin lecturas aún'}
                                                            aria-label="Ver quién leyó este mensaje"
                                                            style={{ color: lectores.length > 0 ? '#0284c7' : '#8696a0', minWidth: 16, minHeight: 16 }}
                                                        >
                                                            <IconChecks size={14} stroke={2.1} />
                                                        </ActionIcon>
                                                    </Popover.Target>
                                                    <Popover.Dropdown p="xs" maw={240}>
                                                        <Text size="xs" fw={700} c="navy.9" mb={lectores.length ? 6 : 0}>
                                                            {lectores.length > 0 ? `Visto por (${lectores.length})` : 'Sin lecturas todavía'}
                                                        </Text>
                                                        {lectores.length > 0 && (
                                                            <Stack gap={4}>
                                                                {lectores.map((l) => (
                                                                    <Group key={l.usuarioId} justify="space-between" gap={8} wrap="nowrap">
                                                                        <Group gap={5} wrap="nowrap" style={{ minWidth: 0 }}>
                                                                            <IconChecks size={13} color="#0284c7" style={{ flexShrink: 0 }} />
                                                                            <Text size="xs" fw={600} truncate>{l.primerNombre}</Text>
                                                                        </Group>
                                                                        {l.leidoAt && (
                                                                            <Text size="10px" c="dimmed" style={{ flexShrink: 0 }}>
                                                                                {horaMensaje(l.leidoAt)}
                                                                            </Text>
                                                                        )}
                                                                    </Group>
                                                                ))}
                                                            </Stack>
                                                        )}
                                                    </Popover.Dropdown>
                                                </Popover>
                                            )}
                                        </Group>
                                    </Box>
                                    {!esMio && accionesMsg}
                                </Box>
                                {esUltimoMensaje && esMio && !msg.eliminado && lectores.length > 0 && (
                                    <Text size="10px" c="dimmed" ta="right" mb={6} pr={4}>
                                        Visto por {lectores.map((l) => l.primerNombre).join(', ')}
                                    </Text>
                                )}
                            </React.Fragment>
                        );
                    })
                )}

                {mostrarBajar && (
                    <Box className={classes.bajarBtn}>
                        <ActionIcon
                            radius="xl"
                            size="md"
                            color="teal"
                            variant="filled"
                            shadow="md"
                            onClick={() => scrollAlFondo(true)}
                            aria-label="Bajar al último mensaje"
                        >
                            <IconArrowDown size={16} />
                        </ActionIcon>
                    </Box>
                )}
            </Box>

            {/* COMPOSITOR */}
            <Box className={classes.compositorWrap}>
                {/* Autocompletado de menciones @ */}
                {mentionMatch && sugerenciasMencion.length > 0 && (
                    <Box className={classes.mencionesMenu}>
                        {sugerenciasMencion.map((c) => (
                            <Button
                                key={c.id}
                                variant="subtle"
                                color="dark"
                                size="xs"
                                fullWidth
                                justify="flex-start"
                                leftSection={<Avatar src={c.imagen || undefined} size={22} radius="xl" />}
                                onClick={() => insertarMencion(c)}
                            >
                                <Group gap={6}>
                                    <Text size="xs" fw={600}>{c.nombre}</Text>
                                    <Text size="10px" c="dimmed">{c.puesto}</Text>
                                </Group>
                            </Button>
                        ))}
                    </Box>
                )}

                {respondeA && (
                    <Paper p={6} mb={6} radius="sm" bg="#ffffff" style={{ borderLeft: '3px solid #06cf9c' }}>
                        <Group justify="space-between" wrap="nowrap">
                            <Box style={{ minWidth: 0, flex: 1 }}>
                                <Text size="11px" fw={700} c="teal.8" truncate>
                                    Respondiendo a {respondeA.autor?.nombre || 'Usuario'}
                                </Text>
                                <Text size="11px" c="dimmed" truncate>
                                    {respondeA.texto || (respondeA.adjuntoNombre ? `📎 ${respondeA.adjuntoNombre}` : '')}
                                </Text>
                            </Box>
                            <ActionIcon size="xs" variant="subtle" color="gray" onClick={() => setRespondeA(null)}>
                                <IconX size={14} />
                            </ActionIcon>
                        </Group>
                    </Paper>
                )}

                {adjunto && (
                    <Paper p={6} mb={6} radius="sm" bg="#ffffff" withBorder>
                        <Group justify="space-between" wrap="nowrap">
                            <Group gap={8} wrap="nowrap" style={{ minWidth: 0 }}>
                                {adjunto.tipo?.startsWith('image/') ? (
                                    <Image src={adjunto.url} alt={adjunto.nombre} w={36} h={36} radius="sm" fit="cover" />
                                ) : (
                                    <IconFileText size={22} color="#075e54" />
                                )}
                                <Box style={{ minWidth: 0 }}>
                                    <Text size="xs" fw={600} truncate>{adjunto.nombre}</Text>
                                    <Text size="10px" c="dimmed">{formatearTamano(adjunto.tamano)}</Text>
                                </Box>
                            </Group>
                            <ActionIcon size="xs" variant="subtle" color="red" onClick={() => setAdjunto(null)}>
                                <IconX size={14} />
                            </ActionIcon>
                        </Group>
                    </Paper>
                )}

                <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt,.csv"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (f) subirArchivo(f);
                    }}
                />

                <Group align="flex-end" gap={6} wrap="nowrap">
                    <Popover
                        opened={emojisAbierto}
                        onChange={setEmojisAbierto}
                        position="top-start"
                        withArrow
                        shadow="md"
                        zIndex={460}
                        width={286}
                    >
                        <Popover.Target>
                            <Tooltip label="Emoticonos" withArrow>
                                <ActionIcon
                                    variant={emojisAbierto ? 'light' : 'subtle'}
                                    color={emojisAbierto ? 'teal' : 'gray.7'}
                                    size="lg"
                                    radius="xl"
                                    onClick={() => setEmojisAbierto((v) => !v)}
                                    aria-label="Insertar emoticono"
                                >
                                    <IconMoodSmile size={20} />
                                </ActionIcon>
                            </Tooltip>
                        </Popover.Target>
                        <Popover.Dropdown p="xs">
                            <Stack gap={8}>
                                <Group gap={6} grow>
                                    <Button
                                        size="compact-xs"
                                        variant={categoriaEmoji === 'caras' ? 'filled' : 'light'}
                                        color="teal"
                                        onClick={() => setCategoriaEmoji('caras')}
                                    >
                                        Expresiones
                                    </Button>
                                    <Button
                                        size="compact-xs"
                                        variant={categoriaEmoji === 'trabajo' ? 'filled' : 'light'}
                                        color="teal"
                                        onClick={() => setCategoriaEmoji('trabajo')}
                                    >
                                        Trabajo y Médico
                                    </Button>
                                </Group>
                                <Box className={classes.emojiGrid}>
                                    {(EMOJIS_CHAT[categoriaEmoji] || EMOJIS_CHAT.caras).map((emoji) => (
                                        <button
                                            key={emoji}
                                            type="button"
                                            className={classes.emojiBtn}
                                            onClick={() => insertarEmoji(emoji)}
                                            aria-label={`Emoji ${emoji}`}
                                        >
                                            {emoji}
                                        </button>
                                    ))}
                                </Box>
                            </Stack>
                        </Popover.Dropdown>
                    </Popover>

                    <Tooltip label="Adjuntar archivo o pega una imagen (Ctrl+V)" withArrow>
                        <ActionIcon
                            variant="subtle"
                            color="gray.7"
                            size="lg"
                            radius="xl"
                            loading={subiendoAdjunto}
                            onClick={() => fileInputRef.current?.click()}
                            aria-label="Adjuntar archivo"
                        >
                            <IconPaperclip size={19} />
                        </ActionIcon>
                    </Tooltip>

                    <Textarea
                        ref={textareaRef}
                        flex={1}
                        autosize
                        minRows={1}
                        maxRows={4}
                        radius="xl"
                        size="sm"
                        placeholder={['GENERAL', 'GRUPO'].includes(sala.tipo) ? 'Escribe un mensaje... (@ para mencionar)' : 'Escribe un mensaje...'}
                        value={texto}
                        onPaste={manejarPaste}
                        onChange={(e) => {
                            const val = e.currentTarget.value;
                            const pos = e.currentTarget.selectionStart ?? val.length;
                            setTexto(val);
                            actualizarDeteccionMencion(val, pos);
                            if (val.trim()) emitirTyping();
                        }}
                        onKeyDown={(e) => {
                            if (mentionMatch && sugerenciasMencion.length > 0 && e.key === 'Enter' && !e.shiftKey) {
                                e.preventDefault();
                                insertarMencion(sugerenciasMencion[0]);
                                return;
                            }
                            if (e.key === 'Enter' && !e.shiftKey) {
                                e.preventDefault();
                                enviarMensaje();
                            }
                        }}
                    />

                    <ActionIcon
                        size="lg"
                        radius="xl"
                        color="teal"
                        variant="filled"
                        loading={enviando}
                        disabled={(!texto.trim() && !adjunto) || subiendoAdjunto}
                        onClick={enviarMensaje}
                        aria-label="Enviar mensaje"
                        style={{ backgroundColor: '#00a884' }}
                    >
                        <IconSend size={18} />
                    </ActionIcon>
                </Group>
            </Box>

            <Modal
                opened={Boolean(imagenVisor)}
                onClose={() => setImagenVisor(null)}
                size="xl"
                centered
                withCloseButton
                title="Vista previa"
                zIndex={500}
            >
                {imagenVisor && (
                    <Image src={imagenVisor} alt="Imagen del chat" fit="contain" mah="78vh" radius="sm" />
                )}
            </Modal>
        </Box>
    );
}
