'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Avatar, Box, Tooltip } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { IconBrandWhatsapp, IconBuildingStore, IconUsersGroup } from '@tabler/icons-react';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/hooks/useAuth';
import { rolDe } from '@/app/constants/roles';
import { useOverlayAtras } from '@/app/helpers/navegacionAtras';
import ChatSidebar from './ChatSidebar';
import ChatConversacion from './ChatConversacion';
import {
    guardarPreferenciaSonido,
    inicializarAudioChat,
    obtenerPreferenciaSonido,
    reproducirSonidoChat,
} from './sonidoChat';
import classes from './chat.module.css';

export default function ChatFlotante() {
    const pathname = usePathname();
    const queryClient = useQueryClient();
    const { user, loading, isAuthenticated } = useAuth();

    const habilitado = Boolean(isAuthenticated && !loading && user?.id && pathname !== '/login');
    const esCliente = Boolean(user?.clienteId);
    const esAdmin = !esCliente && rolDe(user) === 'admin';

    const [abierto, setAbierto] = useState(false);
    const [pantallaCompleta, setPantallaCompleta] = useState(false);
    const [salaActivaId, setSalaActivaId] = useState(null);
    const [sidebarAbierta, setSidebarAbierta] = useState(true);
    const [vistaMovilLista, setVistaMovilLista] = useState(false);
    const [creandoSala, setCreandoSala] = useState(false);
    const [onlineUserIds, setOnlineUserIds] = useState(() => new Set());
    const [onlineUsuarios, setOnlineUsuarios] = useState([]);
    const [miembrosEnSala, setMiembrosEnSala] = useState([]);
    const [typingPorSala, setTypingPorSala] = useState({}); // { [salaId]: { [uid]: { usuarioId, nombre, expira } } }
    const [pusherInst, setPusherInst] = useState(null);
    const [modoSonido, setModoSonido] = useState('latido');
    const [zumbandoSalaId, setZumbandoSalaId] = useState(null);

    const estadoRef = useRef({ abierto: false, salaActivaId: null, userId: null });
    estadoRef.current = { abierto, salaActivaId, userId: user?.id };
    const modoSonidoRef = useRef('latido');
    modoSonidoRef.current = modoSonido;
    const zumbidoTimerRef = useRef(null);

    useEffect(() => {
        setModoSonido(obtenerPreferenciaSonido());
    }, []);

    useEffect(() => {
        if (habilitado) inicializarAudioChat();
    }, [habilitado]);

    useEffect(() => () => {
        if (zumbidoTimerRef.current) clearTimeout(zumbidoTimerRef.current);
    }, []);

    const dispararAlertaSonora = useCallback((salaId, mensajeId, { forzar = false, modoOverride } = {}) => {
        const modoEfectivo = modoOverride ?? modoSonidoRef.current;
        reproducirSonidoChat({ modo: modoEfectivo, mensajeId, forzar });
        if (modoEfectivo !== 'silencio') {
            setZumbandoSalaId(salaId || 'panel');
            if (zumbidoTimerRef.current) clearTimeout(zumbidoTimerRef.current);
            zumbidoTimerRef.current = setTimeout(() => setZumbandoSalaId(null), 580);
        }
    }, []);

    const cambiarModoSonido = useCallback((nuevoModo) => {
        const guardado = guardarPreferenciaSonido(nuevoModo);
        setModoSonido(guardado);
        modoSonidoRef.current = guardado;
        if (guardado !== 'silencio') {
            dispararAlertaSonora('panel', null, { forzar: true, modoOverride: guardado });
        }
    }, [dispararAlertaSonora]);

    const probarSonido = useCallback((modoPrueba) => {
        dispararAlertaSonora('panel', null, { forzar: true, modoOverride: modoPrueba ?? modoSonidoRef.current });
    }, [dispararAlertaSonora]);

    const { data: salasData } = useQuery({
        queryKey: ['chat-salas'],
        enabled: habilitado,
        staleTime: 30_000,
        queryFn: async () => {
            const res = await fetch('/api/chat/salas');
            if (!res.ok) throw new Error('Error cargando chats');
            return res.json();
        },
    });

    const salas = salasData?.salas || [];
    const totalNoLeidos = salasData?.totalNoLeidos || 0;
    const salaActiva = useMemo(
        () => salas.find((s) => Number(s.id) === Number(salaActivaId)) || salas[0] || null,
        [salas, salaActivaId]
    );

    // Sala predeterminada cuando llegan salas iniciales
    useEffect(() => {
        if (!salas.length) return;
        setSalaActivaId((actual) => {
            if (actual && salas.some((s) => Number(s.id) === Number(actual))) return actual;
            return salasData?.salaPredeterminadaId || salas[0].id;
        });
    }, [salas, salasData?.salaPredeterminadaId]);

    // Apertura por parámetro ?chat=<id> (ej. al tocar una notificación Web Push)
    useEffect(() => {
        if (!habilitado || typeof window === 'undefined' || !salas.length) return;
        const params = new URLSearchParams(window.location.search);
        const chatParam = Number(params.get('chat'));
        if (Number.isInteger(chatParam) && chatParam > 0 && salas.some((s) => Number(s.id) === chatParam)) {
            setSalaActivaId(chatParam);
            setAbierto(true);
            setVistaMovilLista(false);
            params.delete('chat');
            const qs = params.toString();
            const nuevaUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`;
            window.history.replaceState({}, '', nuevaUrl);
        }
    }, [habilitado, pathname, salas]);

    // Evento global para abrir el chat desde el botón WhatsApp de FlotantesTienda en /?tienda=1
    useEffect(() => {
        const alAbrir = (e) => {
            const idPreferida = Number(e?.detail?.salaId);
            if (Number.isInteger(idPreferida) && idPreferida > 0) {
                setSalaActivaId(idPreferida);
            } else if (salasData?.salaPredeterminadaId) {
                setSalaActivaId(salasData.salaPredeterminadaId);
            }
            setVistaMovilLista(false);
            setAbierto(true);
        };
        window.addEventListener('mediquir:abrir-chat', alAbrir);
        return () => window.removeEventListener('mediquir:abrir-chat', alAbrir);
    }, [salasData?.salaPredeterminadaId]);

    const marcarLeida = useCallback(async (salaId, ultimoMensajeId = null) => {
        if (!salaId) return;
        queryClient.setQueryData(['chat-salas'], (old) => {
            if (!old?.salas) return old;
            let restado = 0;
            const nuevas = old.salas.map((s) => {
                if (Number(s.id) === Number(salaId) && s.noLeidos > 0) {
                    restado = s.noLeidos;
                    return { ...s, noLeidos: 0 };
                }
                return s;
            });
            if (!restado) return old;
            return {
                ...old,
                salas: nuevas,
                totalNoLeidos: Math.max(0, (old.totalNoLeidos || 0) - restado),
            };
        });
        try {
            await fetch(`/api/chat/salas/${salaId}/leer`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ultimoMensajeId }),
            });
            queryClient.invalidateQueries({ queryKey: ['notificaciones'] });
        } catch {
            // Silencioso
        }
    }, [queryClient]);

    // Marcar leída al abrir el panel, cambiar de sala o regresar a la pestaña
    useEffect(() => {
        if (!abierto || !salaActiva?.id) return;
        if (!document.hidden && salaActiva.noLeidos > 0) {
            marcarLeida(salaActiva.id);
        }
    }, [abierto, salaActiva?.id, salaActiva?.noLeidos, marcarLeida]);

    useEffect(() => {
        const alVisible = () => {
            const { abierto: ab, salaActivaId: sid } = estadoRef.current;
            if (!document.hidden && ab && sid) {
                const actual = queryClient.getQueryData(['chat-salas'])?.salas?.find((s) => Number(s.id) === Number(sid));
                if (actual?.noLeidos > 0) marcarLeida(sid);
            }
        };
        document.addEventListener('visibilitychange', alVisible);
        return () => document.removeEventListener('visibilitychange', alVisible);
    }, [marcarLeida, queryClient]);

    const inyectarMensajeEnCache = useCallback((salaId, mensaje, salaResumen = null, desdePusher = false) => {
        const sid = Number(salaId);
        const esMio = Number(mensaje.usuarioId) === Number(estadoRef.current.userId);
        const estaViendola = estadoRef.current.abierto
            && Number(estadoRef.current.salaActivaId) === sid
            && !document.hidden;

        queryClient.setQueryData(['chat-mensajes', sid], (old) => {
            if (!old?.pages?.length) return old;
            const yaExiste = old.pages.some((p) => (p.mensajes || []).some((m) => m.id === mensaje.id));
            if (yaExiste) return old;
            const primera = old.pages[0];
            const nuevas = [...old.pages];
            nuevas[0] = { ...primera, mensajes: [...(primera.mensajes || []), mensaje] };
            return { ...old, pages: nuevas };
        });

        let salaSilenciada = false;
        let salaEncontrada = false;

        queryClient.setQueryData(['chat-salas'], (old) => {
            if (!old?.salas) return old;
            const resumenTxt = mensaje.texto
                ? (mensaje.texto.length > 200 ? `${mensaje.texto.slice(0, 197)}...` : mensaje.texto)
                : (mensaje.adjuntoNombre ? `📎 ${mensaje.adjuntoNombre}` : 'Adjunto');
            const autorNombre = mensaje.autor?.nombre || salaResumen?.ultimoMensajeAutor || '';

            const actualizadas = old.salas.map((s) => {
                if (Number(s.id) !== sid) return s;
                salaEncontrada = true;
                salaSilenciada = Boolean(s.silenciado);
                const incrementa = !esMio && !estaViendola ? 1 : 0;
                return {
                    ...s,
                    ultimoMensajeAt: mensaje.createdAt,
                    ultimoMensajeTexto: resumenTxt,
                    ultimoMensajeAutor: autorNombre,
                    noLeidos: estaViendola ? 0 : (s.noLeidos || 0) + incrementa,
                };
            });

            if (!salaEncontrada) return old;

            actualizadas.sort((a, b) => {
                if (a.tipo === 'GENERAL') return -1;
                if (b.tipo === 'GENERAL') return 1;
                const fa = a.ultimoMensajeAt ? new Date(a.ultimoMensajeAt).getTime() : 0;
                const fb = b.ultimoMensajeAt ? new Date(b.ultimoMensajeAt).getTime() : 0;
                return fb - fa || a.id - b.id;
            });

            const total = actualizadas.reduce((acc, s) => acc + (s.noLeidos || 0), 0);
            return { ...old, salas: actualizadas, totalNoLeidos: total };
        });

        if (!salaEncontrada && desdePusher) {
            queryClient.invalidateQueries({ queryKey: ['chat-salas'] });
        }

        if (desdePusher && !esMio) {
            queryClient.invalidateQueries({ queryKey: ['notificaciones'] });
            if (estaViendola) {
                marcarLeida(sid, mensaje.id);
            } else if (!salaSilenciada) {
                dispararAlertaSonora(sid, mensaje.id);
            }
        }
    }, [queryClient, marcarLeida, dispararAlertaSonora]);

    // Mensajes desde el Service Worker (push en segundo plano o clic directo en la notificación)
    useEffect(() => {
        if (!habilitado || typeof window === 'undefined' || !('serviceWorker' in navigator)) return undefined;
        const sw = navigator.serviceWorker;
        const alMensajeSw = (event) => {
            const tipo = event.data?.type;
            if (tipo === 'ABRIR_CHAT_DESDE_PUSH') {
                const sid = Number(event.data?.salaId);
                if (Number.isInteger(sid) && sid > 0) {
                    setSalaActivaId(sid);
                    setVistaMovilLista(false);
                    setAbierto(true);
                }
                return;
            }
            if (tipo === 'NUEVA_NOTIFICACION' && event.data?.payload?.data?.tipo === 'chat') {
                const sid = Number(event.data.payload.data.salaId);
                const mid = event.data.payload.data.mensajeId;
                queryClient.invalidateQueries({ queryKey: ['chat-salas'] });
                const estaViendola = estadoRef.current.abierto
                    && Number(estadoRef.current.salaActivaId) === sid
                    && !document.hidden;
                if (!estaViendola && Number.isInteger(sid) && sid > 0) {
                    const salasCache = queryClient.getQueryData(['chat-salas'])?.salas || [];
                    const salaInfo = salasCache.find((s) => Number(s.id) === sid);
                    if (!salaInfo?.silenciado) {
                        dispararAlertaSonora(sid, mid);
                    }
                }
            }
        };
        sw.addEventListener('message', alMensajeSw);
        return () => sw.removeEventListener('message', alMensajeSw);
    }, [habilitado, queryClient, dispararAlertaSonora]);

    // Conexión Pusher para private-chat-user-<id> y presence-chat-interno
    const pusherRef = useRef(null);
    useEffect(() => {
        if (!habilitado || typeof window === 'undefined') return undefined;
        const key = process.env.NEXT_PUBLIC_PUSHER_KEY?.trim();
        const cluster = (process.env.NEXT_PUBLIC_PUSHER_CLUSTER || 'us2').trim();
        if (!key) return undefined;

        let activo = true;
        let pusher = null;
        let canalUsuario = null;
        let canalInterno = null;

        import('pusher-js')
            .then(({ default: Pusher }) => {
                if (!activo) return;
                pusher = new Pusher(key, {
                    cluster,
                    forceTLS: true,
                    authEndpoint: '/api/pusher/auth',
                });
                pusherRef.current = pusher;
                setPusherInst(pusher);

                canalUsuario = pusher.subscribe(`private-chat-user-${user.id}`);
                canalUsuario.bind('chat:nuevo', (payload) => {
                    if (payload?.salaId && payload?.mensaje) {
                        inyectarMensajeEnCache(payload.salaId, payload.mensaje, payload.salaResumen, true);
                    }
                });
                canalUsuario.bind('chat:sala-nueva', () => {
                    queryClient.invalidateQueries({ queryKey: ['chat-salas'] });
                });
                canalUsuario.bind('chat:eliminado', (payload) => {
                    const sid = Number(payload?.salaId);
                    const mid = Number(payload?.mensajeId);
                    if (!sid || !mid) return;
                    queryClient.setQueryData(['chat-mensajes', sid], (old) => {
                        if (!old?.pages) return old;
                        return {
                            ...old,
                            pages: old.pages.map((p) => ({
                                ...p,
                                mensajes: (p.mensajes || []).map((m) =>
                                    m.id === mid ? { ...m, eliminado: true, texto: '', adjuntoUrl: null, adjuntoNombre: null } : m
                                ),
                            })),
                        };
                    });
                });

                if (!esCliente) {
                    canalInterno = pusher.subscribe('presence-chat-interno');
                    const sincronizarMiembros = () => {
                        const ids = new Set();
                        const usuarios = [];
                        canalInterno.members?.each((member) => {
                            const idNum = Number(member.id);
                            if (Number.isInteger(idNum) && !ids.has(idNum)) {
                                ids.add(idNum);
                                const nombre = String(member.info?.nombre || 'Equipo').replace(/\s+/g, ' ').trim();
                                const primerNombre = nombre.split(/\s+/)[0] || 'Equipo';
                                usuarios.push({ id: idNum, nombre, primerNombre });
                            }
                        });
                        usuarios.sort((a, b) => a.primerNombre.localeCompare(b.primerNombre, 'es'));
                        setOnlineUserIds(ids);
                        setOnlineUsuarios(usuarios);
                    };
                    canalInterno.bind('pusher:subscription_succeeded', sincronizarMiembros);
                    canalInterno.bind('pusher:member_added', sincronizarMiembros);
                    canalInterno.bind('pusher:member_removed', sincronizarMiembros);
                }
            })
            .catch((err) => console.error('[chat] Error iniciando Pusher:', err?.message || err));

        return () => {
            activo = false;
            pusherRef.current = null;
            setPusherInst(null);
            setOnlineUserIds(new Set());
            setOnlineUsuarios([]);
            if (canalUsuario) {
                canalUsuario.unbind_all();
                pusher?.unsubscribe(`private-chat-user-${user.id}`);
            }
            if (canalInterno) {
                canalInterno.unbind_all();
                pusher?.unsubscribe('presence-chat-interno');
            }
            pusher?.disconnect();
        };
    }, [habilitado, user?.id, esCliente, inyectarMensajeEnCache, queryClient]);

    // Suscripción a canal de presencia de la sala abierta (para typing y miembros viendo la sala)
    useEffect(() => {
        const pusher = pusherInst;
        if (!abierto || !salaActiva?.id || !pusher) {
            setMiembrosEnSala([]);
            return undefined;
        }

        const nombreCanal = `presence-chat-sala-${salaActiva.id}`;
        const canal = pusher.subscribe(nombreCanal);

        const actualizarMiembros = () => {
            const lista = [];
            canal.members?.each((member) => {
                lista.push({
                    id: Number(member.id),
                    ...(member.info || {}),
                });
            });
            setMiembrosEnSala(lista);
        };

        canal.bind('pusher:subscription_succeeded', actualizarMiembros);
        canal.bind('pusher:member_added', actualizarMiembros);
        canal.bind('pusher:member_removed', actualizarMiembros);
        canal.bind('chat:typing', (payload) => {
            const uid = Number(payload?.usuarioId);
            const sid = Number(payload?.salaId);
            if (!uid || !sid || uid === Number(estadoRef.current.userId)) return;
            setTypingPorSala((prev) => ({
                ...prev,
                [sid]: {
                    ...(prev[sid] || {}),
                    [uid]: {
                        usuarioId: uid,
                        nombre: payload.nombre || 'Alguien',
                        expira: Date.now() + 3500,
                    },
                },
            }));
        });
        canal.bind('chat:leido', (payload) => {
            const sid = Number(payload?.salaId);
            const uid = Number(payload?.usuarioId);
            const mid = Number(payload?.ultimoMensajeLeidoId);
            if (!sid || !uid || !mid) return;
            queryClient.setQueryData(['chat-mensajes', sid], (old) => {
                if (!old?.pages?.length) return old;
                const primera = old.pages[0];
                const actuales = Array.isArray(primera.lecturas) ? [...primera.lecturas] : [];
                const idx = actuales.findIndex((l) => Number(l.usuarioId) === uid);
                const nuevoItem = {
                    usuarioId: uid,
                    nombre: payload.nombre || 'Usuario',
                    primerNombre: payload.primerNombre || String(payload.nombre || 'Usuario').trim().split(/\s+/)[0] || 'Usuario',
                    ultimoMensajeLeidoId: idx >= 0 ? Math.max(Number(actuales[idx].ultimoMensajeLeidoId) || 0, mid) : mid,
                    leidoAt: payload.leidoAt || new Date().toISOString(),
                };
                if (idx >= 0) actuales[idx] = nuevoItem;
                else actuales.unshift(nuevoItem);
                const nuevas = [...old.pages];
                nuevas[0] = { ...primera, lecturas: actuales };
                return { ...old, pages: nuevas };
            });
        });

        return () => {
            canal.unbind_all();
            pusher.unsubscribe(nombreCanal);
            setMiembrosEnSala([]);
        };
    }, [abierto, salaActiva?.id, pusherInst]);

    // Limpiar indicadores de "escribiendo..." vencidos
    useEffect(() => {
        const tieneActivos = Object.values(typingPorSala).some((mapa) => Object.keys(mapa || {}).length > 0);
        if (!tieneActivos) return undefined;
        const timer = setInterval(() => {
            const ahora = Date.now();
            setTypingPorSala((prev) => {
                let cambio = false;
                const next = {};
                for (const [sid, mapa] of Object.entries(prev)) {
                    const vigentes = {};
                    for (const [uid, info] of Object.entries(mapa || {})) {
                        if (info.expira > ahora) vigentes[uid] = info;
                        else cambio = true;
                    }
                    if (Object.keys(vigentes).length) next[sid] = vigentes;
                }
                return cambio ? next : prev;
            });
        }, 1000);
        return () => clearInterval(timer);
    }, [typingPorSala]);

    const abrirDirecto = async (destinatarioId) => {
        setCreandoSala(true);
        try {
            const res = await fetch('/api/chat/salas', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ tipo: 'DIRECTO', destinatarioId }),
            });
            const json = await res.json();
            if (!res.ok) throw new Error(json.error || 'No se pudo abrir el chat');
            await queryClient.invalidateQueries({ queryKey: ['chat-salas'] });
            setSalaActivaId(json.sala.id);
            setVistaMovilLista(false);
        } catch (err) {
            notifications.show({ title: 'Error', message: err.message, color: 'red' });
        } finally {
            setCreandoSala(false);
        }
    };

    const abrirClienteB2B = async (clienteId) => {
        setCreandoSala(true);
        try {
            const res = await fetch('/api/chat/salas', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ tipo: 'CLIENTE_B2B', clienteId }),
            });
            const json = await res.json();
            if (!res.ok) throw new Error(json.error || 'No se pudo abrir el chat');
            await queryClient.invalidateQueries({ queryKey: ['chat-salas'] });
            setSalaActivaId(json.sala.id);
            setVistaMovilLista(false);
        } catch (err) {
            notifications.show({ title: 'Error', message: err.message, color: 'red' });
        } finally {
            setCreandoSala(false);
        }
    };

    const crearGrupo = async ({ nombre, participantes }) => {
        setCreandoSala(true);
        try {
            const res = await fetch('/api/chat/salas', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ tipo: 'GRUPO', nombre, participantes }),
            });
            const json = await res.json();
            if (!res.ok) throw new Error(json.error || 'No se pudo crear el grupo');
            await queryClient.invalidateQueries({ queryKey: ['chat-salas'] });
            setSalaActivaId(json.sala.id);
            setVistaMovilLista(false);
            return true;
        } catch (err) {
            notifications.show({ title: 'Error', message: err.message, color: 'red' });
            return false;
        } finally {
            setCreandoSala(false);
        }
    };

    const toggleSilencio = async (salaId, silenciado) => {
        queryClient.setQueryData(['chat-salas'], (old) => {
            if (!old?.salas) return old;
            return {
                ...old,
                salas: old.salas.map((s) => (Number(s.id) === Number(salaId) ? { ...s, silenciado } : s)),
            };
        });
        try {
            await fetch(`/api/chat/salas/${salaId}/leer`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ silenciado }),
            });
        } catch {
            // Ignorar
        }
    };

    const cerrarChat = useCallback(() => {
        setAbierto(false);
        setPantallaCompleta(false);
    }, []);

    const esMovil = useMediaQuery('(max-width: 48em)');
    useOverlayAtras(habilitado && abierto, cerrarChat);
    useOverlayAtras(habilitado && abierto && !esCliente && Boolean(esMovil) && !vistaMovilLista, () => setVistaMovilLista(true));

    if (!habilitado) return null;

    const mostrarSidebar = !esCliente && sidebarAbierta;
    const typingActivosSala = salaActiva
        ? Object.values(typingPorSala[salaActiva.id] || {})
        : [];

    const panelZumbando = zumbandoSalaId === 'panel' || (salaActiva?.id && Number(zumbandoSalaId) === Number(salaActiva.id));

    return (
        <>
            {abierto && (
                <Box
                    className={`${classes.panel} ${pantallaCompleta ? classes.panelPantallaCompleta : (mostrarSidebar ? classes.panelConSidebar : classes.panelCompacto)} ${panelZumbando ? classes.zumbando : ''}`}
                >
                    {!esCliente && sidebarAbierta && (
                        <ChatSidebar
                            salas={salas}
                            salaActivaId={salaActiva?.id}
                            onSeleccionarSala={(id) => {
                                setSalaActivaId(id);
                                setVistaMovilLista(false);
                            }}
                            contactosInternos={salasData?.contactosInternos || []}
                            clientesB2B={salasData?.clientesB2B || []}
                            puedeAtenderClientes={Boolean(salasData?.puedeAtenderClientes)}
                            onlineUserIds={onlineUserIds}
                            onlineUsuarios={onlineUsuarios}
                            miUsuarioId={user.id}
                            onAbrirDirecto={abrirDirecto}
                            onAbrirClienteB2B={abrirClienteB2B}
                            onCrearGrupo={crearGrupo}
                            creandoSala={creandoSala}
                            onCerrar={cerrarChat}
                            ocultarEnMovil={!vistaMovilLista}
                        />
                    )}

                    <Box
                        flex={1}
                        miw={0}
                        h="100%"
                        display={!esCliente && vistaMovilLista ? 'none' : 'flex'}
                        style={{ flexDirection: 'column' }}
                    >
                        <ChatConversacion
                            sala={salaActiva}
                            miUsuarioId={user.id}
                            esCliente={esCliente}
                            esAdmin={esAdmin}
                            mostrarToggleSidebar={!esCliente}
                            sidebarAbierta={sidebarAbierta}
                            onToggleSidebar={() => setSidebarAbierta((v) => !v)}
                            pantallaCompleta={pantallaCompleta}
                            onTogglePantallaCompleta={() => setPantallaCompleta((v) => !v)}
                            onVolverLista={!esCliente ? () => setVistaMovilLista(true) : null}
                            onCerrar={cerrarChat}
                            onlineUserIds={onlineUserIds}
                            onlineUsuarios={onlineUsuarios}
                            typingUsuarios={typingActivosSala}
                            miembrosEnSala={miembrosEnSala}
                            contactosInternos={salasData?.contactosInternos || []}
                            silenciado={Boolean(salaActiva?.silenciado)}
                            onToggleSilencio={toggleSilencio}
                            modoSonido={modoSonido}
                            onCambiarSonido={cambiarModoSonido}
                            onProbarSonido={probarSonido}
                            onMarcarLeida={marcarLeida}
                            onMensajeEnviado={(sid, msg) => inyectarMensajeEnCache(sid, msg, null, false)}
                        />
                    </Box>
                </Box>
            )}

            {/* En "/" y "/productos/*" el botón WhatsApp lo renderiza FlotantesTienda para alinearse con el carrito */}
            {pathname !== '/' && !pathname?.startsWith('/productos') && !(abierto && pantallaCompleta) && (
                <Box className={classes.fabWrap}>
                    {(salas.length > 0 ? salas.slice(0, 7) : [{ id: 'default', tipo: esCliente ? 'CLIENTE_B2B' : 'GENERAL', nombre: esCliente ? 'Administración' : 'Equipo Mediquir', noLeidos: totalNoLeidos }]).map((s) => {
                        const esPrincipal = s.tipo === 'GENERAL' || (esCliente && s.tipo === 'CLIENTE_B2B');
                        const esGrupo = s.tipo === 'GRUPO';
                        const esDirecto = s.tipo === 'DIRECTO';
                        const esB2BStaff = !esCliente && s.tipo === 'CLIENTE_B2B';
                        const estaActiva = abierto && Number(salaActiva?.id) === Number(s.id);
                        const estaOnline = esDirecto && s.otroUsuarioId && onlineUserIds.has(Number(s.otroUsuarioId));
                        const tooltipTexto = s.tipo === 'GENERAL'
                            ? (onlineUsuarios.length > 0
                                ? `${s.nombre} · En línea: ${onlineUsuarios.map((u) => u.primerNombre).join(', ')}`
                                : s.nombre)
                            : (s.subtitulo ? `${s.nombre} · ${s.subtitulo}` : s.nombre);

                        return (
                            <Tooltip key={s.id} label={tooltipTexto} position="top" withArrow>
                                <button
                                    type="button"
                                    className={[
                                        classes.fabBtn,
                                        !esPrincipal ? classes.fabBtnSecundario : '',
                                        esGrupo ? classes.fabBtnGrupo : '',
                                        estaActiva ? classes.fabBtnActivo : '',
                                        Number(zumbandoSalaId) === Number(s.id) ? classes.zumbando : '',
                                    ].filter(Boolean).join(' ')}
                                    onClick={() => {
                                        if (s.id === 'default') {
                                            setVistaMovilLista(false);
                                            setAbierto((v) => !v);
                                            return;
                                        }
                                        if (estaActiva) {
                                            setAbierto(false);
                                            return;
                                        }
                                        setSalaActivaId(s.id);
                                        setVistaMovilLista(false);
                                        setAbierto(true);
                                    }}
                                    aria-label={`Abrir chat ${s.nombre}`}
                                >
                                    {esPrincipal && <IconBrandWhatsapp size={27} stroke={1.9} />}
                                    {esGrupo && <IconUsersGroup size={22} stroke={1.9} />}
                                    {esDirecto && (
                                        <Avatar
                                            src={s.imagen || undefined}
                                            size={42}
                                            radius="xl"
                                            color="cyan"
                                        >
                                            {String(s.nombre || '?').slice(0, 2).toUpperCase()}
                                        </Avatar>
                                    )}
                                    {esB2BStaff && (
                                        <Avatar
                                            src={s.imagen || undefined}
                                            size={42}
                                            radius="xl"
                                            color="indigo"
                                        >
                                            <IconBuildingStore size={20} />
                                        </Avatar>
                                    )}
                                    {estaOnline && <span className={classes.fabOnlineDot} />}
                                    {Number(s.noLeidos) > 0 && (
                                        <span className={classes.fabBadge}>
                                            {s.noLeidos > 99 ? '99+' : s.noLeidos}
                                        </span>
                                    )}
                                </button>
                            </Tooltip>
                        );
                    })}
                </Box>
            )}
        </>
    );
}
