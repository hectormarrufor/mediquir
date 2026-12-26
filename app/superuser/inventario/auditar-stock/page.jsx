'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
    ActionIcon, Alert, Badge, Box, Button, Card, Collapse, Divider, Group, Modal, NumberInput,
    Pagination, Paper, Progress, SegmentedControl, Select, SimpleGrid, Skeleton, Stack, Table,
    Tabs, Text, TextInput, Tooltip, Title,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
    IconAdjustments, IconAlertTriangle, IconArrowBackUp, IconArrowLeft, IconCalculator, IconCategory,
    IconCheck, IconChecks, IconChevronDown, IconChevronUp, IconClipboardCheck, IconClock, IconCopy,
    IconHistory, IconPackageOff, IconScan, IconSearch,
} from '@tabler/icons-react';
import { COLOR_AUDITORIA, ETIQUETA_AUDITORIA } from '@/app/constants/estadoInventario';
import { useVolver } from '@/app/helpers/useVolver';
import EscanerCodigo, { escanerDisponible } from '../../ventas/_components/EscanerCodigo';
import AjusteMermaModal from '../productos/_components/AjusteMermaModal';

const fmtFechaHora = (v) => (v ? new Date(v).toLocaleString('es-VE', { timeZone: 'America/Caracas', dateStyle: 'short', timeStyle: 'short' }) : '—');
const FONDO_EST = { falla: '#fff5f5', pendiente: '#fff8ef', auditado: '#ebfbee' };
const FONDO_GRUPO = { falla: '#ffe3e3', pendiente: '#ffecd1', auditado: '#d3f9d8' };
const BORDE_EST = { falla: 'var(--mantine-color-red-5)', pendiente: 'var(--mantine-color-orange-4)', auditado: 'var(--mantine-color-teal-5)' };

const ACCION_LABEL = {
    FALLA: { label: 'Falla (0)', color: 'red' },
    AUDITORIA: { label: 'Auditado', color: 'teal' },
    COMPRA_REACTIVACION: { label: 'Compra (verde)', color: 'green' },
    REVERTIR: { label: 'Reversión', color: 'orange' },
    AGOTADO_VENTA: { label: 'Agotado en venta', color: 'pink' },
    EDICION_HOJA: { label: 'Edición hoja', color: 'blue' },
    AJUSTE_MERMA: { label: 'Merma / baja', color: 'grape' },
    AJUSTE_POSITIVO: { label: 'Ajuste (+)', color: 'cyan' },
};

function CalcEmpaque({ prod, onAplicar }) {
    const undCaja = Number(prod.unidadesPorCaja) || 0;
    const undBulto = Number(prod.unidadesPorBulto) > 1 ? Number(prod.unidadesPorBulto) : 0;
    const [bultos, setBultos] = useState('');
    const [cajas, setCajas] = useState('');
    const [sueltas, setSueltas] = useState('');
    if (!undCaja && !undBulto) return null;
    const total = (Number(bultos) || 0) * undBulto + (Number(cajas) || 0) * undCaja + (Number(sueltas) || 0);
    return (
        <Group gap="xs" mt={6} wrap="wrap" align="flex-end">
            {undBulto > 0 && <NumberInput size="xs" w={92} label={`Bultos (×${undBulto})`} min={0} allowDecimal={false} hideControls value={bultos} onChange={setBultos} />}
            {undCaja > 0 && <NumberInput size="xs" w={92} label={`Cajas (×${undCaja})`} min={0} allowDecimal={false} hideControls value={cajas} onChange={setCajas} />}
            <NumberInput size="xs" w={92} label="Sueltas" min={0} allowDecimal={false} hideControls value={sueltas} onChange={setSueltas} />
            <Button size="xs" variant="light" color="teal" onClick={() => onAplicar(total)}>Usar {total}</Button>
        </Group>
    );
}

// Pantalla de campaña de inventario progresivo y hoja de fallas.
// Accesible a TODOS los empleados (sin costos ni precios).
export default function AuditarStockPage() {
    const volver = useVolver('/superuser/inventario');
    const queryClient = useQueryClient();

    const [vista, setVista] = useState('grupos'); // grupos | fallas | historial
    useEffect(() => {
        if (typeof window === 'undefined') return;
        const v = new URLSearchParams(window.location.search).get('vista');
        if (v === 'fallas' || v === 'historial' || v === 'grupos') setVista(v);
    }, []);
    const [q, setQ] = useState('');
    const [busqueda] = useDebouncedValue(q.trim(), 320);
    const [categoriaId, setCategoriaId] = useState(null);
    const [estado, setEstado] = useState('pendiente');
    const [pagina, setPagina] = useState(1);
    const [escaner, setEscaner] = useState(false);

    // Estado local de conteos y calculadoras
    const [conteos, setConteos] = useState({}); // prodId -> number|''
    const [calcAbierta, setCalcAbierta] = useState({}); // prodId -> bool
    const [ocupado, setOcupado] = useState(null); // clave de tarjeta ocupada
    const [avisosCambio, setAvisosCambio] = useState({}); // prodId -> stockActual
    const [modalFalla, setModalFalla] = useState(null); // { tipo, grupo?, producto? }
    const [notaFalla, setNotaFalla] = useState('');
    const [verAvanceCat, setVerAvanceCat] = useState(false);
    const [ajustarProd, setAjustarProd] = useState(null);
    const inputRefs = useRef({});

    const enfocarInput = (id) => {
        const el = inputRefs.current[id];
        if (el) {
            el.focus();
            if (typeof el.select === 'function') el.select();
        }
    };

    const paramsQs = useMemo(() => {
        const sp = new URLSearchParams({ vista });
        if (busqueda) sp.set('q', busqueda);
        if (categoriaId) sp.set('categoriaId', categoriaId);
        if (vista === 'grupos') {
            sp.set('estado', estado);
            sp.set('pagina', String(pagina));
        }
        return sp.toString();
    }, [vista, busqueda, categoriaId, estado, pagina]);

    const { data, isLoading, error } = useQuery({
        queryKey: ['auditoria-stock', paramsQs],
        queryFn: async () => {
            const res = await fetch(`/api/inventario/auditoria-stock?${paramsQs}`);
            const j = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(j.error || 'No se pudo cargar');
            return j;
        },
        placeholderData: (prev) => prev,
    });

    const refrescar = () => {
        queryClient.invalidateQueries({ queryKey: ['auditoria-stock'] });
        queryClient.invalidateQueries({ queryKey: ['productos'] });
    };

    const enviarAccion = async (payload, claveOcupado, mensajeOk, limpiarIds = []) => {
        setOcupado(claveOcupado);
        try {
            const res = await fetch('/api/inventario/auditoria-stock', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            });
            const j = await res.json().catch(() => ({}));
            if (res.status === 409 && j.cambio) {
                const nuevos = {};
                (j.cambios || []).forEach((c) => { nuevos[c.productoId] = c.stockActual; });
                setAvisosCambio((prev) => ({ ...prev, ...nuevos }));
                notifications.show({ color: 'orange', title: 'El stock cambió mientras contabas', message: j.error, autoClose: 12000 });
                refrescar();
                return false;
            }
            if (!res.ok) throw new Error(j.error || 'No se pudo guardar');

            if (limpiarIds.length) {
                setConteos((c) => {
                    const n = { ...c };
                    limpiarIds.forEach((id) => { delete n[id]; });
                    return n;
                });
                setAvisosCambio((a) => {
                    const n = { ...a };
                    limpiarIds.forEach((id) => { delete n[id]; });
                    return n;
                });
            }
            notifications.show({ color: 'teal', message: mensajeOk });
            refrescar();
            return true;
        } catch (e) {
            notifications.show({ color: 'red', title: 'Error', message: e.message });
            return false;
        } finally {
            setOcupado(null);
        }
    };

    const confirmarFalla = async () => {
        if (!modalFalla) return;
        const esGrupo = modalFalla.tipo === 'grupo';
        const nombre = esGrupo ? modalFalla.grupo.nombre : modalFalla.producto.nombre;
        const ok = await enviarAccion(
            {
                accion: 'REPORTAR_FALLA',
                ...(esGrupo ? { grupoId: modalFalla.grupo.id } : { productoId: modalFalla.producto.id }),
                nota: notaFalla.trim() || null,
            },
            esGrupo ? `g-${modalFalla.grupo.id}` : `p-${modalFalla.producto.id}`,
            `Falla registrada: "${nombre}" quedó en 0 (rojo).`,
            esGrupo ? (modalFalla.productos || []).map((p) => p.id) : [modalFalla.producto.id],
        );
        if (ok) {
            setModalFalla(null);
            setNotaFalla('');
        }
    };

    const auditarGrupo = async (grupo, productos) => {
        const llenados = productos.filter((p) => conteos[p.id] !== '' && conteos[p.id] != null);
        if (!llenados.length) return notifications.show({ color: 'orange', message: 'Escribe al menos una cantidad contada.' });
        const faltan = productos.length - llenados.length;
        if (faltan > 0 && !window.confirm(`Solo llenaste ${llenados.length} de ${productos.length} marcas de "${grupo.nombre}". Las demás conservarán su estado actual.\n\n¿Guardar las que llenaste?`)) return;
        const payload = {
            accion: 'AUDITAR_GRUPO',
            grupoId: grupo.id,
            conteos: llenados.map((p) => ({
                productoId: p.id,
                stockReal: Number(conteos[p.id]),
                esperado: avisosCambio[p.id] ?? p.stock,
            })),
        };
        await enviarAccion(payload, `g-${grupo.id}`, `${grupo.nombre}: ${llenados.length} marca(s) auditada(s).`, llenados.map((p) => p.id));
    };

    const restoEnCeroYConfirmar = async (grupo, productos) => {
        const vacios = productos.filter((p) => conteos[p.id] === '' || conteos[p.id] == null);
        if (!vacios.length) return auditarGrupo(grupo, productos);
        const nombresVacios = vacios.slice(0, 4).map((p) => p.marca || p.nombre).join(', ');
        const extra = vacios.length > 4 ? ` y ${vacios.length - 4} más` : '';
        if (!window.confirm(`Se pondrán en 0 (en falla / rojo) las ${vacios.length} marca(s) sin número (${nombresVacios}${extra}) y se confirmará todo el grupo "${grupo.nombre}".\n\n¿Continuar?`)) return;
        const payload = {
            accion: 'AUDITAR_GRUPO',
            grupoId: grupo.id,
            conteos: productos.map((p) => ({
                productoId: p.id,
                stockReal: (conteos[p.id] !== '' && conteos[p.id] != null) ? Number(conteos[p.id]) : 0,
                esperado: avisosCambio[p.id] ?? p.stock,
            })),
        };
        await enviarAccion(payload, `g-${grupo.id}`, `${grupo.nombre}: ${productos.length} marca(s) confirmada(s) (resto en 0).`, productos.map((p) => p.id));
    };

    const copiarListaFallas = async () => {
        if (!data) return;
        const lineas = ['*LISTA DE FALLAS (Stock 0) — MEDIQUIR*', ''];
        if (data.gruposFalla?.length) {
            lineas.push('*Grupos completos agotados:*');
            data.gruposFalla.forEach((g) => lineas.push(`- ${g.nombre} (${g.nProductos} marcas)`));
            lineas.push('');
        }
        if (data.sueltosFalla?.length) {
            lineas.push('*Productos agotados:*');
            data.sueltosFalla.forEach((p) => lineas.push(`- ${p.nombre}${p.marca ? ` (${p.marca})` : ''} [${p.codigo}]`));
            lineas.push('');
        }
        if (data.marcasFallaEnGrupoActivo?.length) {
            lineas.push('*Marcas agotadas (con otra marca disponible en su grupo):*');
            data.marcasFallaEnGrupoActivo.forEach((p) => lineas.push(`- ${p.nombre} (${p.marca || '—'}) · Grupo: ${p.grupoNombre}`));
        }
        const texto = lineas.join('\n').trim();
        try {
            await navigator.clipboard.writeText(texto);
            notifications.show({ color: 'teal', message: 'Lista de fallas copiada al portapapeles.' });
        } catch {
            notifications.show({ color: 'orange', message: 'No se pudo copiar automáticamente.' });
        }
    };

    const r = data?.resumen;
    const totalEnt = Number(r?.total) || 0;
    const aud = Number(r?.auditados) || 0;
    const fal = Number(r?.enFalla) || 0;
    const pen = Number(r?.pendientes) || 0;
    const pctRev = totalEnt > 0 ? (((aud + fal) / totalEnt) * 100).toFixed(1) : '0.0';
    const opcionesCat = (data?.categorias || []).map((c) => ({ value: String(c.id), label: c.nombre }));

    return (
        <Box maw={1160} mx="auto" px={{ base: 6, sm: 'md' }} py="md">
            <Stack gap="md">
                <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                    <Box>
                        <Group gap="xs">
                            <Button variant="subtle" color="gray.3" size="compact-sm" leftSection={<IconArrowLeft size={16} />} onClick={volver}>Volver</Button>
                            <Title order={2} c="white" fz={{ base: 20, sm: 26 }}>Fallas y Auditoría de Existencias</Title>
                        </Group>
                        <Text size="sm" c="gray.4">
                            Reporta fallas en 0 (rojo) y cuenta existencias reales (verde) sin detener las ventas.
                        </Text>
                    </Box>
                </Group>

                {/* Resumen y barra de avance global */}
                <Paper withBorder radius="md" p="sm" bg="white">
                    <Stack gap="xs">
                        <Group justify="space-between" wrap="wrap" gap="xs">
                            <Group gap="xs" wrap="wrap">
                                <Badge size="lg" color="teal" variant="filled" leftSection={<IconCheck size={14} />}>Verdes (auditados): {r?.auditados ?? '—'}</Badge>
                                <Badge size="lg" color="orange" variant="filled" leftSection={<IconClock size={14} />}>Naranjas (sin auditar): {r?.pendientes ?? '—'}</Badge>
                                <Badge size="lg" color="red" variant="filled" leftSection={<IconPackageOff size={14} />}>Rojos (en falla): {r?.enFalla ?? '—'}</Badge>
                                <Badge size="lg" color="gray" variant="light">Total renglones: {r?.total ?? '—'}</Badge>
                            </Group>
                            <Text size="sm" fw={800} c="navy.9">{pctRev}% revisado</Text>
                        </Group>
                        {totalEnt > 0 && (
                            <Progress.Root size="xl" radius="xl">
                                <Tooltip label={`Auditados: ${aud}`}><Progress.Section value={(aud / totalEnt) * 100} color="teal.6" /></Tooltip>
                                <Tooltip label={`En falla (0): ${fal}`}><Progress.Section value={(fal / totalEnt) * 100} color="red.6" /></Tooltip>
                                <Tooltip label={`Sin auditar: ${pen}`}><Progress.Section value={(pen / totalEnt) * 100} color="orange.3" /></Tooltip>
                            </Progress.Root>
                        )}
                        <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                            <Text size="xs" c="dimmed" style={{ flex: '1 1 320px' }}>
                                <b>Rojo (falla):</b> stock 0 confirmado, bloqueado para facturar y oculto en la tienda/B2B. Al entrar mercancía por Compras pasa solo a verde. ·{' '}
                                <b>Naranja:</b> sin contar aún (vender no descuenta stock). · <b>Verde:</b> stock real confiable.
                            </Text>
                            {data?.avanceCategorias?.length > 0 && (
                                <Button
                                    size="compact-xs"
                                    variant={verAvanceCat ? 'filled' : 'light'}
                                    color="navy.9"
                                    leftSection={<IconCategory size={14} />}
                                    rightSection={verAvanceCat ? <IconChevronUp size={13} /> : <IconChevronDown size={13} />}
                                    onClick={() => setVerAvanceCat((v) => !v)}
                                >
                                    Avance por categoría ({data.avanceCategorias.filter((c) => c.pendientes > 0).length} pend.)
                                </Button>
                            )}
                        </Group>
                        <Collapse in={verAvanceCat}>
                            <Divider my={6} />
                            <SimpleGrid cols={{ base: 2, sm: 3, md: 4 }} spacing={6}>
                                {(data?.avanceCategorias || []).map((cat) => {
                                    const activa = cat.id != null && String(cat.id) === String(categoriaId);
                                    const audPct = cat.total > 0 ? (cat.auditados / cat.total) * 100 : 0;
                                    const falPct = cat.total > 0 ? (cat.enFalla / cat.total) * 100 : 0;
                                    const penPct = cat.total > 0 ? (cat.pendientes / cat.total) * 100 : 0;
                                    return (
                                        <Paper
                                            key={cat.id ?? 'sin-cat'}
                                            withBorder
                                            radius="sm"
                                            p={6}
                                            onClick={() => {
                                                if (cat.id == null) return;
                                                setCategoriaId(activa ? null : String(cat.id));
                                                setPagina(1);
                                            }}
                                            style={{
                                                cursor: cat.id != null ? 'pointer' : 'default',
                                                borderColor: activa ? 'var(--mantine-color-navy-9)' : undefined,
                                                background: activa ? 'var(--mantine-color-blue-0)' : (cat.pendientes === 0 ? 'var(--mantine-color-teal-0)' : 'white'),
                                            }}
                                        >
                                            <Group justify="space-between" gap={4} wrap="nowrap">
                                                <Text size="xs" fw={700} lineClamp={1} style={{ minWidth: 0 }}>{cat.nombre}</Text>
                                                <Text fz={10.5} fw={800} c={cat.pendientes === 0 ? 'teal.8' : 'navy.9'} style={{ flexShrink: 0 }}>{cat.pctRevisado}%</Text>
                                            </Group>
                                            <Progress.Root size={6} radius="xl" my={4}>
                                                <Progress.Section value={audPct} color="teal.6" />
                                                <Progress.Section value={falPct} color="red.6" />
                                                <Progress.Section value={penPct} color="orange.3" />
                                            </Progress.Root>
                                            <Text fz={10} c="dimmed" lineClamp={1}>
                                                {cat.pendientes > 0 ? `${cat.pendientes} pend.` : 'Lista'}
                                                {cat.enFalla > 0 ? ` · ${cat.enFalla} falla` : ''}
                                                {` · ${cat.total} total`}
                                            </Text>
                                        </Paper>
                                    );
                                })}
                            </SimpleGrid>
                        </Collapse>
                    </Stack>
                </Paper>

                <Paper withBorder radius="md" p="sm" bg="white">
                    <Tabs value={vista} onChange={(v) => { setVista(v); setPagina(1); }}>
                        <Tabs.List mb="sm">
                            <Tabs.Tab value="grupos" leftSection={<IconClipboardCheck size={16} />}>Auditar y reportar fallas</Tabs.Tab>
                            <Tabs.Tab value="fallas" color="red" leftSection={<IconPackageOff size={16} />} rightSection={fal > 0 ? <Badge size="xs" color="red" variant="filled">{fal}</Badge> : null}>
                                Hoja de Fallas (en 0)
                            </Tabs.Tab>
                            <Tabs.Tab value="historial" color="indigo" leftSection={<IconHistory size={16} />}>Historial reciente</Tabs.Tab>
                        </Tabs.List>

                        {vista !== 'historial' && (
                            <Group gap="xs" wrap="wrap" mb="sm">
                                <TextInput
                                    leftSection={<IconSearch size={16} />}
                                    rightSection={escanerDisponible() ? <ActionIcon variant="light" color="blue" onClick={() => setEscaner(true)} aria-label="Escanear código de barras"><IconScan size={16} /></ActionIcon> : null}
                                    placeholder="Buscar grupo, producto, marca, código o código de barras…"
                                    value={q}
                                    onChange={(e) => { setQ(e.currentTarget.value); setPagina(1); }}
                                    style={{ flex: '1 1 240px' }}
                                />
                                <Select
                                    placeholder="Categoría"
                                    clearable searchable
                                    data={opcionesCat}
                                    value={categoriaId}
                                    onChange={(v) => { setCategoriaId(v); setPagina(1); }}
                                    w={{ base: '100%', sm: 210 }}
                                />
                                {vista === 'grupos' && (
                                    <SegmentedControl
                                        size="xs"
                                        value={estado}
                                        onChange={(v) => { setEstado(v); setPagina(1); }}
                                        data={[
                                            { value: 'pendiente', label: 'Sin auditar' },
                                            { value: 'todos', label: 'Todos' },
                                            { value: 'auditado', label: 'Verdes' },
                                            { value: 'falla', label: 'Rojos (0)' },
                                        ]}
                                    />
                                )}
                                {vista === 'fallas' && (
                                    <Button size="xs" variant="light" color="navy.9" leftSection={<IconCopy size={14} />} onClick={copiarListaFallas}>
                                        Copiar lista para compras
                                    </Button>
                                )}
                            </Group>
                        )}

                        {vista === 'grupos' && data?.buscoEnTodos && (
                            <Alert color="blue" variant="light" py={6} mb="xs" icon={<IconSearch size={15} />}>
                                <Text size="xs">
                                    Buscando en <b>todos los estados</b> (incluye productos verdes y rojos) para que puedas encontrar y reportar fallas aunque tengas un filtro activo.
                                </Text>
                            </Alert>
                        )}

                        {error && <Alert color="red" mb="sm">{error.message}</Alert>}

                        {/* TAB 1: AUDITAR Y REPORTAR FALLAS */}
                        <Tabs.Panel value="grupos">
                            {isLoading ? <Stack gap="xs">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} h={110} radius="md" />)}</Stack>
                                : !data?.entries?.length ? <Text c="dimmed" ta="center" py="xl">No hay renglones con ese filtro.</Text>
                                    : (
                                        <Stack gap="sm">
                                            {data.entries.map((entry) => {
                                                if (entry.tipo === 'grupo') {
                                                    const g = entry.grupo;
                                                    const prods = entry.productos || [];
                                                    const est = g.estadoAuditoria || 'pendiente';
                                                    const revisados = (g.nAuditados || 0) + (g.nFalla || 0);
                                                    const llenados = prods.filter((p) => conteos[p.id] !== '' && conteos[p.id] != null).length;
                                                    const sumaProy = prods.reduce((s, p) => {
                                                        const v = conteos[p.id];
                                                        return s + (v !== '' && v != null && Number.isFinite(Number(v)) ? Number(v) : p.stock);
                                                    }, 0);
                                                    return (
                                                        <Card key={entry.id} withBorder radius="md" p="sm" style={{ background: FONDO_GRUPO[est], borderColor: BORDE_EST[est] }}>
                                                            <Group justify="space-between" wrap="wrap" gap="xs" mb="xs">
                                                                <Box style={{ flex: '1 1 240px', minWidth: 0 }}>
                                                                    <Group gap={6} wrap="wrap">
                                                                        <Badge size="xs" color="navy.9" variant="light">Grupo · {prods.length} marcas</Badge>
                                                                        <Badge size="xs" color={COLOR_AUDITORIA[est]} variant={est === 'pendiente' ? 'light' : 'filled'}>
                                                                            {g.parcial ? `Parcial ${revisados}/${g.nProductos}` : ETIQUETA_AUDITORIA[est]}
                                                                        </Badge>
                                                                        {g.categoria && <Text size="xs" c="dimmed">{g.categoria}</Text>}
                                                                    </Group>
                                                                    <Text fw={900} size="md" c="navy.9" mt={2}>{g.nombre}</Text>
                                                                    <Text size="xs" c="dimmed">
                                                                        Stock total del grupo: <b>{g.stockTotal.toLocaleString('es-VE')}</b>
                                                                        {llenados > 0 && <> · Proyectado: <b>{sumaProy.toLocaleString('es-VE')}</b></>}
                                                                    </Text>
                                                                </Box>
                                                                <Group gap={6} wrap="wrap">
                                                                    {est !== 'falla' && (
                                                                        <Button size="xs" color="red" leftSection={<IconAlertTriangle size={14} />}
                                                                            loading={ocupado === `g-${g.id}`}
                                                                            onClick={() => { setNotaFalla(''); setModalFalla({ tipo: 'grupo', grupo: g, productos: prods }); }}>
                                                                            Marcar grupo en falla (0)
                                                                        </Button>
                                                                    )}
                                                                    {est !== 'pendiente' && (
                                                                        <Button size="xs" variant="default" leftSection={<IconArrowBackUp size={14} />}
                                                                            loading={ocupado === `g-${g.id}`}
                                                                            onClick={() => enviarAccion({ accion: 'REVERTIR', grupoId: g.id }, `g-${g.id}`, `"${g.nombre}" revertido.`)}>
                                                                            Deshacer
                                                                        </Button>
                                                                    )}
                                                                    {llenados > 0 && llenados < prods.length && (
                                                                        <Button size="xs" color="teal" variant="light" leftSection={<IconChecks size={14} />}
                                                                            loading={ocupado === `g-${g.id}`}
                                                                            onClick={() => restoEnCeroYConfirmar(g, prods)}>
                                                                            Resto en 0 y confirmar todo
                                                                        </Button>
                                                                    )}
                                                                    <Button size="xs" color="teal" leftSection={<IconCheck size={14} />}
                                                                        disabled={!llenados} loading={ocupado === `g-${g.id}`}
                                                                        onClick={() => auditarGrupo(g, prods)}>
                                                                        Confirmar grupo ({llenados})
                                                                    </Button>
                                                                </Group>
                                                            </Group>

                                                            <Stack gap={6}>
                                                                {prods.map((p, idxProd) => {
                                                                    const tieneEmp = (Number(p.unidadesPorCaja) || 0) > 0 || (Number(p.unidadesPorBulto) || 0) > 1;
                                                                    const siguienteProd = prods[idxProd + 1];
                                                                    return (
                                                                        <Paper key={p.id} withBorder radius="sm" p="xs" style={{ background: FONDO_EST[p.estadoAuditoria] }}>
                                                                            <Group justify="space-between" wrap="wrap" gap="xs" align="center">
                                                                                <Box style={{ flex: '1 1 210px', minWidth: 0 }}>
                                                                                    <Group gap={6} wrap="nowrap">
                                                                                        <Text size="sm" fw={700} lineClamp={1}>{p.marca || 'Sin marca'}</Text>
                                                                                        <Badge size="xs" color={COLOR_AUDITORIA[p.estadoAuditoria]} variant={p.estadoAuditoria === 'pendiente' ? 'light' : 'filled'}>
                                                                                            {ETIQUETA_AUDITORIA[p.estadoAuditoria]}
                                                                                        </Badge>
                                                                                    </Group>
                                                                                    <Text size="xs" c="dimmed" lineClamp={1}>
                                                                                        {p.codigo} · {p.nombre} · En sistema: <b>{p.stock}</b>
                                                                                    </Text>
                                                                                    {avisosCambio[p.id] !== undefined && (
                                                                                        <Badge size="xs" color="orange" variant="light" mt={2}>Cambió a {avisosCambio[p.id]}: confirma de nuevo</Badge>
                                                                                    )}
                                                                                </Box>
                                                                                <Group gap={4} wrap="nowrap">
                                                                                    <NumberInput
                                                                                        ref={(el) => { inputRefs.current[p.id] = el; }}
                                                                                        size="xs" w={110} min={0} allowNegative={false} decimalScale={2} hideControls
                                                                                        placeholder="Contado"
                                                                                        value={conteos[p.id] ?? ''}
                                                                                        onChange={(v) => setConteos((c) => ({ ...c, [p.id]: v }))}
                                                                                        onKeyDown={(e) => {
                                                                                            if (e.key !== 'Enter') return;
                                                                                            e.preventDefault();
                                                                                            if (siguienteProd) {
                                                                                                enfocarInput(siguienteProd.id);
                                                                                            } else if (conteos[p.id] !== '' && conteos[p.id] != null) {
                                                                                                auditarGrupo(g, prods);
                                                                                            }
                                                                                        }}
                                                                                    />
                                                                                    <Button size="xs" color="red" variant="light" px={8} title="Poner en 0 (falla)" onClick={() => setConteos((c) => ({ ...c, [p.id]: 0 }))}>0</Button>
                                                                                    {tieneEmp && (
                                                                                        <ActionIcon size="input-xs" variant="default" title="Calcular por bulto/caja" onClick={() => setCalcAbierta((s) => ({ ...s, [p.id]: !s[p.id] }))}>
                                                                                            <IconCalculator size={14} />
                                                                                        </ActionIcon>
                                                                                    )}
                                                                                    {data?.esEditor && p.auditado && (
                                                                                        <Button size="xs" color="grape" variant="light" px={7} leftSection={<IconAdjustments size={13} />} title="Ajustar por merma, daño o vencido" onClick={() => setAjustarProd(p)}>
                                                                                            Merma
                                                                                        </Button>
                                                                                    )}
                                                                                    <Button size="xs" color="teal" variant="light" px={8}
                                                                                        disabled={conteos[p.id] === '' || conteos[p.id] == null}
                                                                                        loading={ocupado === `p-${p.id}`}
                                                                                        onClick={() => enviarAccion(
                                                                                            { accion: 'AUDITAR_PRODUCTO', productoId: p.id, stockReal: Number(conteos[p.id]), esperado: avisosCambio[p.id] ?? p.stock },
                                                                                            `p-${p.id}`,
                                                                                            `${p.nombre}: stock fijado en ${conteos[p.id]}.`,
                                                                                            [p.id],
                                                                                        )}>
                                                                                        OK
                                                                                    </Button>
                                                                                </Group>
                                                                            </Group>
                                                                            {tieneEmp && (
                                                                                <Collapse in={Boolean(calcAbierta[p.id])}>
                                                                                    <CalcEmpaque prod={p} onAplicar={(total) => { setConteos((c) => ({ ...c, [p.id]: total })); setCalcAbierta((s) => ({ ...s, [p.id]: false })); }} />
                                                                                </Collapse>
                                                                            )}
                                                                        </Paper>
                                                                    );
                                                                })}
                                                            </Stack>
                                                        </Card>
                                                    );
                                                }

                                                // Producto suelto
                                                const p = entry.producto;
                                                const est = p.estadoAuditoria;
                                                const tieneEmp = (Number(p.unidadesPorCaja) || 0) > 0 || (Number(p.unidadesPorBulto) || 0) > 1;
                                                return (
                                                    <Card key={entry.id} withBorder radius="md" p="sm" style={{ background: FONDO_EST[est], borderColor: BORDE_EST[est] }}>
                                                        <Group justify="space-between" wrap="wrap" gap="xs" align="center">
                                                            <Box style={{ flex: '1 1 240px', minWidth: 0 }}>
                                                                <Group gap={6} wrap="wrap">
                                                                    <Badge size="xs" color={COLOR_AUDITORIA[est]} variant={est === 'pendiente' ? 'light' : 'filled'}>{ETIQUETA_AUDITORIA[est]}</Badge>
                                                                    {p.categoria && <Text size="xs" c="dimmed">{p.categoria}</Text>}
                                                                </Group>
                                                                <Text fw={800} size="sm" c="navy.9" mt={2}>{p.nombre}</Text>
                                                                <Text size="xs" c="dimmed">{[p.codigo, p.marca].filter(Boolean).join(' · ')} · En sistema: <b>{p.stock}</b></Text>
                                                                {avisosCambio[p.id] !== undefined && (
                                                                    <Badge size="xs" color="orange" variant="light" mt={2}>Cambió a {avisosCambio[p.id]}: confirma de nuevo</Badge>
                                                                )}
                                                            </Box>
                                                            <Group gap={6} wrap="wrap">
                                                                <NumberInput
                                                                    ref={(el) => { inputRefs.current[p.id] = el; }}
                                                                    size="xs" w={116} min={0} allowNegative={false} decimalScale={2} hideControls
                                                                    placeholder="Contado"
                                                                    value={conteos[p.id] ?? ''}
                                                                    onChange={(v) => setConteos((c) => ({ ...c, [p.id]: v }))}
                                                                    onKeyDown={(e) => {
                                                                        if (e.key !== 'Enter') return;
                                                                        e.preventDefault();
                                                                        if (conteos[p.id] === '' || conteos[p.id] == null) return;
                                                                        enviarAccion(
                                                                            { accion: 'AUDITAR_PRODUCTO', productoId: p.id, stockReal: Number(conteos[p.id]), esperado: avisosCambio[p.id] ?? p.stock },
                                                                            `p-${p.id}`,
                                                                            `${p.nombre}: stock fijado en ${conteos[p.id]}.`,
                                                                            [p.id],
                                                                        );
                                                                    }}
                                                                />
                                                                {tieneEmp && (
                                                                    <ActionIcon size="input-xs" variant="default" title="Calcular por bulto/caja" onClick={() => setCalcAbierta((s) => ({ ...s, [p.id]: !s[p.id] }))}>
                                                                        <IconCalculator size={14} />
                                                                    </ActionIcon>
                                                                )}
                                                                {data?.esEditor && p.auditado && (
                                                                    <Button size="xs" color="grape" variant="light" leftSection={<IconAdjustments size={13} />} title="Ajustar por merma, daño o vencido" onClick={() => setAjustarProd(p)}>
                                                                        Merma
                                                                    </Button>
                                                                )}
                                                                <Button size="xs" color="teal" leftSection={<IconCheck size={14} />}
                                                                    disabled={conteos[p.id] === '' || conteos[p.id] == null}
                                                                    loading={ocupado === `p-${p.id}`}
                                                                    onClick={() => enviarAccion(
                                                                        { accion: 'AUDITAR_PRODUCTO', productoId: p.id, stockReal: Number(conteos[p.id]), esperado: avisosCambio[p.id] ?? p.stock },
                                                                        `p-${p.id}`,
                                                                        `${p.nombre}: stock fijado en ${conteos[p.id]}.`,
                                                                        [p.id],
                                                                    )}>
                                                                    Confirmar
                                                                </Button>
                                                                {est !== 'falla' && (
                                                                    <Button size="xs" color="red" variant="light" leftSection={<IconAlertTriangle size={14} />}
                                                                        loading={ocupado === `p-${p.id}`}
                                                                        onClick={() => { setNotaFalla(''); setModalFalla({ tipo: 'producto', producto: p }); }}>
                                                                        Falla (0)
                                                                    </Button>
                                                                )}
                                                                {est !== 'pendiente' && (
                                                                    <Button size="xs" variant="default" leftSection={<IconArrowBackUp size={14} />}
                                                                        loading={ocupado === `p-${p.id}`}
                                                                        onClick={() => enviarAccion({ accion: 'REVERTIR', productoId: p.id }, `p-${p.id}`, `${p.nombre} revertido.`)}>
                                                                        Deshacer
                                                                    </Button>
                                                                )}
                                                            </Group>
                                                        </Group>
                                                        {tieneEmp && (
                                                            <Collapse in={Boolean(calcAbierta[p.id])}>
                                                                <CalcEmpaque prod={p} onAplicar={(total) => { setConteos((c) => ({ ...c, [p.id]: total })); setCalcAbierta((s) => ({ ...s, [p.id]: false })); }} />
                                                            </Collapse>
                                                        )}
                                                    </Card>
                                                );
                                            })}
                                            {data.paginas > 1 && (
                                                <Group justify="center" mt="sm">
                                                    <Pagination total={data.paginas} value={data.pagina || pagina} onChange={setPagina} />
                                                </Group>
                                            )}
                                        </Stack>
                                    )}
                        </Tabs.Panel>

                        {/* TAB 2: HOJA DE FALLAS */}
                        <Tabs.Panel value="fallas">
                            {isLoading ? <Skeleton h={180} /> : (
                                <Stack gap="md">
                                    <Box>
                                        <Title order={5} c="red.8" mb="xs">Grupos completos en falla ({data?.gruposFalla?.length || 0})</Title>
                                        {!data?.gruposFalla?.length ? <Text size="sm" c="dimmed">No hay grupos completos en falla.</Text> : (
                                            <Stack gap={6}>
                                                {data.gruposFalla.map((g) => (
                                                    <Paper key={g.id} withBorder radius="sm" p="xs" bg="red.0" style={{ borderColor: 'var(--mantine-color-red-3)' }}>
                                                        <Group justify="space-between" wrap="wrap" gap="xs">
                                                            <Box>
                                                                <Text fw={800} size="sm" c="red.9">{g.nombre}</Text>
                                                                <Text size="xs" c="dimmed">
                                                                    {g.nProductos} marca(s) en 0 · {g.fallaReportadaPor ? `Reportó: ${g.fallaReportadaPor}` : 'Reportado'}{g.fallaReportadaAt ? ` · ${fmtFechaHora(g.fallaReportadaAt)}` : ''}
                                                                </Text>
                                                            </Box>
                                                            <Button size="xs" variant="default" leftSection={<IconArrowBackUp size={14} />}
                                                                loading={ocupado === `g-${g.id}`}
                                                                onClick={() => enviarAccion({ accion: 'REVERTIR', grupoId: g.id }, `g-${g.id}`, `"${g.nombre}" revertido.`)}>
                                                                Deshacer falla
                                                            </Button>
                                                        </Group>
                                                    </Paper>
                                                ))}
                                            </Stack>
                                        )}
                                    </Box>

                                    <Divider />

                                    <Box>
                                        <Title order={5} c="red.8" mb="xs">Productos sueltos en falla ({data?.sueltosFalla?.length || 0})</Title>
                                        {!data?.sueltosFalla?.length ? <Text size="sm" c="dimmed">No hay productos sueltos en falla.</Text> : (
                                            <Stack gap={6}>
                                                {data.sueltosFalla.map((p) => (
                                                    <Paper key={p.id} withBorder radius="sm" p="xs" bg="red.0" style={{ borderColor: 'var(--mantine-color-red-3)' }}>
                                                        <Group justify="space-between" wrap="wrap" gap="xs">
                                                            <Box>
                                                                <Text fw={700} size="sm" c="red.9">{p.nombre}</Text>
                                                                <Text size="xs" c="dimmed">
                                                                    {[p.codigo, p.marca].filter(Boolean).join(' · ')}{p.fallaReportadaPor ? ` · Reportó: ${p.fallaReportadaPor}` : ''}{p.fallaReportadaAt ? ` · ${fmtFechaHora(p.fallaReportadaAt)}` : ''}
                                                                </Text>
                                                            </Box>
                                                            <Button size="xs" variant="default" leftSection={<IconArrowBackUp size={14} />}
                                                                loading={ocupado === `p-${p.id}`}
                                                                onClick={() => enviarAccion({ accion: 'REVERTIR', productoId: p.id }, `p-${p.id}`, `"${p.nombre}" revertido.`)}>
                                                                Deshacer falla
                                                            </Button>
                                                        </Group>
                                                    </Paper>
                                                ))}
                                            </Stack>
                                        )}
                                    </Box>

                                    {data?.marcasFallaEnGrupoActivo?.length > 0 && (
                                        <>
                                            <Divider />
                                            <Box>
                                                <Title order={5} c="orange.8" mb="xs">Marcas en 0 dentro de grupos que SÍ tienen otras marcas ({data.marcasFallaEnGrupoActivo.length})</Title>
                                                <Stack gap={6}>
                                                    {data.marcasFallaEnGrupoActivo.map((p) => (
                                                        <Paper key={p.id} withBorder radius="sm" p="xs" bg="gray.0">
                                                            <Group justify="space-between" wrap="wrap" gap="xs">
                                                                <Box>
                                                                    <Text fw={700} size="sm">{p.nombre} ({p.marca || '—'})</Text>
                                                                    <Text size="xs" c="dimmed">Grupo: <b>{p.grupoNombre}</b> (stock grupo: {p.stockGrupo}) · {fmtFechaHora(p.fallaReportadaAt)}</Text>
                                                                </Box>
                                                                <Button size="xs" variant="default" leftSection={<IconArrowBackUp size={14} />}
                                                                    loading={ocupado === `p-${p.id}`}
                                                                    onClick={() => enviarAccion({ accion: 'REVERTIR', productoId: p.id }, `p-${p.id}`, `"${p.nombre}" revertido.`)}>
                                                                    Deshacer
                                                                </Button>
                                                            </Group>
                                                        </Paper>
                                                    ))}
                                                </Stack>
                                            </Box>
                                        </>
                                    )}
                                </Stack>
                            )}
                        </Tabs.Panel>

                        {/* TAB 3: HISTORIAL RECIENTE */}
                        <Tabs.Panel value="historial">
                            {isLoading ? <Skeleton h={200} /> : !data?.historial?.length ? <Text c="dimmed" ta="center" py="lg">Aún no hay movimientos de auditoría registrados.</Text> : (
                                <Table.ScrollContainer minWidth={680}>
                                    <Table verticalSpacing="xs" fz="xs" highlightOnHover>
                                        <Table.Thead>
                                            <Table.Tr>
                                                <Table.Th>Fecha</Table.Th>
                                                <Table.Th>Acción</Table.Th>
                                                <Table.Th>Producto / Grupo</Table.Th>
                                                <Table.Th ta="right">Stock</Table.Th>
                                                <Table.Th>Por</Table.Th>
                                                <Table.Th>Nota</Table.Th>
                                                <Table.Th />
                                            </Table.Tr>
                                        </Table.Thead>
                                        <Table.Tbody>
                                            {data.historial.map((h) => {
                                                const acc = ACCION_LABEL[h.accion] || { label: h.accion, color: 'gray' };
                                                return (
                                                    <Table.Tr key={h.id}>
                                                        <Table.Td style={{ whiteSpace: 'nowrap' }}>{fmtFechaHora(h.createdAt)}</Table.Td>
                                                        <Table.Td><Badge size="xs" color={acc.color} variant="light">{acc.label}</Badge></Table.Td>
                                                        <Table.Td>
                                                            <Text size="xs" fw={700} lineClamp={1}>{h.productoNombre}</Text>
                                                            <Text fz={11} c="dimmed">{[h.marca, h.grupoNombre ? `Grupo: ${h.grupoNombre}` : null].filter(Boolean).join(' · ')}</Text>
                                                        </Table.Td>
                                                        <Table.Td ta="right" style={{ whiteSpace: 'nowrap' }}>{h.stockAnterior} → <b>{h.stockNuevo}</b></Table.Td>
                                                        <Table.Td>{h.usuarioNombre}</Table.Td>
                                                        <Table.Td><Text size="xs" c="dimmed" lineClamp={1} maw={200}>{h.nota || '—'}</Text></Table.Td>
                                                        <Table.Td>
                                                            {h.puedeRevertir && (
                                                                <Button size="compact-xs" variant="subtle" color="orange" leftSection={<IconArrowBackUp size={12} />}
                                                                    loading={ocupado === `h-${h.id}`}
                                                                    onClick={() => enviarAccion({ accion: 'REVERTIR', productoId: h.productoId }, `h-${h.id}`, `"${h.productoNombre}" revertido.`)}>
                                                                    Deshacer
                                                                </Button>
                                                            )}
                                                        </Table.Td>
                                                    </Table.Tr>
                                                );
                                            })}
                                        </Table.Tbody>
                                    </Table>
                                </Table.ScrollContainer>
                            )}
                        </Tabs.Panel>
                    </Tabs>
                </Paper>
            </Stack>

            {/* Modal de confirmación para reportar falla */}
            <Modal opened={Boolean(modalFalla)} onClose={() => setModalFalla(null)} centered title={<Text fw={800} c="red.8">Confirmar falla (stock 0)</Text>}>
                {modalFalla && (
                    <Stack gap="sm">
                        <Alert color="red" variant="light" icon={<IconAlertTriangle size={18} />}>
                            {modalFalla.tipo === 'grupo' ? (
                                <>Todas las <b>{modalFalla.productos?.length || 0} marca(s)</b> de <b>{modalFalla.grupo.nombre}</b> pasarán a <b>stock 0 (rojo)</b>, quedarán bloqueadas para facturar y se ocultarán de la tienda y B2B.</>
                            ) : (
                                <>El producto <b>{modalFalla.producto.nombre}</b> pasará a <b>stock 0 (rojo)</b>, quedará bloqueado para facturar y se ocultará de la tienda y B2B.</>
                            )}
                        </Alert>
                        <TextInput label="Nota (opcional)" placeholder="Ej: verificado en depósito, no queda nada" value={notaFalla} onChange={(e) => setNotaFalla(e.currentTarget.value)} />
                        <SimpleGrid cols={2} spacing="xs">
                            <Button variant="default" onClick={() => setModalFalla(null)}>Cancelar</Button>
                            <Button color="red" loading={Boolean(ocupado)} onClick={confirmarFalla}>Sí, marcar en 0 (falla)</Button>
                        </SimpleGrid>
                    </Stack>
                )}
            </Modal>

            <EscanerCodigo
                opened={escaner}
                onClose={() => setEscaner(false)}
                titulo="Escanea el producto"
                onDetectar={(valor) => { setQ(valor); setEscaner(false); setPagina(1); }}
            />

            <AjusteMermaModal
                producto={ajustarProd}
                onClose={() => setAjustarProd(null)}
                onListo={refrescar}
            />
        </Box>
    );
}
