'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
    ActionIcon, Alert, Avatar, Badge, Box, Button, Checkbox, CloseButton, Collapse, Group, Loader, Modal, MultiSelect, Paper, Progress, ScrollArea, SegmentedControl, Select, SimpleGrid,
    Stack, Text, TextInput, Textarea, ThemeIcon, Title, Tooltip, UnstyledButton,
} from '@mantine/core';
import { DateInput } from '@mantine/dates';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
    IconArrowLeft, IconArrowRight, IconChecklist, IconChevronDown, IconChevronUp, IconCircleCheck, IconHandStop, IconLayoutKanban, IconListCheck, IconMessageCircle, IconPlus,
    IconSearch, IconSettings, IconSparkles, IconSun, IconUsers, IconUserShare,
} from '@tabler/icons-react';
import { useAuth } from '@/hooks/useAuth';
import { ABIERTA, COLOR_PRIORIDAD, PRIORIDADES, compararUrgencia, corto, diasHasta, etiquetaVencimiento, interpretarRapida, progresoSubtareas } from '@/app/constants/tareas';
import { formatearFecha } from '@/app/constants/hora';
import { useBorradorEstado } from '@/app/helpers/useBorradorFormulario';
import BarraBorrador from '@/app/components/ui/BarraBorrador';

const TareaDrawer = dynamic(() => import('./TareaDrawer'), { ssr: false });

async function pedir(url, opciones) {
    const res = await fetch(url, opciones);
    const cuerpo = await res.json().catch(() => null);
    if (!res.ok) throw new Error(cuerpo?.error || 'No se pudo completar la acción');
    return cuerpo;
}
const enviar = (metodo, cuerpo) => ({ method: metodo, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
const iniciales = (nombre) => String(nombre || '?').split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
const sinAcentos = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const aFecha = (iso) => (iso ? new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) : null);
const aIso = (d) => (d instanceof Date && !Number.isNaN(d.getTime()) ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : null);
const claveVistoDe = (userId) => `mediquir:tareas-visto-en:${userId}`;

// ---------------------------------------------------------------------------------------------------------------------------------
// Tarjeta de una tarea
// ---------------------------------------------------------------------------------------------------------------------------------
function TarjetaTarea({ t, yo, hoy, onAbrir, onCompletar, onTomar, onMover, mostrarResponsable = true, esNueva = false }) {
    const cerrada = !ABIERTA(t.estado);
    const puedeAvanzar = yo.esAdmin || t.creadoPorId === yo.userId || t.asignadoAId === yo.userId;
    const venc = etiquetaVencimiento(t.fechaVencimiento, t.estado, hoy);
    const prog = progresoSubtareas(t.subtareas);
    const general = !t.asignadoAId;

    return (
        <Paper
            withBorder
            radius="md"
            p="sm"
            className={esNueva && !cerrada ? 'tarea-card-nueva-pulso' : undefined}
            style={{
                borderLeft: `4px solid var(--mantine-color-${COLOR_PRIORIDAD[t.prioridad] || 'gray'}-5)`,
                opacity: cerrada ? 0.65 : 1,
                background: venc.alerta && !cerrada ? 'var(--mantine-color-red-0)' : esNueva && !cerrada ? 'var(--mantine-color-blue-0)' : undefined,
            }}
        >
            <Group wrap="nowrap" align="flex-start" gap="sm">
                {general && ABIERTA(t.estado) ? (
                    <Tooltip label="Tomar esta tarea"><ActionIcon color="blue" variant="light" radius="xl" onClick={() => onTomar(t)} aria-label="Tomar tarea"><IconHandStop size={16} /></ActionIcon></Tooltip>
                ) : (
                    <Checkbox mt={2} radius="xl" color="teal" size="md" checked={t.estado === 'Completada'} disabled={!puedeAvanzar || t.estado === 'Cancelada'} onChange={(e) => onCompletar(t, e.currentTarget.checked)} aria-label="Completar tarea" />
                )}
                <UnstyledButton onClick={() => onAbrir(t.id)} style={{ flex: 1, minWidth: 0 }}>
                    <Text fw={700} size="sm" lineClamp={2} td={cerrada ? 'line-through' : undefined} c={t.estado === 'Cancelada' ? 'red.8' : 'navy.9'}>{t.titulo}</Text>
                    <Group gap={6} mt={4} wrap="wrap">
                        {esNueva && !cerrada && <Badge size="xs" variant="filled" color="blue">Nueva</Badge>}
                        {t.prioridad !== 'Media' && <Badge size="xs" variant="light" color={COLOR_PRIORIDAD[t.prioridad] || 'gray'}>{t.prioridad}</Badge>}
                        {t.fechaVencimiento && <Badge size="xs" variant={venc.alerta && !cerrada ? 'filled' : 'light'} color={venc.color}>{venc.texto}</Badge>}
                        {prog.total > 0 && <Badge size="xs" variant="light" color="teal" leftSection={<IconChecklist size={10} />}>{prog.hechas}/{prog.total}</Badge>}
                        {t.comentarios > 0 && <Badge size="xs" variant="light" color="gray" leftSection={<IconMessageCircle size={10} />}>{t.comentarios}</Badge>}
                        {general && <Badge size="xs" variant="gradient" gradient={{ from: 'indigo', to: 'cyan' }}>Equipo</Badge>}
                        {t.estado === 'En Progreso' && <Badge size="xs" variant="dot" color="blue">En progreso</Badge>}
                        {t.estado === 'Cancelada' && <Badge size="xs" color="red">Cancelada</Badge>}
                    </Group>
                    {prog.total > 0 && ABIERTA(t.estado) && <Progress value={prog.pct} size={3} mt={6} color="teal" radius="xl" />}
                </UnstyledButton>
                <Stack gap={4} align="flex-end">
                    {mostrarResponsable && t.responsable && t.asignadoAId !== yo.userId && (
                        <Tooltip label={`Responsable: ${t.responsable.nombre}`}><Avatar size="sm" radius="xl" color="blue">{iniciales(t.responsable.nombre)}</Avatar></Tooltip>
                    )}
                    {onMover && (
                        <Group gap={2} wrap="nowrap">
                            {onMover.atras && <ActionIcon size="sm" variant="subtle" onClick={() => onMover.atras(t)} aria-label="Mover atrás"><IconArrowLeft size={14} /></ActionIcon>}
                            {onMover.adelante && <ActionIcon size="sm" variant="subtle" onClick={() => onMover.adelante(t)} aria-label="Mover adelante"><IconArrowRight size={14} /></ActionIcon>}
                        </Group>
                    )}
                </Stack>
            </Group>
        </Paper>
    );
}

function Grupo({ titulo, color, icono: Icono, cantidad, children, abierto = true }) {
    const [visible, setVisible] = useState(abierto);
    if (!cantidad) return null;
    return (
        <Box>
            <UnstyledButton onClick={() => setVisible((v) => !v)} w="100%" mb={6}>
                <Group gap={6}>
                    {Icono && <ThemeIcon size="sm" variant="light" color={color}><Icono size={13} /></ThemeIcon>}
                    <Text fw={800} size="xs" tt="uppercase" c={`${color}.8`} style={{ letterSpacing: 0.6 }}>{titulo}</Text>
                    <Badge size="xs" variant="light" color={color} circle>{cantidad}</Badge>
                    {visible ? <IconChevronUp size={14} color="var(--mantine-color-gray-6)" /> : <IconChevronDown size={14} color="var(--mantine-color-gray-6)" />}
                </Group>
            </UnstyledButton>
            <Collapse in={visible}><Stack gap={6}>{children}</Stack></Collapse>
        </Box>
    );
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Nueva tarea con todos los campos
// ---------------------------------------------------------------------------------------------------------------------------------
function NuevaTareaModal({ opened, onClose, yo, asignables, onCreada, inicial = null }) {
    const vacio = { titulo: '', descripcion: '', prioridad: 'Media', fecha: null, asignado: 'yo', pasos: '' };
    const [f, setF] = useState(vacio);
    const [guardando, setGuardando] = useState(false);

    useEffect(() => {
        if (!opened) return;
        setF({
            titulo: inicial?.titulo || '',
            descripcion: '',
            prioridad: inicial?.prioridad || 'Media',
            fecha: aFecha(inicial?.fecha),
            asignado: yo?.puedeAsignar && inicial?.asignado ? inicial.asignado : 'yo',
            pasos: '',
        });
    }, [opened]); // eslint-disable-line react-hooks/exhaustive-deps

    const { hayBorrador, recuperado, limpiarBorrador, empezarDeCero } = useBorradorEstado({
        clave: 'tarea-nueva',
        valor: f,
        setValor: setF,
        valorBase: vacio,
        habilitado: opened && !inicial?.desdeRapida,
    });

    const opciones = [
        { value: 'yo', label: 'Yo' },
        { value: 'general', label: '📢 Equipo (cualquiera la toma)' },
        ...(asignables || []).filter((p) => p.id !== yo.userId).map((p) => ({ value: String(p.id), label: `${p.nombre} · ${p.puestos}` })),
    ];

    const crear = async () => {
        if (guardando || !yo?.userId) return;
        if (!f.titulo.trim()) { notifications.show({ color: 'red', message: 'Escribe el título de la tarea' }); return; }
        setGuardando(true);
        try {
            const asignadoAId = !yo.puedeAsignar || f.asignado === 'yo'
                ? yo.userId
                : f.asignado === 'general'
                    ? 'general'
                    : Number(f.asignado);
            const res = await pedir('/api/tareas', enviar('POST', {
                titulo: f.titulo,
                descripcion: f.descripcion,
                prioridad: f.prioridad,
                fechaVencimiento: aIso(f.fecha),
                asignadoAId,
                subtareas: f.pasos.split('\n').map((s) => s.trim()).filter(Boolean),
            }));
            limpiarBorrador();
            notifications.show({ color: 'teal', message: 'Tarea creada' });
            onCreada?.(res?.tarea, Boolean(inicial?.desdeRapida));
            onClose();
        } catch (e) {
            notifications.show({ color: 'red', title: 'No se pudo crear', message: e.message });
        } finally {
            setGuardando(false);
        }
    };

    return (
        <Modal opened={opened} onClose={onClose} title={<Text fw={800}>Nueva tarea</Text>} centered zIndex={400}>
            <BarraBorrador hayBorrador={hayBorrador} recuperado={recuperado} onEmpezarDeCero={() => empezarDeCero()} compacto />
            <Stack gap="sm">
                <TextInput label="¿Qué hay que hacer?" data-autofocus value={f.titulo} onChange={(e) => setF({ ...f, titulo: e.currentTarget.value })} maxLength={200} />
                <Textarea label="Detalles (opcional)" autosize minRows={2} maxRows={6} maxLength={2000} value={f.descripcion} onChange={(e) => setF({ ...f, descripcion: e.currentTarget.value })} />
                <SimpleGrid cols={2}>
                    <Select comboboxProps={{ zIndex: 500 }} label="Prioridad" data={PRIORIDADES} value={f.prioridad} allowDeselect={false} onChange={(v) => setF({ ...f, prioridad: v })} />
                    <DateInput popoverProps={{ zIndex: 500 }} label="Vence" clearable valueFormat="DD/MM/YYYY" placeholder="Sin fecha" value={f.fecha} onChange={(d) => setF({ ...f, fecha: d })} />
                </SimpleGrid>
                {yo.puedeAsignar && <Select comboboxProps={{ zIndex: 500 }} label="Responsable" searchable allowDeselect={false} data={opciones} value={f.asignado} onChange={(v) => setF({ ...f, asignado: v })} />}
                <Textarea label="Pasos (uno por línea, opcional)" autosize minRows={2} maxRows={8} value={f.pasos} onChange={(e) => setF({ ...f, pasos: e.currentTarget.value })} placeholder={'Llamar al proveedor\nConfirmar precio\nEnviar orden'} />
                <Group justify="flex-end"><Button variant="default" onClick={onClose}>Cancelar</Button><Button loading={guardando} onClick={crear}>Crear tarea</Button></Group>
            </Stack>
        </Modal>
    );
}

// Quién puede asignar tareas (solo administradores con rol admin)
function ConfigAsignacion({ opened, onClose }) {
    const [permisos, setPermisos] = useState({ departamentos: [], puestos: [], usuarios: [] });
    const [departamentos, setDepartamentos] = useState([]);
    const [puestos, setPuestos] = useState([]);
    const [guardando, setGuardando] = useState(false);
    useEffect(() => {
        if (!opened) return;
        (async () => {
            try {
                const [p, d, pu] = await Promise.all([fetch('/api/superuser/permissions'), fetch('/api/rrhh/departamentos'), fetch('/api/rrhh/puestos')]);
                if (p.ok) setPermisos((await p.json())['config:asignar-tareas'] || { departamentos: [], puestos: [], usuarios: [] });
                if (d.ok) setDepartamentos((await d.json()).map((x) => x.nombre));
                if (pu.ok) setPuestos((await pu.json()).map((x) => x.nombre));
            } catch (e) { console.error(e); }
        })();
    }, [opened]);
    const guardar = async () => {
        setGuardando(true);
        try {
            await pedir('/api/superuser/permissions', enviar('POST', { 'config:asignar-tareas': permisos }));
            notifications.show({ color: 'teal', message: 'Permisos de asignación actualizados' });
            onClose();
        } catch (e) { notifications.show({ color: 'red', message: e.message }); } finally { setGuardando(false); }
    };
    return (
        <Modal opened={opened} onClose={onClose} title={<Text fw={800}>Quién puede asignar tareas</Text>} centered zIndex={400}>
            <Stack>
                <Text size="sm" c="dimmed">Elige qué departamentos y puestos pueden asignar tareas a su propio departamento. Presidencia y administración siempre pueden asignar a cualquiera.</Text>
                <MultiSelect comboboxProps={{ zIndex: 500 }} label="Departamentos" data={departamentos} value={permisos.departamentos || []} onChange={(v) => setPermisos({ ...permisos, departamentos: v })} searchable clearable />
                <MultiSelect comboboxProps={{ zIndex: 500 }} label="Puestos" data={puestos} value={permisos.puestos || []} onChange={(v) => setPermisos({ ...permisos, puestos: v })} searchable clearable />
                <Button loading={guardando} onClick={guardar}>Guardar</Button>
            </Stack>
        </Modal>
    );
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Panel principal
// ---------------------------------------------------------------------------------------------------------------------------------
export default function TareasPanel() {
    const { user } = useAuth();
    const queryClient = useQueryClient();
    const router = useRouter();
    const pathname = usePathname();
    const searchParams = useSearchParams();

    const [vista, setVista] = useState('dia');
    const [alcance, setAlcance] = useState('mias');
    const [busqueda, setBusqueda] = useState('');
    const [rapida, setRapida] = useState('');
    const [asignadoRapido, setAsignadoRapido] = useState(null); // { id: number | 'general', nombre: string } | null
    const [indiceMencion, setIndiceMencion] = useState(0);
    const [creandoRapida, setCreandoRapida] = useState(false);
    const [abiertaId, setAbiertaId] = useState(null);
    const [modalNueva, setModalNueva] = useState(false);
    const [inicialModal, setInicialModal] = useState(null);
    const [modalConfig, setModalConfig] = useState(false);
    const [verCompletadas, setVerCompletadas] = useState(false);
    const [nuevasIds, setNuevasIds] = useState(() => new Set());
    const inputRapidaRef = useRef(null);
    const inicializadoVistoRef = useRef(null);

    const { data, isLoading, error } = useQuery({
        queryKey: ['tareas'],
        enabled: Boolean(user?.id),
        queryFn: () => pedir('/api/tareas'),
        staleTime: 10 * 60_000,
        refetchInterval: false,
        refetchOnWindowFocus: false,
    });
    const yo = data?.yo;
    const hoy = data?.hoy;
    const { data: asignables } = useQuery({
        queryKey: ['tareas-asignables'],
        enabled: Boolean(yo?.puedeAsignar),
        queryFn: () => pedir('/api/tareas/asignables'),
        staleTime: 10 * 60_000,
        refetchOnWindowFocus: false,
    });

    const cerrarDrawer = () => {
        setAbiertaId(null);
        if (searchParams.get('tarea')) router.replace(pathname, { scroll: false });
    };

    // Un aviso apunta a /superuser?tarea=ID: se abre esa tarea incluso si ya estamos en /superuser
    useEffect(() => {
        const id = Number(searchParams.get('tarea'));
        if (id > 0) setAbiertaId(id);
    }, [searchParams]);

    const tareas = useMemo(() => data?.tareas || [], [data]);
    const filtro = busqueda.trim().toLowerCase();
    const coincide = (t) => !filtro || t.titulo.toLowerCase().includes(filtro) || (t.descripcion || '').toLowerCase().includes(filtro);

    const mias = useMemo(() => (yo ? tareas.filter((t) => t.asignadoAId === yo.userId) : []), [tareas, yo]);
    const delegadas = useMemo(() => (yo ? tareas.filter((t) => t.creadoPorId === yo.userId && t.asignadoAId && t.asignadoAId !== yo.userId) : []), [tareas, yo]);
    const equipo = useMemo(() => tareas.filter((t) => !t.asignadoAId && ABIERTA(t.estado)), [tareas]);
    const abiertasMias = mias.filter((t) => ABIERTA(t.estado));

    const resumen = useMemo(() => {
        if (!hoy) return { vencidas: 0, hoy: 0, progreso: 0 };
        const conFecha = abiertasMias.filter((t) => t.fechaVencimiento).map((t) => diasHasta(t.fechaVencimiento.slice(0, 10), hoy));
        return { vencidas: conFecha.filter((d) => d < 0).length, hoy: conFecha.filter((d) => d === 0).length, progreso: abiertasMias.filter((t) => t.estado === 'En Progreso').length };
    }, [abiertasMias, hoy]);

    // ---- Helpers de caché (evitan refetches innecesarios; Pusher sincroniza cambios ajenos) ----
    const insertarTareaEnCache = (nueva) => {
        if (!nueva?.id) return;
        queryClient.setQueryData(['tareas'], (previo) => {
            if (!previo) return previo;
            if (previo.tareas.some((t) => t.id === nueva.id)) {
                return { ...previo, tareas: previo.tareas.map((t) => (t.id === nueva.id ? nueva : t)) };
            }
            return { ...previo, tareas: [nueva, ...previo.tareas] };
        });
    };

    const actualizarTareaEnCache = (actualizada) => {
        if (!actualizada?.id) return;
        queryClient.setQueryData(['tareas'], (previo) => {
            if (!previo) return previo;
            const existe = previo.tareas.some((t) => t.id === actualizada.id);
            return {
                ...previo,
                tareas: existe
                    ? previo.tareas.map((t) => (t.id === actualizada.id ? actualizada : t))
                    : [actualizada, ...previo.tareas],
            };
        });
    };

    const eliminarTareaDeCache = (id) => {
        queryClient.setQueryData(['tareas'], (previo) => (previo ? { ...previo, tareas: previo.tareas.filter((t) => t.id !== id) } : previo));
        queryClient.removeQueries({ queryKey: ['tarea', id], exact: true });
        queryClient.removeQueries({ queryKey: ['tarea-comentarios', id], exact: true });
    };

    // ---- Pulso para tareas nuevas asignadas por otras personas o del equipo ----
    const guardarVistoAhora = (uid) => {
        if (!uid || typeof window === 'undefined') return;
        try { window.localStorage.setItem(claveVistoDe(uid), String(Date.now())); } catch { /* ignore */ }
    };

    const marcarVista = (id) => {
        setNuevasIds((prev) => {
            if (!prev.has(id)) return prev;
            const next = new Set(prev);
            next.delete(id);
            if (next.size === 0 && yo?.userId) guardarVistoAhora(yo.userId);
            return next;
        });
    };

    const marcarTodasVistas = () => {
        setNuevasIds(new Set());
        if (yo?.userId) guardarVistoAhora(yo.userId);
    };

    useEffect(() => {
        if (!yo?.userId || typeof window === 'undefined') return;
        const uid = yo.userId;
        if (inicializadoVistoRef.current === uid) return;
        inicializadoVistoRef.current = uid;

        let vistoTs = 0;
        try {
            const raw = window.localStorage.getItem(claveVistoDe(uid));
            if (raw === null) {
                guardarVistoAhora(uid);
                return;
            }
            vistoTs = Number(raw) || 0;
        } catch {
            return;
        }
        const recientes = tareas
            .filter((t) => ABIERTA(t.estado) && t.creadoPorId !== uid && (t.asignadoAId === uid || t.asignadoAId === null) && new Date(t.createdAt).getTime() > vistoTs)
            .map((t) => t.id);
        if (recientes.length) setNuevasIds((prev) => new Set([...prev, ...recientes]));
    }, [yo?.userId, tareas]);

    useEffect(() => {
        if (!yo?.userId) return undefined;
        const alLlegarTarea = (e) => {
            const tareaId = Number(e.detail?.tareaId);
            if (tareaId > 0) setNuevasIds((prev) => new Set(prev).add(tareaId));
        };
        window.addEventListener('mediquir:tarea-nueva', alLlegarTarea);
        return () => window.removeEventListener('mediquir:tarea-nueva', alLlegarTarea);
    }, [yo?.userId]);

    useEffect(() => {
        if (!yo?.userId || nuevasIds.size === 0) return;
        const vigentes = new Set(
            tareas
                .filter((t) => ABIERTA(t.estado) && (t.asignadoAId === yo.userId || t.asignadoAId === null))
                .map((t) => t.id)
        );
        setNuevasIds((prev) => {
            let cambio = false;
            const next = new Set();
            for (const id of prev) {
                if (vigentes.has(id)) next.add(id);
                else cambio = true;
            }
            if (!cambio) return prev;
            if (next.size === 0) guardarVistoAhora(yo.userId);
            return next;
        });
    }, [tareas, yo?.userId, nuevasIds.size]);

    const abrirTarea = (id) => {
        marcarVista(id);
        setAbiertaId(id);
    };

    // Cambios con actualización optimista en caché (si el servidor rechaza, se revierte)
    const cambiar = async (id, cuerpo, mensaje) => {
        marcarVista(id);
        const previo = queryClient.getQueryData(['tareas']);
        queryClient.setQueryData(['tareas'], (actual) => {
            if (!actual) return actual;
            return {
                ...actual,
                tareas: actual.tareas.map((t) => {
                    if (t.id !== id) return t;
                    if (cuerpo.accion === 'TOMAR') {
                        return { ...t, asignadoAId: yo.userId, estado: 'En Progreso', responsable: { id: yo.userId, nombre: 'Yo' } };
                    }
                    if (cuerpo.estado) {
                        return { ...t, estado: cuerpo.estado, ...(cuerpo.estado === 'Completada' ? { completadaAt: new Date().toISOString() } : {}) };
                    }
                    return t;
                }),
            };
        });
        try {
            const res = await pedir(`/api/tareas/${id}`, enviar('PATCH', cuerpo));
            if (res?.tarea) actualizarTareaEnCache(res.tarea);
            if (mensaje) notifications.show({ color: 'teal', message: mensaje });
        } catch (e) {
            if (previo) queryClient.setQueryData(['tareas'], previo);
            notifications.show({ color: 'red', title: 'No se pudo cambiar', message: e.message });
        }
    };
    const completar = (t, hecha) => cambiar(t.id, { estado: hecha ? 'Completada' : 'Pendiente' });
    const tomar = (t) => cambiar(t.id, { accion: 'TOMAR' }, 'Ahora esta tarea es tuya');

    // ---- Añadir rápido + autocompletado de @menciones ----
    const mencionMatch = useMemo(() => {
        if (!yo?.puedeAsignar) return null;
        const m = /(?:^|\s)@([^\s@]*)$/.exec(rapida);
        return m ? { completo: m[0], query: m[1] } : null;
    }, [rapida, yo?.puedeAsignar]);

    const sugerenciasMencion = useMemo(() => {
        if (!mencionMatch) return [];
        const q = sinAcentos(mencionMatch.query);
        const base = [
            { id: 'general', nombre: 'Equipo', puestos: 'Cualquiera la toma', esGeneral: true },
            ...(asignables || []).filter((p) => p.id !== yo?.userId),
        ];
        if (!q) return base.slice(0, 8);
        return base
            .filter((p) => sinAcentos(p.nombre).includes(q) || sinAcentos(p.puestos).includes(q) || (p.esGeneral && ('equipo'.startsWith(q) || 'general'.startsWith(q) || 'todos'.startsWith(q))))
            .slice(0, 8);
    }, [mencionMatch, asignables, yo?.userId]);

    useEffect(() => { setIndiceMencion(0); }, [mencionMatch?.query]);

    const elegirMencion = (item) => {
        setRapida((prev) => prev.replace(/(?:^|\s)@[^\s@]*$/, (m) => (m.startsWith(' ') ? ' ' : '')).replace(/^\s+/, ''));
        setAsignadoRapido({ id: item.id, nombre: item.nombre });
        setIndiceMencion(0);
        inputRapidaRef.current?.focus();
    };

    const interpretada = useMemo(() => (
        rapida.trim() && hoy
            ? interpretarRapida(rapida, { hoy, personas: asignables || [], puedeAsignar: Boolean(yo?.puedeAsignar) })
            : null
    ), [rapida, hoy, yo?.puedeAsignar, asignables]);

    const asignadoEfectivo = useMemo(() => {
        if (!yo?.puedeAsignar) return { id: yo?.userId, nombre: null };
        if (asignadoRapido) return asignadoRapido;
        if (interpretada?.asignadoAId) return { id: interpretada.asignadoAId, nombre: interpretada.asignadoNombre };
        return { id: yo?.userId, nombre: null };
    }, [yo?.puedeAsignar, yo?.userId, asignadoRapido, interpretada]);

    const elegirCoincidencia = (persona) => {
        setRapida((prev) => prev.replace(/(?:^|\s)@[^\s,.;:!?)]+(?=[\s,.;:!?)]|$)/, (m) => (m.startsWith(' ') ? ' ' : '')).replace(/\s+/g, ' ').trimStart());
        setAsignadoRapido({ id: persona.id, nombre: persona.nombre });
        inputRapidaRef.current?.focus();
    };

    const crearRapida = async () => {
        if (creandoRapida || !yo?.userId || !interpretada?.titulo) return;
        if (yo.puedeAsignar && !asignadoRapido && interpretada.coincidenciasAsignado?.length > 1) {
            notifications.show({ color: 'orange', message: 'Hay más de una persona con ese nombre. Elige una de las sugerencias.' });
            return;
        }
        setCreandoRapida(true);
        try {
            const res = await pedir('/api/tareas', enviar('POST', {
                titulo: interpretada.titulo,
                prioridad: interpretada.prioridad || 'Media',
                fechaVencimiento: interpretada.fecha,
                asignadoAId: asignadoEfectivo.id ?? yo.userId,
            }));
            if (res?.tarea) insertarTareaEnCache(res.tarea);
            setRapida('');
            setAsignadoRapido(null);
            notifications.show({ color: 'teal', message: asignadoEfectivo.nombre ? `Tarea creada para ${asignadoEfectivo.nombre}` : 'Tarea creada' });
        } catch (e) {
            notifications.show({ color: 'red', title: 'No se pudo crear', message: e.message });
        } finally {
            setCreandoRapida(false);
        }
    };

    const abrirModalNueva = () => {
        if (rapida.trim() && interpretada) {
            const asignadoStr = asignadoEfectivo.id === 'general'
                ? 'general'
                : asignadoEfectivo.id && asignadoEfectivo.id !== yo?.userId
                    ? String(asignadoEfectivo.id)
                    : 'yo';
            setInicialModal({
                titulo: interpretada.titulo || rapida.trim(),
                prioridad: interpretada.prioridad || 'Media',
                fecha: interpretada.fecha || null,
                asignado: asignadoStr,
                desdeRapida: true,
            });
        } else {
            setInicialModal(null);
        }
        setModalNueva(true);
    };

    const abierta = tareas.find((t) => t.id === abiertaId) || null;
    // Tarea de un aviso que ya no está en la lista (cerrada hace tiempo): se pide sola
    const { data: tareaSuelta, isError: errorTareaSuelta } = useQuery({
        queryKey: ['tarea', abiertaId],
        enabled: Boolean(abiertaId && !abierta && yo),
        queryFn: () => pedir(`/api/tareas/${abiertaId}`),
        retry: false,
        staleTime: 5 * 60_000,
    });
    useEffect(() => {
        if (!errorTareaSuelta || !abiertaId) return;
        notifications.show({ color: 'orange', message: 'La tarea solicitada ya no existe o no tienes acceso.' });
        cerrarDrawer();
    }, [errorTareaSuelta]); // eslint-disable-line react-hooks/exhaustive-deps

    const tareaDrawer = abierta || tareaSuelta || null;

    if (!user?.id) return null;

    const tarjeta = (t, extra = {}) => (
        <TarjetaTarea key={t.id} t={t} yo={yo} hoy={hoy} onAbrir={abrirTarea} onCompletar={completar} onTomar={tomar} esNueva={nuevasIds.has(t.id)} {...extra} />
    );

    // ---- Vista "Mi día" ----
    const vistaDia = () => {
        const ordenadas = abiertasMias.filter(coincide).sort((a, b) => compararUrgencia(a, b, hoy));
        const dias = (t) => (t.fechaVencimiento ? diasHasta(t.fechaVencimiento.slice(0, 10), hoy) : null);
        const vencidas = ordenadas.filter((t) => dias(t) !== null && dias(t) < 0);
        const deHoy = ordenadas.filter((t) => dias(t) === 0);
        const semana = ordenadas.filter((t) => dias(t) !== null && dias(t) >= 1 && dias(t) <= 7);
        const despues = ordenadas.filter((t) => dias(t) !== null && dias(t) > 7);
        const sinFecha = ordenadas.filter((t) => dias(t) === null);
        const completadas = mias.filter((t) => t.estado === 'Completada' && coincide(t)).sort((a, b) => String(b.completadaAt || '').localeCompare(String(a.completadaAt || ''))).slice(0, 8);
        return (
            <Stack gap="md">
                {ordenadas.length === 0 && (
                    <Stack align="center" gap={4} py="lg">
                        <ThemeIcon size={48} radius="xl" variant="light" color="teal"><IconSparkles size={26} /></ThemeIcon>
                        <Text fw={700} c="navy.9">{filtro ? 'Nada coincide con tu búsqueda' : '¡Todo al día!'}</Text>
                        <Text size="sm" c="dimmed">{filtro ? 'Prueba con otra palabra.' : 'No tienes tareas pendientes. Escribe una arriba para añadirla.'}</Text>
                    </Stack>
                )}
                <Grupo titulo="Vencidas" color="red" icono={IconCircleCheck} cantidad={vencidas.length}>{vencidas.map((t) => tarjeta(t))}</Grupo>
                <Grupo titulo="Para hoy" color="orange" icono={IconSun} cantidad={deHoy.length}>{deHoy.map((t) => tarjeta(t))}</Grupo>
                <Grupo titulo="Esta semana" color="blue" cantidad={semana.length}>{semana.map((t) => tarjeta(t))}</Grupo>
                <Grupo titulo="Más adelante" color="gray" cantidad={despues.length} abierto={false}>{despues.map((t) => tarjeta(t))}</Grupo>
                <Grupo titulo="Sin fecha" color="gray" cantidad={sinFecha.length}>{sinFecha.map((t) => tarjeta(t))}</Grupo>
                {completadas.length > 0 && (
                    <Box>
                        <Button variant="subtle" size="compact-xs" color="gray" onClick={() => setVerCompletadas((v) => !v)} rightSection={verCompletadas ? <IconChevronUp size={12} /> : <IconChevronDown size={12} />}>Completadas recientemente ({completadas.length})</Button>
                        <Collapse in={verCompletadas}><Stack gap={6} mt={6}>{completadas.map((t) => tarjeta(t))}</Stack></Collapse>
                    </Box>
                )}
            </Stack>
        );
    };

    // ---- Vista "Tablero" ----
    const vistaTablero = () => {
        const base = (alcance === 'todas' ? tareas : tareas.filter((t) => t.asignadoAId === yo.userId || t.creadoPorId === yo.userId || !t.asignadoAId)).filter(coincide);
        const hace7 = Date.now() - 7 * 86400000;
        const cols = [
            { estado: 'Pendiente', titulo: 'Pendientes', color: 'gray', lista: base.filter((t) => t.estado === 'Pendiente').sort((a, b) => compararUrgencia(a, b, hoy)) },
            { estado: 'En Progreso', titulo: 'En progreso', color: 'blue', lista: base.filter((t) => t.estado === 'En Progreso').sort((a, b) => compararUrgencia(a, b, hoy)) },
            { estado: 'Completada', titulo: 'Completadas (7 días)', color: 'teal', lista: base.filter((t) => t.estado === 'Completada' && new Date(t.completadaAt || t.updatedAt).getTime() >= hace7) },
        ];
        const orden = ['Pendiente', 'En Progreso', 'Completada'];
        const mover = (t, delta) => cambiar(t.id, { estado: orden[orden.indexOf(t.estado) + delta] });
        const puedeMover = (t) => (yo.esAdmin || t.creadoPorId === yo.userId || t.asignadoAId === yo.userId) && t.asignadoAId;
        return (
            <Stack gap="sm">
                {(yo.esAdmin || yo.puedeAsignar) && <SegmentedControl size="xs" value={alcance} onChange={setAlcance} data={[{ value: 'mias', label: 'Las mías y del equipo' }, { value: 'todas', label: 'Todas' }]} />}
                <SimpleGrid cols={{ base: 1, md: 3 }} spacing="sm">
                    {cols.map((c) => (
                        <Paper key={c.estado} radius="md" p="xs" bg="gray.0" withBorder>
                            <Group justify="space-between" mb={8} px={4}><Text fw={800} size="xs" tt="uppercase" c={`${c.color}.8`}>{c.titulo}</Text><Badge size="sm" circle variant="light" color={c.color}>{c.lista.length}</Badge></Group>
                            <ScrollArea.Autosize mah={460} type="auto" offsetScrollbars>
                                <Stack gap={6}>
                                    {c.lista.map((t) => tarjeta(t, { onMover: puedeMover(t) ? { atras: c.estado !== 'Pendiente' ? (x) => mover(x, -1) : null, adelante: c.estado !== 'Completada' ? (x) => mover(x, 1) : null } : null }))}
                                    {c.lista.length === 0 && <Text size="xs" c="dimmed" ta="center" py="md">Nada por aquí</Text>}
                                </Stack>
                            </ScrollArea.Autosize>
                        </Paper>
                    ))}
                </SimpleGrid>
            </Stack>
        );
    };

    // ---- Vista "Delegadas" (lo que le pedí a otros) ----
    const vistaDelegadas = () => {
        const lista = delegadas.filter(coincide);
        const porPersona = new Map();
        lista.forEach((t) => { const k = t.responsable?.nombre || '—'; if (!porPersona.has(k)) porPersona.set(k, []); porPersona.get(k).push(t); });
        if (!lista.length) return <Text c="dimmed" ta="center" py="lg" size="sm">{filtro ? 'Nada coincide con tu búsqueda.' : 'No le has encargado tareas a nadie todavía.'}</Text>;
        return (
            <Stack gap="md">
                {[...porPersona.entries()].map(([nombre, ts]) => {
                    const cerradas = ts.filter((t) => !ABIERTA(t.estado)).length;
                    return (
                        <Box key={nombre}>
                            <Group gap="xs" mb={6}><Avatar size="sm" radius="xl" color="blue">{iniciales(nombre)}</Avatar><Text fw={800} size="sm" c="navy.9">{nombre}</Text><Text size="xs" c="dimmed">{cerradas} de {ts.length} listas</Text></Group>
                            <Progress value={(cerradas / ts.length) * 100} size={4} color="teal" mb={8} radius="xl" />
                            <Stack gap={6}>{ts.sort((a, b) => compararUrgencia(a, b, hoy)).map((t) => tarjeta(t, { mostrarResponsable: false }))}</Stack>
                        </Box>
                    );
                })}
            </Stack>
        );
    };

    // ---- Vista "Equipo" (tareas sin responsable) ----
    const vistaEquipo = () => {
        const lista = equipo.filter(coincide).sort((a, b) => compararUrgencia(a, b, hoy));
        if (!lista.length) return <Text c="dimmed" ta="center" py="lg" size="sm">No hay tareas generales sin tomar. </Text>;
        return <Stack gap={6}><Alert variant="light" color="indigo" icon={<IconHandStop size={16} />} p="xs"><Text size="xs">Estas tareas son de todos: pulsa la manito para tomar una y hacerla tuya.</Text></Alert>{lista.map((t) => tarjeta(t))}</Stack>;
    };

    const vistas = [
        { value: 'dia', label: <Group gap={4} wrap="nowrap"><IconSun size={14} /> Mi día</Group> },
        { value: 'tablero', label: <Group gap={4} wrap="nowrap"><IconLayoutKanban size={14} /> Tablero</Group> },
        { value: 'delegadas', label: <Group gap={4} wrap="nowrap"><IconUserShare size={14} /> Delegadas{delegadas.filter((t) => ABIERTA(t.estado)).length ? ` (${delegadas.filter((t) => ABIERTA(t.estado)).length})` : ''}</Group> },
        { value: 'equipo', label: <Group gap={4} wrap="nowrap"><IconUsers size={14} /> Equipo{equipo.length ? ` (${equipo.length})` : ''}</Group> },
    ];

    const irANuevas = () => {
        const hayMias = abiertasMias.some((t) => nuevasIds.has(t.id));
        setVista(hayMias ? 'dia' : 'equipo');
    };

    const hayNuevas = nuevasIds.size > 0;
    const hayAmbiguedad = Boolean(yo?.puedeAsignar && !asignadoRapido && interpretada?.coincidenciasAsignado?.length > 1);

    return (
        <Box p={{ base: 'sm', sm: 'lg' }} className={hayNuevas ? 'tareas-panel-pulso' : undefined}>
            <Group justify="space-between" mb="sm" wrap="wrap" gap="sm">
                <Group gap="sm">
                    <ThemeIcon variant="gradient" gradient={{ from: 'blue', to: 'cyan' }} size="lg" radius="md"><IconListCheck size={20} /></ThemeIcon>
                    <Box>
                        <Group gap={6} wrap="nowrap">
                            <Title order={4} c="navy.9" lh={1.1}>Tareas</Title>
                            {hayNuevas && <Box className="tarea-punto-nuevo" />}
                        </Group>
                        <Text size="xs" c="dimmed">{hoy ? formatearFecha(hoy) : ''}{yo?.puedeAsignar ? ' · puedes asignar a tu equipo' : ''}</Text>
                    </Box>
                    {yo?.puedeConfigurarPermisos && <ActionIcon variant="subtle" color="blue" onClick={() => setModalConfig(true)} aria-label="Quién puede asignar tareas"><IconSettings size={18} /></ActionIcon>}
                </Group>
                <Group gap="xs">
                    {hayNuevas && (
                        <Tooltip label="Haz clic para verlas (o doble clic para marcar todas vistas)">
                            <Badge color="blue" variant="filled" size="lg" onClick={irANuevas} onDoubleClick={marcarTodasVistas} style={{ cursor: 'pointer' }}>
                                {nuevasIds.size} nueva{nuevasIds.size === 1 ? '' : 's'}
                            </Badge>
                        </Tooltip>
                    )}
                    {resumen.vencidas > 0 && <Badge color="red" variant="filled" size="lg" onClick={() => setVista('dia')} style={{ cursor: 'pointer' }}>{resumen.vencidas} vencida{resumen.vencidas === 1 ? '' : 's'}</Badge>}
                    {resumen.hoy > 0 && <Badge color="orange" variant="light" size="lg" onClick={() => setVista('dia')} style={{ cursor: 'pointer' }}>{resumen.hoy} para hoy</Badge>}
                    {resumen.progreso > 0 && <Badge color="blue" variant="light" size="lg">{resumen.progreso} en progreso</Badge>}
                    <Button leftSection={<IconPlus size={16} />} radius="xl" size="xs" disabled={!yo} onClick={abrirModalNueva}>Nueva tarea</Button>
                </Group>
            </Group>

            {/* Añadir rápido */}
            <Box style={{ position: 'relative' }} mb="sm">
                <Paper withBorder radius="md" p="xs" bg="blue.0" style={{ borderColor: 'var(--mantine-color-blue-2)' }}>
                    <TextInput
                        ref={inputRapidaRef}
                        variant="unstyled" size="sm" leftSection={<IconSparkles size={16} color="var(--mantine-color-blue-6)" />} value={rapida} maxLength={220}
                        disabled={!yo}
                        placeholder={yo?.puedeAsignar ? 'Escribe una tarea… ej: Llamar al proveedor mañana !alta @luis o @equipo' : 'Escribe una tarea… ej: Ordenar el depósito el viernes !alta'}
                        onChange={(e) => setRapida(e.currentTarget.value)}
                        onKeyDown={(e) => {
                            if (sugerenciasMencion.length > 0) {
                                if (e.key === 'ArrowDown') { e.preventDefault(); setIndiceMencion((i) => (i + 1) % sugerenciasMencion.length); return; }
                                if (e.key === 'ArrowUp') { e.preventDefault(); setIndiceMencion((i) => (i - 1 + sugerenciasMencion.length) % sugerenciasMencion.length); return; }
                                if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); elegirMencion(sugerenciasMencion[indiceMencion] || sugerenciasMencion[0]); return; }
                                if (e.key === 'Escape') { e.preventDefault(); setRapida((prev) => prev.replace(/(?:^|\s)@[^\s@]*$/, '')); return; }
                            }
                            if (e.key === 'Enter') { e.preventDefault(); crearRapida(); }
                        }}
                        rightSection={(rapida.trim() || asignadoRapido) ? (
                            <ActionIcon size="sm" variant="filled" radius="xl" loading={creandoRapida} disabled={!interpretada?.titulo || hayAmbiguedad} onClick={crearRapida} aria-label="Crear tarea">
                                <IconPlus size={14} />
                            </ActionIcon>
                        ) : null}
                    />
                    {(interpretada?.titulo || asignadoRapido || hayAmbiguedad) && (
                        <Group gap={6} px={6} pb={2} wrap="wrap">
                            <Text size="xs" c="dimmed">Se creará:</Text>
                            {interpretada?.titulo && <Badge size="sm" variant="white" color="navy" tt="none">{interpretada.titulo}</Badge>}
                            {interpretada?.prioridad && <Badge size="sm" color={COLOR_PRIORIDAD[interpretada.prioridad]}>{interpretada.prioridad}</Badge>}
                            {interpretada?.fecha && <Badge size="sm" color="blue" variant="light">Vence {corto(interpretada.fecha)}</Badge>}
                            {asignadoEfectivo.nombre && (
                                <Badge
                                    size="sm"
                                    color={asignadoEfectivo.id === 'general' ? 'indigo' : 'grape'}
                                    variant="light"
                                    rightSection={asignadoRapido ? <CloseButton size={12} onClick={() => setAsignadoRapido(null)} aria-label="Quitar responsable" /> : null}
                                >
                                    Para {asignadoEfectivo.nombre}
                                </Badge>
                            )}
                            {hayAmbiguedad && (
                                <Group gap={4}>
                                    <Text size="xs" c="orange.8" fw={600}>¿Cuál?</Text>
                                    {interpretada.coincidenciasAsignado.map((p) => (
                                        <Badge key={p.id} size="sm" color="orange" variant="outline" style={{ cursor: 'pointer' }} onClick={() => elegirCoincidencia(p)}>
                                            {p.nombre}
                                        </Badge>
                                    ))}
                                </Group>
                            )}
                            {interpretada?.titulo && !hayAmbiguedad && <Text size="xs" c="dimmed">· Enter para crear</Text>}
                        </Group>
                    )}
                </Paper>

                {sugerenciasMencion.length > 0 && (
                    <Paper withBorder shadow="md" radius="md" p={4} style={{ position: 'absolute', left: 0, right: 0, top: '100%', marginTop: 4, zIndex: 350 }}>
                        <Stack gap={2}>
                            {sugerenciasMencion.map((item, idx) => (
                                <UnstyledButton
                                    key={String(item.id)}
                                    onMouseDown={(e) => { e.preventDefault(); elegirMencion(item); }}
                                    px="xs"
                                    py={6}
                                    style={{
                                        borderRadius: 6,
                                        background: idx === indiceMencion ? 'var(--mantine-color-blue-0)' : undefined,
                                    }}
                                >
                                    <Group justify="space-between" wrap="nowrap">
                                        <Text size="sm" fw={600} c="navy.9">{item.esGeneral ? '📢 Equipo' : item.nombre}</Text>
                                        <Text size="xs" c="dimmed" truncate>{item.puestos}</Text>
                                    </Group>
                                </UnstyledButton>
                            ))}
                        </Stack>
                    </Paper>
                )}
            </Box>

            <Group justify="space-between" mb="sm" wrap="wrap" gap="xs">
                <SegmentedControl size="xs" value={vista} onChange={setVista} data={vistas} />
                <TextInput size="xs" placeholder="Buscar…" leftSection={<IconSearch size={14} />} value={busqueda} onChange={(e) => setBusqueda(e.currentTarget.value)} w={{ base: '100%', sm: 200 }} />
            </Group>

            {isLoading ? <Stack align="center" py="xl"><Loader size="sm" type="dots" /></Stack>
                : error ? <Alert color="red" variant="light">{error.message}</Alert>
                    : !yo ? null
                        : vista === 'dia' ? vistaDia()
                            : vista === 'tablero' ? vistaTablero()
                                : vista === 'delegadas' ? vistaDelegadas()
                                    : vistaEquipo()}

            <NuevaTareaModal
                opened={modalNueva}
                onClose={() => setModalNueva(false)}
                yo={yo || {}}
                asignables={asignables}
                inicial={inicialModal}
                onCreada={(nueva, desdeRapida) => {
                    insertarTareaEnCache(nueva);
                    if (desdeRapida) {
                        setRapida('');
                        setAsignadoRapido(null);
                    }
                }}
            />
            <ConfigAsignacion opened={modalConfig} onClose={() => setModalConfig(false)} />
            {yo && Boolean(abiertaId && tareaDrawer) && (
                <TareaDrawer
                    tarea={tareaDrawer}
                    yo={yo}
                    hoy={hoy}
                    asignables={asignables}
                    opened={Boolean(abiertaId && tareaDrawer)}
                    onClose={cerrarDrawer}
                    onActualizar={actualizarTareaEnCache}
                    onEliminar={eliminarTareaDeCache}
                />
            )}
        </Box>
    );
}
