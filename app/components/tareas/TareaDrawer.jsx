'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
    ActionIcon, Badge, Box, Button, Checkbox, Divider, Drawer, Group, Loader, Progress, ScrollArea, SegmentedControl, Select, Stack, Text, TextInput, Textarea, ThemeIcon,
} from '@mantine/core';
import { DateInput } from '@mantine/dates';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconChecklist, IconHandStop, IconHistory, IconSend, IconTrash, IconX } from '@tabler/icons-react';
import { COLOR_PRIORIDAD, PRIORIDADES, ABIERTA, etiquetaVencimiento, progresoSubtareas } from '@/app/constants/tareas';
import { formatearFechaHora } from '@/app/constants/hora';

async function pedir(url, opciones) {
    const res = await fetch(url, opciones);
    const cuerpo = await res.json().catch(() => null);
    if (!res.ok) throw new Error(cuerpo?.error || 'No se pudo completar la acción');
    return cuerpo;
}
const enviar = (metodo, cuerpo) => ({ method: metodo, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });

// 'AAAA-MM-DD' <-> Date local (el calendario es de días, sin hora: se arma con el constructor local para no correr un día)
const aFecha = (iso) => (iso ? new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) : null);
const aIso = (d) => (d instanceof Date && !Number.isNaN(d.getTime()) ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : null);

// Detalle de una tarea: editar, estado, pasos y conversación con su bitácora
export default function TareaDrawer({ tarea, yo, hoy, asignables, opened, onClose, onActualizar, onEliminar }) {
    const queryClient = useQueryClient();
    const [titulo, setTitulo] = useState('');
    const [descripcion, setDescripcion] = useState('');
    const [nuevoPaso, setNuevoPaso] = useState('');
    const [comentario, setComentario] = useState('');
    const [enviando, setEnviando] = useState(false);
    const [pasos, setPasos] = useState([]);
    const pasosRef = useRef([]);
    const pasosEnVueloRef = useRef(0);
    const colaPasosRef = useRef(Promise.resolve());
    const tareaRef = useRef(tarea);
    tareaRef.current = tarea;
    const finConversacion = useRef(null);

    useEffect(() => {
        if (!tarea) return;
        setTitulo(tarea.titulo);
        setDescripcion(tarea.descripcion || '');
    }, [tarea?.id, tarea?.titulo, tarea?.descripcion]);

    useEffect(() => {
        setNuevoPaso('');
        setComentario('');
        pasosEnVueloRef.current = 0;
        colaPasosRef.current = Promise.resolve();
    }, [tarea?.id]);

    useEffect(() => {
        if (!tarea) return;
        if (pasosEnVueloRef.current === 0) {
            const lista = Array.isArray(tarea.subtareas) ? tarea.subtareas : [];
            pasosRef.current = lista;
            setPasos(lista);
        }
    }, [tarea?.id, tarea?.subtareas]);

    const fechaVencimientoDate = useMemo(() => aFecha(tarea?.fechaVencimiento), [tarea?.fechaVencimiento]);

    const { data: conversacion, isLoading: cargandoConversacion } = useQuery({
        queryKey: ['tarea-comentarios', tarea?.id],
        enabled: opened && Boolean(tarea?.id),
        queryFn: () => pedir(`/api/tareas/${tarea.id}/comentarios`),
        staleTime: 5 * 60_000,
        refetchOnWindowFocus: false,
    });
    useEffect(() => { finConversacion.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [conversacion?.length]);

    if (!tarea) return null;

    const esCreador = tarea.creadoPorId === yo.userId;
    const esResponsable = tarea.asignadoAId === yo.userId;
    const puedeGestionar = yo.esAdmin || esCreador;
    const puedeAvanzar = puedeGestionar || esResponsable;
    const abierta = ABIERTA(tarea.estado);
    const venc = etiquetaVencimiento(tarea.fechaVencimiento, tarea.estado, hoy);
    const progreso = progresoSubtareas(pasos);

    const guardar = async (cambios, mensaje) => {
        try {
            const res = await pedir(`/api/tareas/${tarea.id}`, enviar('PATCH', cambios));
            if (mensaje) notifications.show({ color: 'teal', message: mensaje });
            if (res?.tarea) {
                onActualizar?.(res.tarea);
                queryClient.setQueryData(['tarea', tarea.id], res.tarea);
            }
            if (Array.isArray(res?.actividades) && res.actividades.length > 0) {
                queryClient.setQueryData(['tarea-comentarios', tarea.id], (prev) => {
                    const actual = Array.isArray(prev) ? prev : [];
                    const ids = new Set(actual.map((x) => x.id));
                    return [...actual, ...res.actividades.filter((a) => !ids.has(a.id))];
                });
            }
            return true;
        } catch (e) {
            notifications.show({ color: 'red', title: 'No se pudo guardar', message: e.message });
            return false;
        }
    };

    const encolarPasos = (transformar) => {
        const siguientes = transformar(pasosRef.current);
        pasosRef.current = siguientes;
        setPasos(siguientes);
        pasosEnVueloRef.current += 1;
        const tareaId = tarea.id;
        colaPasosRef.current = colaPasosRef.current
            .then(async () => {
                await guardar({ subtareas: siguientes });
            })
            .finally(() => {
                pasosEnVueloRef.current -= 1;
                if (pasosEnVueloRef.current === 0 && tareaRef.current?.id === tareaId) {
                    const oficiales = Array.isArray(tareaRef.current.subtareas) ? tareaRef.current.subtareas : [];
                    pasosRef.current = oficiales;
                    setPasos(oficiales);
                }
            });
        return colaPasosRef.current;
    };

    const marcarPaso = (id, hecha) => encolarPasos((prev) => prev.map((s) => (s.id === id ? { ...s, hecha } : s)));
    const quitarPaso = (id) => encolarPasos((prev) => prev.filter((s) => s.id !== id));
    const agregarPaso = () => {
        const texto = nuevoPaso.trim();
        if (!texto) return;
        setNuevoPaso('');
        const tempId = `tmp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        encolarPasos((prev) => [...prev, { id: tempId, texto, hecha: false }]);
    };

    const comentar = async () => {
        const texto = comentario.trim();
        if (!texto || enviando) return;
        setEnviando(true);
        try {
            const creado = await pedir(`/api/tareas/${tarea.id}/comentarios`, enviar('POST', { texto }));
            setComentario('');
            if (creado) {
                queryClient.setQueryData(['tarea-comentarios', tarea.id], (prev) => {
                    const actual = Array.isArray(prev) ? prev : [];
                    return actual.some((x) => x.id === creado.id) ? actual : [...actual, creado];
                });
            }
            const actualizada = { ...tarea, comentarios: (Number(tarea.comentarios) || 0) + 1 };
            onActualizar?.(actualizada);
            queryClient.setQueryData(['tarea', tarea.id], (prev) => (prev ? { ...prev, comentarios: (Number(prev.comentarios) || 0) + 1 } : prev));
        } catch (e) {
            notifications.show({ color: 'red', message: e.message });
        } finally {
            setEnviando(false);
        }
    };

    const eliminar = async () => {
        if (!window.confirm('¿Eliminar esta tarea para siempre? También se borra su conversación.')) return;
        try {
            await pedir(`/api/tareas/${tarea.id}`, { method: 'DELETE' });
            notifications.show({ color: 'orange', message: 'Tarea eliminada' });
            onEliminar?.(tarea.id);
            onClose();
        } catch (e) {
            notifications.show({ color: 'red', message: e.message });
        }
    };

    const opcionesResponsable = [
        { value: 'general', label: '📢 Equipo (cualquiera la toma)' },
        ...(asignables || []).map((p) => ({ value: String(p.id), label: `${p.nombre} · ${p.puestos}` })),
    ];
    if (yo?.userId && !opcionesResponsable.some((o) => o.value === String(yo.userId))) {
        opcionesResponsable.splice(1, 0, { value: String(yo.userId), label: 'Yo' });
    }
    if (tarea.responsable && !opcionesResponsable.some((o) => o.value === String(tarea.responsable.id))) {
        opcionesResponsable.push({ value: String(tarea.responsable.id), label: tarea.responsable.nombre });
    }
    const puedeReasignar = puedeGestionar && (yo.puedeAsignar || yo.esAdmin);

    return (
        <Drawer opened={opened} onClose={onClose} position="right" size="lg" padding="md" title={<Text fw={800} c="navy.9">Tarea #{tarea.id}</Text>} zIndex={400}>
            <Stack gap="md">
                {/* Título y estado */}
                {puedeGestionar ? (
                    <TextInput value={titulo} onChange={(e) => setTitulo(e.currentTarget.value)} maxLength={200} size="md" fw={700}
                        onBlur={() => { if (titulo.trim() && titulo.trim() !== tarea.titulo) guardar({ titulo }); else setTitulo(tarea.titulo); }} />
                ) : <Text fw={800} fz="lg" c="navy.9">{tarea.titulo}</Text>}

                <Group gap="xs">
                    <Badge color={COLOR_PRIORIDAD[tarea.prioridad] || 'gray'} variant="light">{tarea.prioridad}</Badge>
                    <Badge color={venc.color} variant={venc.alerta ? 'filled' : 'light'}>{venc.texto}</Badge>
                    <Text size="xs" c="dimmed">Creada por {tarea.creador?.nombre || '—'} · {formatearFechaHora(tarea.createdAt)}</Text>
                </Group>

                {!tarea.asignadoAId && abierta && (
                    <Button leftSection={<IconHandStop size={16} />} onClick={() => guardar({ accion: 'TOMAR' }, 'Ahora esta tarea es tuya')}>Tomar esta tarea</Button>
                )}

                {tarea.estado === 'Cancelada' ? (
                    <Badge color="red" variant="filled" size="lg">Cancelada</Badge>
                ) : (
                    <SegmentedControl fullWidth disabled={!puedeAvanzar || (!tarea.asignadoAId && abierta)} value={tarea.estado} onChange={(estado) => guardar({ estado })}
                        data={[{ value: 'Pendiente', label: 'Pendiente' }, { value: 'En Progreso', label: 'En progreso' }, { value: 'Completada', label: 'Completada' }]} />
                )}

                {/* Datos */}
                <Group grow align="flex-start">
                    <Select comboboxProps={{ zIndex: 500 }} label="Prioridad" data={PRIORIDADES} value={tarea.prioridad} disabled={!puedeGestionar} allowDeselect={false} onChange={(prioridad) => prioridad && guardar({ prioridad })} />
                    <DateInput popoverProps={{ zIndex: 500 }} label="Vence" clearable disabled={!puedeGestionar} valueFormat="DD/MM/YYYY" placeholder="Sin fecha" value={fechaVencimientoDate}
                        onChange={(d) => guardar({ fechaVencimiento: aIso(d) })} />
                </Group>
                {puedeReasignar ? (
                    <Select comboboxProps={{ zIndex: 500 }} label="Responsable" searchable allowDeselect={false} data={opcionesResponsable} value={tarea.asignadoAId ? String(tarea.asignadoAId) : 'general'}
                        onChange={(v) => v && guardar({ asignadoAId: v === 'general' ? null : Number(v) })} />
                ) : (
                    <Text size="sm"><Text span c="dimmed">Responsable: </Text><b>{tarea.responsable?.nombre || 'Equipo (sin responsable)'}</b></Text>
                )}

                <Textarea label="Descripción" autosize minRows={2} maxRows={8} maxLength={2000} value={descripcion} disabled={!puedeGestionar} placeholder="Detalles, contexto, enlaces…"
                    onChange={(e) => setDescripcion(e.currentTarget.value)} onBlur={() => { if (descripcion !== (tarea.descripcion || '')) guardar({ descripcion }); }} />

                {/* Pasos */}
                <Box>
                    <Group gap="xs" mb={6}>
                        <ThemeIcon size="sm" variant="light" color="teal"><IconChecklist size={14} /></ThemeIcon>
                        <Text fw={700} size="sm">Pasos</Text>
                        {progreso.total > 0 && <Text size="xs" c="dimmed">{progreso.hechas} de {progreso.total}</Text>}
                    </Group>
                    {progreso.total > 0 && <Progress value={progreso.pct} size="sm" color="teal" mb="xs" radius="xl" />}
                    <Stack gap={4}>
                        {pasos.map((s) => (
                            <Group key={s.id} gap="xs" wrap="nowrap">
                                <Checkbox checked={s.hecha} disabled={!puedeAvanzar} onChange={(e) => marcarPaso(s.id, e.currentTarget.checked)} color="teal" radius="xl" />
                                <Text size="sm" td={s.hecha ? 'line-through' : undefined} c={s.hecha ? 'dimmed' : undefined} style={{ flex: 1 }}>{s.texto}</Text>
                                {puedeGestionar && <ActionIcon size="sm" variant="subtle" color="gray" onClick={() => quitarPaso(s.id)} aria-label="Quitar paso"><IconX size={14} /></ActionIcon>}
                            </Group>
                        ))}
                    </Stack>
                    {puedeGestionar && (
                        <TextInput mt="xs" size="xs" placeholder="Agregar un paso y pulsar Enter" value={nuevoPaso} onChange={(e) => setNuevoPaso(e.currentTarget.value)} maxLength={200}
                            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); agregarPaso(); } }} />
                    )}
                </Box>

                <Divider />

                {/* Conversación y bitácora */}
                <Box>
                    <Group gap="xs" mb={6}>
                        <ThemeIcon size="sm" variant="light" color="blue"><IconHistory size={14} /></ThemeIcon>
                        <Text fw={700} size="sm">Conversación y actividad</Text>
                    </Group>
                    <ScrollArea.Autosize mah={280} type="auto" offsetScrollbars>
                        {cargandoConversacion ? <Loader size="xs" type="dots" /> : (
                            <Stack gap={6}>
                                {(conversacion || []).map((c) => c.tipo === 'ACTIVIDAD' ? (
                                    <Text key={c.id} size="xs" c="dimmed" ta="center">{c.texto} · {formatearFechaHora(c.createdAt, { year: undefined })}</Text>
                                ) : (
                                    <Box key={c.id} p="xs" bg={c.autorId === yo.userId ? 'blue.0' : 'gray.0'} style={{ borderRadius: 10, alignSelf: c.autorId === yo.userId ? 'flex-end' : 'flex-start', maxWidth: '90%' }}>
                                        <Text size="xs" fw={700} c={c.autorId === yo.userId ? 'blue.8' : 'navy.9'}>{c.autor} <Text span size="xs" c="dimmed" fw={400}>· {formatearFechaHora(c.createdAt, { year: undefined })}</Text></Text>
                                        <Text size="sm" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{c.texto}</Text>
                                    </Box>
                                ))}
                                <div ref={finConversacion} />
                            </Stack>
                        )}
                    </ScrollArea.Autosize>
                    <Group gap="xs" mt="xs" wrap="nowrap" align="flex-end">
                        <Textarea style={{ flex: 1 }} autosize minRows={1} maxRows={4} placeholder="Escribe un comentario…" value={comentario} maxLength={1000}
                            onChange={(e) => setComentario(e.currentTarget.value)}
                            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); comentar(); } }} />
                        <ActionIcon size="lg" color="blue" loading={enviando} onClick={comentar} aria-label="Enviar comentario"><IconSend size={18} /></ActionIcon>
                    </Group>
                    <Text size="xs" c="dimmed" mt={4}>Quien creó la tarea y su responsable reciben un aviso con cada comentario.</Text>
                </Box>

                {puedeGestionar && (
                    <Group justify="space-between">
                        {tarea.estado !== 'Cancelada' && abierta ? <Button variant="subtle" color="gray" size="xs" onClick={() => guardar({ estado: 'Cancelada' }, 'Tarea cancelada')}>Cancelar tarea</Button> : <span />}
                        <Button variant="subtle" color="red" size="xs" leftSection={<IconTrash size={14} />} onClick={eliminar}>Eliminar</Button>
                    </Group>
                )}
            </Stack>
        </Drawer>
    );
}
