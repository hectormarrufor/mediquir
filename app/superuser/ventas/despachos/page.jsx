'use client';

import React, { useMemo, useState } from 'react';
import {
    Alert, Badge, Box, Button, Card, Center, Checkbox, Divider, Group, Loader, Modal, Paper,
    Select, SimpleGrid, Stack, Table, Tabs, Text, Textarea, TextInput, ThemeIcon, Title, UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import {
    IconAlertTriangle, IconArrowLeft, IconBuildingStore, IconCheck, IconCircleCheck,
    IconEdit, IconFileInvoice, IconHistory, IconPackage, IconPrinter, IconSearch, IconTag, IconTruckDelivery, IconUserCheck,
} from '@tabler/icons-react';
import { AGENCIAS_ENVIO, AGENCIAS_ENVIO_CON_OTRA, claveAgencia, normalizarAgenciaEnvio } from '@/app/constants/agencias';
import { useEsTelefono } from '@/app/components/ui/modalMovil';
import { useVolver } from '@/app/helpers/useVolver';
import FirmaPad from '@/app/components/ui/FirmaPad';

const GestionNcEmpaqueModal = dynamic(() => import('../_components/GestionNcEmpaqueModal'), { ssr: false });

const SIN_AGENCIA = '__SIN_AGENCIA__';
const TODAS_RUTAS = '__TODAS__';
const fmtFechaHora = (v) => (v ? new Date(v).toLocaleString('es-VE', { timeZone: 'America/Caracas', dateStyle: 'short', timeStyle: 'short' }) : '—');

async function pedirJson(url, opciones) {
    const res = await fetch(url, opciones);
    const cuerpo = await res.json().catch(() => null);
    if (!res.ok) throw new Error(cuerpo?.error || 'No se pudo completar la solicitud');
    return cuerpo;
}

export default function DespachosPendientesPage() {
    const router = useRouter();
    const volver = useVolver('/superuser');
    const queryClient = useQueryClient();
    const telefono = useEsTelefono();

    const [tab, setTab] = useState('agencia');
    const [filtroRuta, setFiltroRuta] = useState(TODAS_RUTAS);
    const [busqueda, setBusqueda] = useState('');
    const [seleccionados, setSeleccionados] = useState([]);

    // Modal para que Jolexi / Joalex cambien la agencia de envío de un pedido
    const [editandoAgencia, setEditandoAgencia] = useState(null); // pedido
    const [nuevaAgenciaSel, setNuevaAgenciaSel] = useState('');
    const [nuevaAgenciaOtra, setNuevaAgenciaOtra] = useState('');
    const [nuevoTipoEntrega, setNuevoTipoEntrega] = useState('delivery');
    const [guardandoAgencia, setGuardandoAgencia] = useState(false);

    // Despacho rápido de retiro por cliente en tienda (pickup)
    const [despachandoPickupId, setDespachandoPickupId] = useState(null);
    const [gestionandoNc, setGestionandoNc] = useState(null);

    // Modal ágil de entrega en lote a la agencia (facturas + chofer + firma en una sola vista)
    const [wizardAbierto, setWizardAbierto] = useState(false);
    const [facturasMarcadas, setFacturasMarcadas] = useState({});
    const [choferId, setChoferId] = useState(null);
    const [chofer, setChofer] = useState({ choferNombre: '', choferCedula: '', choferEmpresa: '', observacion: '' });
    const [editandoChofer, setEditandoChofer] = useState(false);
    const [verObservacion, setVerObservacion] = useState(false);
    const [firma, setFirma] = useState(null);
    const [erroresWizard, setErroresWizard] = useState({});
    const [enviandoDespacho, setEnviandoDespacho] = useState(false);
    const [actaCreada, setActaCreada] = useState(null);

    const { data, isLoading, error } = useQuery({
        queryKey: ['ventas', 'despachos-pendientes'],
        queryFn: () => pedirJson('/api/ventas/despachos'),
        refetchInterval: 120_000,
        refetchOnWindowFocus: false,
    });

    const { data: dataChoferes } = useQuery({
        queryKey: ['choferes-frecuentes'],
        queryFn: async () => {
            const r = await fetch('/api/ventas/choferes');
            const c = await r.json().catch(() => null);
            return r.ok ? c : { choferes: [] };
        },
    });
    const listaChoferes = dataChoferes?.choferes || [];

    const puedeCambiarAgencia = Boolean(data?.puedeCambiarAgencia);
    const pendientesDelivery = data?.pendientesDelivery || [];
    const pendientesPickup = data?.pendientesPickup || [];
    const retenidosPorNc = data?.retenidosPorNc || [];
    const actas = data?.actas || [];

    // Rutas activas con pedidos empacados pendientes (para filtrar u observar de un vistazo)
    const gruposAgencias = useMemo(() => {
        const mapa = new Map();
        for (const p of pendientesDelivery) {
            const nombreNorm = normalizarAgenciaEnvio(p.agencia);
            const clave = nombreNorm ? claveAgencia(nombreNorm) : SIN_AGENCIA;
            if (!mapa.has(clave)) {
                mapa.set(clave, {
                    clave,
                    etiqueta: clave === SIN_AGENCIA ? 'Sin agencia' : nombreNorm,
                    esSinAgencia: clave === SIN_AGENCIA,
                    pedidos: [],
                    bultos: 0,
                });
            }
            const g = mapa.get(clave);
            g.pedidos.push(p);
            g.bultos += Number(p.bultosEmpaque) >= 1 ? Number(p.bultosEmpaque) : 1;
        }
        return [...mapa.values()].sort((a, b) => {
            if (b.pedidos.length !== a.pedidos.length) return b.pedidos.length - a.pedidos.length;
            if (a.esSinAgencia !== b.esSinAgencia) return a.esSinAgencia ? 1 : -1;
            return a.etiqueta.localeCompare(b.etiqueta, 'es');
        });
    }, [pendientesDelivery]);

    const rutaFiltroActiva = useMemo(() => (
        filtroRuta === TODAS_RUTAS || gruposAgencias.some((g) => g.clave === filtroRuta)
            ? filtroRuta
            : TODAS_RUTAS
    ), [filtroRuta, gruposAgencias]);

    const pedidosVisibles = useMemo(() => {
        const q = busqueda.trim().toLowerCase();
        return pendientesDelivery.filter((p) => {
            if (rutaFiltroActiva !== TODAS_RUTAS) {
                const nombreNorm = normalizarAgenciaEnvio(p.agencia);
                const clave = nombreNorm ? claveAgencia(nombreNorm) : SIN_AGENCIA;
                if (clave !== rutaFiltroActiva) return false;
            }
            if (q) {
                const texto = `${p.numero || ''} ${p.cliente || ''} ${p.agencia || ''} ${normalizarAgenciaEnvio(p.agencia) || ''}`.toLowerCase();
                if (!texto.includes(q)) return false;
            }
            return true;
        });
    }, [pendientesDelivery, rutaFiltroActiva, busqueda]);

    const pedidosSeleccionados = useMemo(() => {
        const setIds = new Set(seleccionados);
        return pendientesDelivery.filter((p) => setIds.has(p.id) && !p.ncAfectacion?.bloqueaDespacho);
    }, [pendientesDelivery, seleccionados]);

    const bultosSeleccionados = useMemo(() => (
        pedidosSeleccionados.reduce((acc, p) => acc + (Number(p.bultosEmpaque) >= 1 ? Number(p.bultosEmpaque) : 1), 0)
    ), [pedidosSeleccionados]);

    const agenciasSeleccionadas = useMemo(() => (
        [...new Set(pedidosSeleccionados.map((p) => normalizarAgenciaEnvio(p.agencia)).filter(Boolean))]
    ), [pedidosSeleccionados]);

    const togglePedido = (id) => {
        setSeleccionados((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    };

    const seleccionarVisibles = () => {
        const idsVisibles = pedidosVisibles.filter((p) => !p.ncAfectacion?.bloqueaDespacho).map((p) => p.id);
        if (!idsVisibles.length) return;
        setSeleccionados((prev) => [...new Set([...prev, ...idsVisibles])]);
    };

    const abrirCambioAgencia = (pedido) => {
        setEditandoAgencia(pedido);
        const actual = normalizarAgenciaEnvio(pedido.agencia);
        setNuevoTipoEntrega(pedido.tipoEntrega === 'pickup' ? 'delivery' : (pedido.tipoEntrega || 'delivery'));
        if (!actual) {
            setNuevaAgenciaSel('');
            setNuevaAgenciaOtra('');
        } else if (AGENCIAS_ENVIO.includes(actual)) {
            setNuevaAgenciaSel(actual);
            setNuevaAgenciaOtra('');
        } else {
            setNuevaAgenciaSel('Otra agencia / chofer');
            setNuevaAgenciaOtra(actual);
        }
    };

    const guardarCambioAgencia = async () => {
        if (!editandoAgencia) return;
        const agFinal = nuevoTipoEntrega === 'pickup'
            ? ''
            : (nuevaAgenciaSel === 'Otra agencia / chofer' ? nuevaAgenciaOtra.trim() : nuevaAgenciaSel);
        if (nuevoTipoEntrega !== 'pickup' && !agFinal) {
            return notifications.show({ color: 'red', title: 'Falta la agencia', message: 'Selecciona la nueva agencia de envíos.' });
        }
        setGuardandoAgencia(true);
        try {
            await pedirJson('/api/ventas/despachos', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ventaId: editandoAgencia.id, agencia: agFinal, tipoEntrega: nuevoTipoEntrega }),
            });
            notifications.show({
                color: 'teal',
                title: 'Agencia actualizada',
                message: nuevoTipoEntrega === 'pickup'
                    ? `${editandoAgencia.numero} pasó a retiro por cliente en tienda.`
                    : `${editandoAgencia.numero} ahora saldrá con ${agFinal}.`,
            });
            setEditandoAgencia(null);
            await queryClient.invalidateQueries({ queryKey: ['ventas', 'despachos-pendientes'] });
            queryClient.invalidateQueries({ queryKey: ['dashboard'] });
            queryClient.invalidateQueries({ queryKey: ['vendedor'] });
        } catch (e) {
            notifications.show({ color: 'red', title: 'No se pudo cambiar la agencia', message: e.message });
        } finally {
            setGuardandoAgencia(false);
        }
    };

    const despacharPickup = async (pedido) => {
        setDespachandoPickupId(pedido.id);
        try {
            await pedirJson(`/api/ventas/${pedido.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ accion: 'DESPACHAR', quienRetira: 'Retirado por el cliente en tienda', costoFlete: 0 }),
            });
            notifications.show({ color: 'teal', title: 'Despachado', message: `El pedido ${pedido.numero} quedó marcado como retirado por el cliente.` });
            await queryClient.invalidateQueries({ queryKey: ['ventas', 'despachos-pendientes'] });
            queryClient.invalidateQueries({ queryKey: ['dashboard'] });
            queryClient.invalidateQueries({ queryKey: ['vendedor'] });
        } catch (e) {
            notifications.show({ color: 'red', title: 'No se pudo despachar', message: e.message });
        } finally {
            setDespachandoPickupId(null);
        }
    };

    const abrirWizard = () => {
        if (!pedidosSeleccionados.length) {
            return notifications.show({ color: 'orange', title: 'Selecciona pedidos', message: 'Marca al menos un pedido para entregar.' });
        }
        const agenciaNombre = agenciasSeleccionadas.join(' + ');
        setFacturasMarcadas({});
        setChoferId(null);
        setChofer({ choferNombre: '', choferCedula: '', choferEmpresa: agenciaNombre, observacion: '' });
        setEditandoChofer(false);
        setVerObservacion(false);
        setFirma(null);
        setErroresWizard({});
        setActaCreada(null);
        setWizardAbierto(true);
    };

    const cantidadFacturasMarcadas = pedidosSeleccionados.filter((p) => Boolean(facturasMarcadas[p.id])).length;
    const todasFacturasIndivOk = pedidosSeleccionados.length > 0 && cantidadFacturasMarcadas === pedidosSeleccionados.length;

    const toggleFactura = (pedidoId) => {
        setFacturasMarcadas((prev) => ({ ...prev, [pedidoId]: !prev[pedidoId] }));
        setErroresWizard((e) => (e.facturas ? { ...e, facturas: null } : e));
    };

    const marcarTodasFacturas = () => {
        const next = {};
        pedidosSeleccionados.forEach((p) => { next[p.id] = true; });
        setFacturasMarcadas(next);
        setErroresWizard((e) => (e.facturas ? { ...e, facturas: null } : e));
    };

    // Choferes ordenados priorizando los de las rutas seleccionadas (sin ocultar el resto por si cambia el chofer asignado)
    const choferesOrdenados = useMemo(() => {
        const objetivos = agenciasSeleccionadas.map(claveAgencia).filter(Boolean);
        return [...listaChoferes].sort((a, b) => {
            const empA = claveAgencia(normalizarAgenciaEnvio(a.empresa));
            const empB = claveAgencia(normalizarAgenciaEnvio(b.empresa));
            const aMatch = objetivos.some((k) => empA && (empA.includes(k) || k.includes(empA))) ? 1 : 0;
            const bMatch = objetivos.some((k) => empB && (empB.includes(k) || k.includes(empB))) ? 1 : 0;
            if (bMatch !== aMatch) return bMatch - aMatch;
            return (b.entregas || 0) - (a.entregas || 0);
        });
    }, [listaChoferes, agenciasSeleccionadas]);

    const setCampoChofer = (campo) => (e) => {
        const valor = e.currentTarget.value;
        setChofer((p) => ({ ...p, [campo]: valor }));
    };

    const seleccionarChofer = (idStr) => {
        setChoferId(idStr);
        if (!idStr) {
            setEditandoChofer(true);
            return;
        }
        const ch = listaChoferes.find((c) => String(c.id) === String(idStr));
        if (ch) {
            setChofer((p) => ({
                ...p,
                choferNombre: ch.nombre || '',
                choferCedula: ch.cedula || '',
                choferEmpresa: agenciasSeleccionadas.length > 1 && p.choferEmpresa
                    ? p.choferEmpresa
                    : (ch.empresa || p.choferEmpresa || agenciasSeleccionadas.join(' + ') || ''),
            }));
            setEditandoChofer(false);
            setErroresWizard((e) => ({ ...e, choferNombre: null, choferCedula: null, choferEmpresa: null }));
        }
    };

    const confirmarEntregaAgencia = async () => {
        const err = {};
        if (!todasFacturasIndivOk) {
            const faltantes = pedidosSeleccionados.length - cantidadFacturasMarcadas;
            err.facturas = `Falta confirmar ${faltantes} factura(s)/nota(s) en mano antes de entregar.`;
        }
        if (chofer.choferNombre.trim().length < 3) err.choferNombre = 'Escribe el nombre completo del chofer';
        if (chofer.choferCedula.trim().length < 5) err.choferCedula = 'Escribe la cédula del chofer';
        if (chofer.choferEmpresa.trim().length < 2) err.choferEmpresa = 'Indica la agencia de envíos';
        if (!firma) err.firma = 'Falta la firma del chofer';

        if (err.choferNombre || err.choferCedula || err.choferEmpresa) {
            setEditandoChofer(true);
        }
        setErroresWizard(err);
        if (Object.keys(err).length) return;

        setEnviandoDespacho(true);
        try {
            const agenciaEntrega = chofer.choferEmpresa.trim() || agenciasSeleccionadas.join(' + ');
            const resp = await pedirJson('/api/ventas/despachos', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    agencia: agenciaEntrega,
                    ventaIds: pedidosSeleccionados.map((p) => p.id),
                    facturasConfirmadas: true,
                    choferNombre: chofer.choferNombre,
                    choferCedula: chofer.choferCedula,
                    choferEmpresa: chofer.choferEmpresa,
                    observacion: chofer.observacion,
                    firma,
                }),
            });
            setActaCreada(resp.acta);
            setSeleccionados([]);
            notifications.show({
                color: 'teal',
                title: `Despacho completado (${resp.acta.numero})`,
                message: `Se entregaron ${pedidosSeleccionados.length} pedido(s) a ${chofer.choferNombre}. Ya puedes imprimir o descargar el Acta PDF.`,
            });
            await queryClient.invalidateQueries({ queryKey: ['ventas', 'despachos-pendientes'] });
            queryClient.invalidateQueries({ queryKey: ['choferes-frecuentes'] });
            queryClient.invalidateQueries({ queryKey: ['dashboard'] });
            queryClient.invalidateQueries({ queryKey: ['vendedor'] });
            queryClient.invalidateQueries({ queryKey: ['ventas'] });
        } catch (e) {
            notifications.show({ color: 'red', title: 'No se pudo completar la entrega', message: e.message });
        } finally {
            setEnviandoDespacho(false);
        }
    };

    return (
        <Box maw={1200} mx="auto" px={{ base: 'xs', sm: 'md' }} py={{ base: 'xs', sm: 'md' }}>
            <Stack gap="md">
                <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                    <Group gap="xs">
                        <Button variant="subtle" color="gray.3" size={telefono ? 'compact-sm' : 'sm'} leftSection={<IconArrowLeft size={16} />} onClick={volver}>Panel</Button>
                        <Box>
                            <Title order={telefono ? 3 : 2} c="white">Envíos pendientes de despacho</Title>
                            <Text size="xs" c="gray.4">Selecciona la agencia que está en el sitio para entregarle todos sus paquetes y generar el Acta firmada en PDF.</Text>
                        </Box>
                    </Group>
                    <Group gap={6}>
                        <Badge size="lg" variant="filled" color={pendientesDelivery.length ? 'grape' : 'teal'}>
                            {pendientesDelivery.length} por agencia
                        </Badge>
                        {pendientesPickup.length > 0 && (
                            <Badge size="lg" variant="filled" color="blue">
                                {pendientesPickup.length} retiro cliente
                            </Badge>
                        )}
                    </Group>
                </Group>

                {error && <Alert color="red" icon={<IconAlertTriangle size={18} />}>{error.message}</Alert>}

                {retenidosPorNc.length > 0 && (
                    <Alert
                        color="red"
                        variant="light"
                        radius="lg"
                        icon={<IconAlertTriangle size={20} />}
                        title={`${retenidosPorNc.length} pedido(s) empacado(s) retenido(s) por Nota de Crédito — NO despachar sin revisar`}
                        styles={{ root: { background: '#fff5f5', border: '2px solid var(--mantine-color-red-6)' } }}
                    >
                        <Stack gap="xs" mt={4}>
                            {retenidosPorNc.map((r) => {
                                const nc = r.ncAfectacion;
                                const resumenSacar = nc?.esAnulacionTotal
                                    ? 'NC Total — desarmar caja y retirar de despacho'
                                    : `Sacar: ${(nc?.cambios || []).filter((c) => c.sacar > 0).map((c) => `${c.nombre} (${c.sacar})`).join(', ')}`;
                                return (
                                    <Paper key={r.id} withBorder radius="md" p="xs" bg="white">
                                        <Group justify="space-between" align="center" gap="xs" wrap="wrap">
                                            <Box style={{ minWidth: 0, flex: '1 1 240px' }}>
                                                <Group gap={6} wrap="wrap">
                                                    <Text fw={800} size="sm" c="red.8">{r.numero}</Text>
                                                    <Badge size="xs" color="red" variant="filled">{nc?.esAnulacionTotal ? 'Anulación total' : 'NC parcial'}</Badge>
                                                    <Badge size="xs" color="grape" variant="light">{r.tipoEntrega === 'pickup' ? 'Retiro en tienda' : (r.agencia || 'Sin agencia')}</Badge>
                                                </Group>
                                                <Text size="xs" fw={600} mt={2}>{r.cliente}</Text>
                                                <Text size="xs" c="dimmed" lineClamp={2}>{resumenSacar}</Text>
                                            </Box>
                                            <Button size="xs" color="red" onClick={() => setGestionandoNc(r)}>
                                                Gestionar ajuste
                                            </Button>
                                        </Group>
                                    </Paper>
                                );
                            })}
                        </Stack>
                    </Alert>
                )}

                <Tabs value={tab} onChange={(v) => v && setTab(v)} variant="pills" radius="md">
                    <Paper withBorder p={6} radius="md" bg="white" mb="sm">
                        <Tabs.List grow={telefono}>
                            <Tabs.Tab value="agencia" leftSection={<IconTruckDelivery size={16} />} rightSection={<Badge size="xs" circle color="grape">{pendientesDelivery.length}</Badge>}>
                                Despachar a Agencia
                            </Tabs.Tab>
                            <Tabs.Tab value="pickup" leftSection={<IconBuildingStore size={16} />} rightSection={pendientesPickup.length ? <Badge size="xs" circle color="teal">{pendientesPickup.length}</Badge> : null}>
                                Retiro en tienda
                            </Tabs.Tab>
                            <Tabs.Tab value="actas" leftSection={<IconHistory size={16} />} rightSection={actas.length ? <Badge size="xs" variant="light" color="gray">{actas.length}</Badge> : null}>
                                Actas PDF
                            </Tabs.Tab>
                        </Tabs.List>
                    </Paper>

                    {/* TAB 1: DESPACHAR A AGENCIA (LISTA UNIFICADA DIRECTA) */}
                    <Tabs.Panel value="agencia">
                        {isLoading ? (
                            <Center py="xl"><Loader color="white" /></Center>
                        ) : (
                            <Paper withBorder radius="lg" p={{ base: 'sm', sm: 'md' }} bg="white">
                                <Group justify="space-between" align="center" gap="xs" wrap="wrap" mb="sm">
                                    <Group gap="xs">
                                        <ThemeIcon size={36} radius="md" variant="light" color="grape"><IconTruckDelivery size={20} /></ThemeIcon>
                                        <Box>
                                            <Text fw={900} size={telefono ? 'sm' : 'md'} c="navy.9">
                                                Pedidos empacados listos para entregar
                                            </Text>
                                            <Text size="xs" c="dimmed">
                                                Marca los pedidos que se lleva el chofer (sin importar su agencia de factura) y saca una sola Acta firmada.
                                            </Text>
                                        </Box>
                                    </Group>

                                    {pendientesDelivery.length > 0 && (
                                        <Group gap="xs" wrap="wrap">
                                            {pedidosSeleccionados.length > 0 && (
                                                <Button size="xs" variant="subtle" color="gray" onClick={() => setSeleccionados([])}>
                                                    Limpiar ({pedidosSeleccionados.length})
                                                </Button>
                                            )}
                                            <Button
                                                size="xs"
                                                variant="light"
                                                color="grape"
                                                disabled={pedidosVisibles.filter((p) => !p.ncAfectacion?.bloqueaDespacho).length === 0}
                                                onClick={seleccionarVisibles}
                                            >
                                                Seleccionar visibles ({pedidosVisibles.filter((p) => !p.ncAfectacion?.bloqueaDespacho).length})
                                            </Button>
                                            <Button
                                                size="sm"
                                                color="grape"
                                                leftSection={<IconTruckDelivery size={18} />}
                                                disabled={pedidosSeleccionados.length === 0}
                                                onClick={abrirWizard}
                                            >
                                                Entregar {pedidosSeleccionados.length} pedido(s){pedidosSeleccionados.length > 0 ? ` · ${bultosSeleccionados} bulto(s)` : ''}
                                            </Button>
                                        </Group>
                                    )}
                                </Group>

                                {pendientesDelivery.length > 0 && (
                                    <Stack gap="xs" mb="sm">
                                        <TextInput
                                            size="xs"
                                            leftSection={<IconSearch size={14} />}
                                            placeholder="Buscar por factura, nota, cliente o ruta..."
                                            value={busqueda}
                                            onChange={(e) => setBusqueda(e.currentTarget.value)}
                                        />
                                        <Group gap={6} wrap="wrap">
                                            <Button
                                                size="compact-xs"
                                                radius="xl"
                                                variant={rutaFiltroActiva === TODAS_RUTAS ? 'filled' : 'light'}
                                                color="grape"
                                                onClick={() => setFiltroRuta(TODAS_RUTAS)}
                                            >
                                                Todas ({pendientesDelivery.length})
                                            </Button>
                                            {gruposAgencias.map((g) => {
                                                const activo = rutaFiltroActiva === g.clave;
                                                return (
                                                    <Button
                                                        key={g.clave}
                                                        size="compact-xs"
                                                        radius="xl"
                                                        variant={activo ? 'filled' : 'light'}
                                                        color={g.esSinAgencia ? 'orange' : 'teal'}
                                                        onClick={() => setFiltroRuta(activo ? TODAS_RUTAS : g.clave)}
                                                    >
                                                        {g.etiqueta} ({g.pedidos.length} · {g.bultos} b.)
                                                    </Button>
                                                );
                                            })}
                                        </Group>
                                    </Stack>
                                )}

                                {pendientesDelivery.length === 0 ? (
                                    <Center py="xl">
                                        <Stack align="center" gap="xs">
                                            <IconCircleCheck size={36} color="var(--mantine-color-teal-6)" />
                                            <Text c="dimmed" size="sm">No hay pedidos pendientes de despacho por agencia o chofer.</Text>
                                        </Stack>
                                    </Center>
                                ) : pedidosVisibles.length === 0 ? (
                                    <Center py="lg">
                                        <Stack align="center" gap="xs">
                                            <Text c="dimmed" size="sm">Ningún pedido coincide con ese filtro.</Text>
                                            <Button size="xs" variant="light" onClick={() => { setFiltroRuta(TODAS_RUTAS); setBusqueda(''); }}>
                                                Mostrar todos
                                            </Button>
                                        </Stack>
                                    </Center>
                                ) : (
                                    <Stack gap="xs">
                                        {pedidosVisibles.map((p) => {
                                            const nc = p.ncAfectacion;
                                            const bloqueadoNc = Boolean(nc?.bloqueaDespacho);
                                            const marcado = !bloqueadoNc && seleccionados.includes(p.id);
                                            const agenciaNorm = normalizarAgenciaEnvio(p.agencia);
                                            return (
                                                <Paper
                                                    key={p.id}
                                                    withBorder
                                                    radius="md"
                                                    p="sm"
                                                    onClick={() => { if (!bloqueadoNc) togglePedido(p.id); }}
                                                    style={{
                                                        cursor: bloqueadoNc ? 'default' : 'pointer',
                                                        borderColor: bloqueadoNc ? 'var(--mantine-color-red-6)' : (marcado ? 'var(--mantine-color-grape-5)' : undefined),
                                                        background: bloqueadoNc ? 'var(--mantine-color-red-0)' : (marcado ? 'var(--mantine-color-grape-0)' : 'white'),
                                                    }}
                                                >
                                                    <Group justify="space-between" align="center" gap="sm" wrap="wrap">
                                                        <Group gap="sm" align="flex-start" wrap="nowrap" style={{ flex: '1 1 240px', minWidth: 0 }}>
                                                            <Checkbox
                                                                mt={2}
                                                                color="grape"
                                                                size="md"
                                                                disabled={bloqueadoNc}
                                                                checked={marcado}
                                                                onChange={() => {}}
                                                                tabIndex={-1}
                                                                style={{ pointerEvents: 'none' }}
                                                                aria-label={`Seleccionar ${p.numero}`}
                                                            />
                                                            <Box style={{ minWidth: 0 }}>
                                                                <Group gap={6} wrap="wrap">
                                                                    <Text fw={800} size="sm" c="navy.9">{p.numero}</Text>
                                                                    <Badge size="xs" variant="light" color={p.tipoDocumento === 'FACTURA' ? 'red' : 'blue'}>
                                                                        {p.tipoDocumento === 'FACTURA' ? 'Factura' : 'Nota de entrega'}
                                                                    </Badge>
                                                                    <Badge size="xs" variant="filled" color={agenciaNorm ? 'teal' : 'orange'}>
                                                                        {agenciaNorm || 'Sin agencia'}
                                                                    </Badge>
                                                                    {p.bultosEmpaque ? (
                                                                        <Badge size="xs" variant="outline" color="dark">
                                                                            {p.bultosEmpaque} bulto(s)
                                                                        </Badge>
                                                                    ) : null}
                                                                    <Badge size="xs" variant="outline" color="grape">
                                                                        {p.renglones} prod. · {p.articulos} uds.
                                                                    </Badge>
                                                                    {bloqueadoNc && <Badge size="xs" variant="filled" color="red">⛔ Retenido por NC</Badge>}
                                                                    {!bloqueadoNc && nc?.estadoEfectivo === 'AJUSTADO' && <Badge size="xs" variant="light" color="teal">✓ Caja ajustada por NC</Badge>}
                                                                    {!bloqueadoNc && nc?.estadoEfectivo === 'DESPACHAR_IGUAL' && <Badge size="xs" variant="light" color="orange">NC resuelta</Badge>}
                                                                    {!bloqueadoNc && nc?.tieneNcSoloInformativa && <Badge size="xs" variant="light" color="gray">Con NC · sin cambios</Badge>}
                                                                </Group>
                                                                <Text size="sm" fw={600} c="dark.7" mt={2}>{p.cliente}</Text>
                                                                <Text size="xs" c="dimmed">
                                                                    Empacado: {fmtFechaHora(p.empacadoAt)}{p.empacador ? ` · por ${p.empacador}` : ''}
                                                                </Text>
                                                                {bloqueadoNc && (
                                                                    <Text size="xs" c="red.8" fw={600} mt={2}>
                                                                        {nc?.esAnulacionTotal
                                                                            ? 'NC total: desarma la caja antes de entregar.'
                                                                            : `Sacar: ${(nc?.cambios || []).filter((c) => c.sacar > 0).map((c) => `${c.nombre} (${c.sacar})`).join(', ')}`}
                                                                    </Text>
                                                                )}
                                                            </Box>
                                                        </Group>
                                                        <Group gap={6} wrap="wrap" onClick={(e) => e.stopPropagation()}>
                                                            {bloqueadoNc && (
                                                                <Button size="xs" color="red" onClick={() => setGestionandoNc(p)}>
                                                                    Gestionar ajuste
                                                                </Button>
                                                            )}
                                                            <Button size="xs" variant="default" onClick={() => router.push(`/superuser/ventas/${p.id}`)}>
                                                                Ver pedido
                                                            </Button>
                                                            <Button
                                                                size="xs"
                                                                variant="light"
                                                                color="teal"
                                                                leftSection={<IconTag size={14} />}
                                                                onClick={() => window.open(`/superuser/ventas/${p.id}/etiqueta`, '_blank')}
                                                            >
                                                                Etiqueta{p.bultosEmpaque ? ` (${p.bultosEmpaque})` : ''}
                                                            </Button>
                                                            {(puedeCambiarAgencia || !p.agencia) && (
                                                                <Button size="xs" variant="light" color="orange" leftSection={<IconEdit size={14} />} onClick={() => abrirCambioAgencia(p)}>
                                                                    {!p.agencia ? 'Asignar agencia' : 'Cambiar agencia'}
                                                                </Button>
                                                            )}
                                                        </Group>
                                                    </Group>
                                                </Paper>
                                            );
                                        })}
                                    </Stack>
                                )}

                                {pendientesDelivery.length > 0 && (
                                    <Group justify="flex-end" mt="md">
                                        <Button
                                            fullWidth={telefono}
                                            size="md"
                                            color="grape"
                                            leftSection={<IconTruckDelivery size={18} />}
                                            disabled={pedidosSeleccionados.length === 0}
                                            onClick={abrirWizard}
                                        >
                                            Entregar {pedidosSeleccionados.length} pedido(s){agenciasSeleccionadas.length ? ` (${agenciasSeleccionadas.join(' + ')})` : ''}
                                        </Button>
                                    </Group>
                                )}
                            </Paper>
                        )}
                    </Tabs.Panel>

                    {/* TAB 2: RETIRO EN TIENDA POR EL CLIENTE */}
                    <Tabs.Panel value="pickup">
                        <Paper withBorder radius="lg" p={{ base: 'sm', sm: 'md' }} bg="white">
                            <Title order={5} c="navy.9" mb="sm">Pedidos empacados para retiro por el cliente en tienda</Title>
                            {pendientesPickup.length === 0 ? (
                                <Center py="lg">
                                    <Group gap="xs"><IconCircleCheck color="var(--mantine-color-teal-6)" /><Text size="sm" c="dimmed">No hay pedidos esperando retiro por el cliente.</Text></Group>
                                </Center>
                            ) : (
                                <Stack gap="xs">
                                    {pendientesPickup.map((p) => {
                                        const nc = p.ncAfectacion;
                                        const bloqueadoNc = Boolean(nc?.bloqueaDespacho);
                                        return (
                                            <Paper key={p.id} withBorder radius="md" p="sm" bg={bloqueadoNc ? 'red.0' : 'gray.0'} style={bloqueadoNc ? { borderColor: 'var(--mantine-color-red-6)' } : undefined}>
                                                <Group justify="space-between" align="center" gap="sm" wrap="wrap">
                                                    <Box style={{ minWidth: 0, flex: '1 1 220px' }}>
                                                        <Group gap={6} wrap="wrap">
                                                            <Text fw={800} size="sm" c="navy.9">{p.numero}</Text>
                                                            <Badge size="xs" variant="light" color="teal">Retiro en tienda</Badge>
                                                            <Badge size="xs" variant="outline" color="gray">{p.renglones} prod. · {p.articulos} uds.</Badge>
                                                            {bloqueadoNc && <Badge size="xs" variant="filled" color="red">⛔ Retenido por NC</Badge>}
                                                            {!bloqueadoNc && nc?.estadoEfectivo === 'AJUSTADO' && <Badge size="xs" variant="light" color="teal">✓ Caja ajustada por NC</Badge>}
                                                            {!bloqueadoNc && nc?.estadoEfectivo === 'DESPACHAR_IGUAL' && <Badge size="xs" variant="light" color="orange">NC resuelta</Badge>}
                                                            {!bloqueadoNc && nc?.tieneNcSoloInformativa && <Badge size="xs" variant="light" color="gray">Con NC · sin cambios</Badge>}
                                                        </Group>
                                                        <Text size="sm" fw={600} mt={2}>{p.cliente}</Text>
                                                        <Text size="xs" c="dimmed">Empacado: {fmtFechaHora(p.empacadoAt)}</Text>
                                                        {bloqueadoNc && (
                                                            <Text size="xs" c="red.8" fw={600} mt={2}>
                                                                {nc?.esAnulacionTotal
                                                                    ? 'NC total: desarma la caja antes de entregar.'
                                                                    : `Sacar: ${(nc?.cambios || []).filter((c) => c.sacar > 0).map((c) => `${c.nombre} (${c.sacar})`).join(', ')}`}
                                                            </Text>
                                                        )}
                                                    </Box>
                                                    <Group gap={6} wrap="wrap">
                                                        {bloqueadoNc && (
                                                            <Button size="sm" color="red" onClick={() => setGestionandoNc(p)}>
                                                                Gestionar ajuste
                                                            </Button>
                                                        )}
                                                        {puedeCambiarAgencia && (
                                                            <Button size="xs" variant="light" color="orange" leftSection={<IconEdit size={14} />} onClick={() => abrirCambioAgencia(p)}>
                                                                Pasar a agencia
                                                            </Button>
                                                        )}
                                                        <Button
                                                            size="sm"
                                                            color="teal.7"
                                                            disabled={bloqueadoNc}
                                                            loading={despachandoPickupId === p.id}
                                                            leftSection={<IconCheck size={16} />}
                                                            onClick={() => despacharPickup(p)}
                                                        >
                                                            Marcar como despachado
                                                        </Button>
                                                    </Group>
                                                </Group>
                                            </Paper>
                                        );
                                    })}
                                </Stack>
                            )}
                        </Paper>
                    </Tabs.Panel>

                    {/* TAB 3: HISTORIAL DE ACTAS PDF */}
                    <Tabs.Panel value="actas">
                        <Paper withBorder radius="lg" p={{ base: 'sm', sm: 'md' }} bg="white">
                            <Title order={5} c="navy.9" mb="sm">Historial de Actas de Despacho firmadas (PDF)</Title>
                            {actas.length === 0 ? (
                                <Center py="lg"><Text size="sm" c="dimmed">Aún no se ha generado ninguna acta de despacho a agencia.</Text></Center>
                            ) : telefono ? (
                                <Stack gap="xs">
                                    {actas.map((a) => {
                                        const listaVentas = Array.isArray(a.ventas) ? a.ventas : [];
                                        return (
                                            <Card key={a.id} withBorder radius="md" p="sm">
                                                <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
                                                    <Box style={{ minWidth: 0 }}>
                                                        <Group gap={6} wrap="wrap">
                                                            <Text fw={900} size="sm" c="navy.9">{a.numero}</Text>
                                                            <Badge size="xs" color="grape" variant="filled">{a.agencia}</Badge>
                                                            <Badge size="xs" color="teal" variant="light">{listaVentas.length} pedido(s)</Badge>
                                                        </Group>
                                                        <Text size="xs" fw={600} mt={4}>Chofer: {a.choferNombre} ({a.choferCedula})</Text>
                                                        <Text fz={11} c="dimmed">{fmtFechaHora(a.createdAt)} · Entregó: {a.entregadoPorNombre || '—'}</Text>
                                                        <Text fz={11} c="blue.8" mt={2} lineClamp={2}>{listaVentas.map((v) => v.numeroDocumento).join(', ')}</Text>
                                                    </Box>
                                                    <Button
                                                        size="xs"
                                                        color="navy.9"
                                                        leftSection={<IconPrinter size={14} />}
                                                        onClick={() => window.open(`/superuser/ventas/despachos/${a.id}/imprimir`, '_blank')}
                                                        style={{ flexShrink: 0 }}
                                                    >
                                                        PDF
                                                    </Button>
                                                </Group>
                                            </Card>
                                        );
                                    })}
                                </Stack>
                            ) : (
                                <Table.ScrollContainer minWidth={720}>
                                    <Table verticalSpacing="xs" highlightOnHover>
                                        <Table.Thead>
                                            <Table.Tr>
                                                <Table.Th>Acta</Table.Th>
                                                <Table.Th>Fecha y hora</Table.Th>
                                                <Table.Th>Agencia</Table.Th>
                                                <Table.Th>Chofer que retiró</Table.Th>
                                                <Table.Th>Pedidos retirados</Table.Th>
                                                <Table.Th>Entregado por</Table.Th>
                                                <Table.Th ta="right">Soporte PDF</Table.Th>
                                            </Table.Tr>
                                        </Table.Thead>
                                        <Table.Tbody>
                                            {actas.map((a) => {
                                                const listaVentas = Array.isArray(a.ventas) ? a.ventas : [];
                                                return (
                                                    <Table.Tr key={a.id}>
                                                        <Table.Td fw={800}>{a.numero}</Table.Td>
                                                        <Table.Td><Text size="xs">{fmtFechaHora(a.createdAt)}</Text></Table.Td>
                                                        <Table.Td><Badge size="sm" color="grape" variant="light">{a.agencia}</Badge></Table.Td>
                                                        <Table.Td>
                                                            <Text size="sm" fw={600}>{a.choferNombre}</Text>
                                                            <Text size="xs" c="dimmed">C.I. {a.choferCedula}</Text>
                                                        </Table.Td>
                                                        <Table.Td>
                                                            <Badge size="xs" color="teal" variant="light" mb={2}>{listaVentas.length} paquete(s)</Badge>
                                                            <Text size="xs" c="dimmed" lineClamp={2} maw={260}>{listaVentas.map((v) => v.numeroDocumento).join(', ')}</Text>
                                                        </Table.Td>
                                                        <Table.Td><Text size="xs">{a.entregadoPorNombre || '—'}</Text></Table.Td>
                                                        <Table.Td ta="right">
                                                            <Button size="xs" color="navy.9" leftSection={<IconPrinter size={14} />} onClick={() => window.open(`/superuser/ventas/despachos/${a.id}/imprimir`, '_blank')}>
                                                                Ver / PDF
                                                            </Button>
                                                        </Table.Td>
                                                    </Table.Tr>
                                                );
                                            })}
                                        </Table.Tbody>
                                    </Table>
                                </Table.ScrollContainer>
                            )}
                        </Paper>
                    </Tabs.Panel>
                </Tabs>
            </Stack>

            {/* MODAL PARA ASIGNAR O CAMBIAR AGENCIA DE ENVÍO */}
            <Modal
                opened={Boolean(editandoAgencia)}
                onClose={() => setEditandoAgencia(null)}
                centered
                title={<Text fw={800}>{editandoAgencia?.agencia ? 'Cambiar agencia de envío' : 'Asignar agencia de envío'} · {editandoAgencia?.numero}</Text>}
            >
                <Stack gap="sm">
                    <Text size="xs" c="dimmed">
                        Cliente: <b>{editandoAgencia?.cliente}</b>
                    </Text>
                    {puedeCambiarAgencia && (
                        <Select
                            label="Tipo de retiro"
                            allowDeselect={false}
                            data={[
                                { value: 'delivery', label: 'Despacho por agencia de envíos / chofer' },
                                { value: 'pickup', label: 'El cliente lo retira en tienda' },
                            ]}
                            value={nuevoTipoEntrega}
                            onChange={(v) => v && setNuevoTipoEntrega(v)}
                        />
                    )}
                    {nuevoTipoEntrega !== 'pickup' && (
                        <>
                            <Select
                                label={editandoAgencia?.agencia ? 'Nueva agencia de envíos' : 'Agencia de envíos'}
                                placeholder="Selecciona la agencia…"
                                withAsterisk
                                allowDeselect={false}
                                data={AGENCIAS_ENVIO_CON_OTRA}
                                value={nuevaAgenciaSel || null}
                                onChange={(v) => setNuevaAgenciaSel(v || '')}
                            />
                            {nuevaAgenciaSel === 'Otra agencia / chofer' && (
                                <TextInput
                                    label="Nombre de la agencia o transporte"
                                    placeholder="Ej: MRW, Tealca, transporte propio…"
                                    withAsterisk
                                    value={nuevaAgenciaOtra}
                                    onChange={(e) => setNuevaAgenciaOtra(e.currentTarget.value)}
                                />
                            )}
                        </>
                    )}
                    <Group justify="flex-end" mt="xs">
                        <Button variant="default" onClick={() => setEditandoAgencia(null)}>Cancelar</Button>
                        <Button color="orange" loading={guardandoAgencia} onClick={guardarCambioAgencia}>
                            {editandoAgencia?.agencia ? 'Guardar cambio' : 'Asignar agencia'}
                        </Button>
                    </Group>
                </Stack>
            </Modal>

            {/* MODAL ÁGIL DE ENTREGA DE LOTE A LA AGENCIA */}
            <Modal
                opened={wizardAbierto}
                onClose={() => { if (!enviandoDespacho) setWizardAbierto(false); }}
                fullScreen={telefono}
                size="lg"
                centered
                closeOnClickOutside={false}
                title={
                    <Group gap="xs">
                        <IconTruckDelivery size={20} color="var(--mantine-color-grape-7)" />
                        <Text fw={800}>
                            Entrega {agenciasSeleccionadas.length ? `(${agenciasSeleccionadas.join(' + ')})` : 'a chofer / agencia'} · {pedidosSeleccionados.length} pedido{pedidosSeleccionados.length === 1 ? '' : 's'}
                        </Text>
                    </Group>
                }
            >
                {actaCreada ? (
                    <Stack align="center" gap="md" py="md">
                        <ThemeIcon size={64} radius="xl" color="teal" variant="light">
                            <IconCircleCheck size={40} />
                        </ThemeIcon>
                        <Box ta="center">
                            <Title order={3} c="navy.9">¡Despacho entregado y firmado!</Title>
                            <Text size="sm" c="dimmed" mt={4}>
                                Acta <b>{actaCreada.numero}</b> · Agencia <b>{actaCreada.agencia}</b> · Chofer <b>{actaCreada.choferNombre}</b>
                            </Text>
                        </Box>
                        <Group justify="center" gap="sm" w="100%">
                            <Button
                                size="md"
                                color="navy.9"
                                leftSection={<IconPrinter size={18} />}
                                onClick={() => window.open(`/superuser/ventas/despachos/${actaCreada.id}/imprimir`, '_blank')}
                            >
                                Imprimir / Descargar PDF ({actaCreada.numero})
                            </Button>
                            <Button
                                size="md"
                                variant="default"
                                onClick={() => { setWizardAbierto(false); setSeleccionados([]); }}
                            >
                                Volver a despachos
                            </Button>
                        </Group>
                    </Stack>
                ) : (
                    <Stack gap="sm">
                        {/* BLOQUE 1: FACTURAS EN MANO */}
                        <Paper withBorder radius="md" p="xs" bg={todasFacturasIndivOk ? 'teal.0' : 'orange.0'}>
                            <Group justify="space-between" align="center" mb={6} wrap="wrap" gap={6}>
                                <Group gap={6}>
                                    <IconFileInvoice size={17} color={todasFacturasIndivOk ? 'var(--mantine-color-teal-7)' : 'var(--mantine-color-orange-7)'} />
                                    <Text size="xs" fw={800} c="navy.9">
                                        1. Facturas impresas en mano ({cantidadFacturasMarcadas}/{pedidosSeleccionados.length})
                                    </Text>
                                </Group>
                                {todasFacturasIndivOk ? (
                                    <Badge size="sm" color="teal" variant="filled">✓ Todas verificadas</Badge>
                                ) : (
                                    <Button size="compact-xs" variant="filled" color="teal" onClick={marcarTodasFacturas}>
                                        Confirmar todas
                                    </Button>
                                )}
                            </Group>

                            <Stack gap={5} mah={190} style={{ overflowY: 'auto' }}>
                                {pedidosSeleccionados.map((p) => {
                                    const marcada = Boolean(facturasMarcadas[p.id]);
                                    return (
                                        <Paper
                                            key={p.id}
                                            withBorder
                                            radius="sm"
                                            px="xs"
                                            py={6}
                                            onClick={() => toggleFactura(p.id)}
                                            style={{
                                                cursor: 'pointer',
                                                borderColor: marcada ? 'var(--mantine-color-teal-5)' : undefined,
                                                background: marcada ? '#ffffff' : 'rgba(255,255,255,0.85)',
                                            }}
                                        >
                                            <Group justify="space-between" wrap="nowrap" gap="xs">
                                                <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
                                                    <Checkbox
                                                        color="teal"
                                                        size="sm"
                                                        checked={marcada}
                                                        onChange={() => {}}
                                                        tabIndex={-1}
                                                        style={{ pointerEvents: 'none' }}
                                                    />
                                                    <Box style={{ minWidth: 0 }}>
                                                        <Group gap={5} wrap="wrap">
                                                            <Text fw={800} size="xs" c="navy.9">{p.numero}</Text>
                                                            <Badge size="xs" variant="light" color={p.tipoDocumento === 'FACTURA' ? 'red' : 'blue'}>
                                                                {p.tipoDocumento === 'FACTURA' ? 'Factura' : 'Nota'}
                                                            </Badge>
                                                            <Text size="xs" c="dimmed">
                                                                {p.bultosEmpaque ? `${p.bultosEmpaque} bulto(s)` : `${p.articulos} uds.`}
                                                            </Text>
                                                        </Group>
                                                        <Text size="xs" c="dark.7" truncate>{p.cliente}</Text>
                                                    </Box>
                                                </Group>
                                            </Group>
                                        </Paper>
                                    );
                                })}
                            </Stack>

                            {erroresWizard.facturas && (
                                <Text size="xs" c="red.7" fw={700} mt={6}>{erroresWizard.facturas}</Text>
                            )}
                        </Paper>

                        {/* BLOQUE 2: CHOFER Y FIRMA */}
                        <Paper withBorder radius="md" p="xs" bg="gray.0">
                            <Group justify="space-between" mb={6} wrap="wrap" gap={4}>
                                <Group gap={6}>
                                    <IconUserCheck size={16} color="var(--mantine-color-grape-7)" />
                                    <Text size="xs" fw={800} c="navy.9">2. Chofer que retira</Text>
                                </Group>
                                <Badge size="xs" variant="light" color="grape">{choferesOrdenados.length} habitual(es)</Badge>
                            </Group>

                            {choferesOrdenados.length > 0 && (
                                <Group gap={6} wrap="wrap" mb={8}>
                                    {choferesOrdenados.slice(0, 4).map((c) => {
                                        const activo = String(choferId) === String(c.id);
                                        return (
                                            <Button
                                                key={c.id}
                                                size="compact-xs"
                                                radius="xl"
                                                variant={activo ? 'filled' : 'light'}
                                                color="grape"
                                                onClick={() => seleccionarChofer(String(c.id))}
                                            >
                                                {activo ? `✓ ${c.nombre}` : `${c.nombre} (${c.empresa})`}
                                            </Button>
                                        );
                                    })}
                                    <Button
                                        size="compact-xs"
                                        radius="xl"
                                        variant={!choferId ? 'filled' : 'default'}
                                        color="gray"
                                        onClick={() => {
                                            setChoferId(null);
                                            setChofer((p) => ({
                                                ...p,
                                                choferNombre: '',
                                                choferCedula: '',
                                                choferEmpresa: agenciasSeleccionadas.join(' + '),
                                            }));
                                            setEditandoChofer(true);
                                        }}
                                    >
                                        Otro chofer
                                    </Button>
                                </Group>
                            )}

                            {choferesOrdenados.length > 4 && (
                                <Select
                                    mb={8}
                                    size="xs"
                                    placeholder="Buscar otro chofer registrado…"
                                    searchable
                                    clearable
                                    value={choferId}
                                    onChange={seleccionarChofer}
                                    data={choferesOrdenados.map((c) => ({
                                        value: String(c.id),
                                        label: `${c.nombre} · C.I. ${c.cedula} · ${c.empresa}`,
                                    }))}
                                />
                            )}

                            {choferId && !editandoChofer ? (
                                <Paper withBorder radius="sm" p="xs" bg="white">
                                    <Group justify="space-between" align="center" gap="xs" wrap="wrap">
                                        <Box>
                                            <Text size="sm" fw={800} c="navy.9">{chofer.choferNombre}</Text>
                                            <Text size="xs" c="dimmed">C.I. {chofer.choferCedula} · {chofer.choferEmpresa}</Text>
                                        </Box>
                                        <Button size="compact-xs" variant="subtle" color="grape" leftSection={<IconEdit size={13} />} onClick={() => setEditandoChofer(true)}>
                                            Editar datos
                                        </Button>
                                    </Group>
                                </Paper>
                            ) : (
                                <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="xs">
                                    <TextInput
                                        size="xs"
                                        label="Nombre completo del chofer"
                                        withAsterisk
                                        placeholder="Nombre y apellido"
                                        value={chofer.choferNombre}
                                        onChange={setCampoChofer('choferNombre')}
                                        error={erroresWizard.choferNombre}
                                        maxLength={120}
                                    />
                                    <TextInput
                                        size="xs"
                                        label="Cédula del chofer"
                                        withAsterisk
                                        placeholder="V-12345678"
                                        value={chofer.choferCedula}
                                        onChange={setCampoChofer('choferCedula')}
                                        error={erroresWizard.choferCedula}
                                        maxLength={30}
                                    />
                                    <TextInput
                                        size="xs"
                                        label="Agencia / transporte"
                                        withAsterisk
                                        value={chofer.choferEmpresa}
                                        onChange={setCampoChofer('choferEmpresa')}
                                        error={erroresWizard.choferEmpresa}
                                        maxLength={120}
                                    />
                                </SimpleGrid>
                            )}

                            {verObservacion || chofer.observacion ? (
                                <Textarea
                                    mt={8}
                                    size="xs"
                                    label="Observación (opcional)"
                                    placeholder="Ej: Placa del vehículo, cantidad total de cajas selladas…"
                                    autosize
                                    minRows={1}
                                    maxRows={2}
                                    value={chofer.observacion}
                                    onChange={setCampoChofer('observacion')}
                                />
                            ) : (
                                <Button size="compact-xs" variant="subtle" color="gray" mt={6} onClick={() => setVerObservacion(true)}>
                                    + Agregar observación
                                </Button>
                            )}
                        </Paper>

                        <Box>
                            <Text size="xs" fw={800} c="navy.9" mb={4}>
                                3. Firma del chofer recibiendo los {pedidosSeleccionados.length} pedido(s) y sus facturas *
                            </Text>
                            <FirmaPad onChange={setFirma} error={erroresWizard.firma} />
                        </Box>

                        <Group justify="space-between" mt={4} wrap="wrap" gap="xs">
                            <Button variant="default" disabled={enviandoDespacho} onClick={() => setWizardAbierto(false)}>
                                Cancelar
                            </Button>
                            <Button
                                color="grape"
                                size="md"
                                loading={enviandoDespacho}
                                leftSection={<IconPackage size={18} />}
                                onClick={confirmarEntregaAgencia}
                            >
                                Confirmar entrega y generar PDF
                            </Button>
                        </Group>
                    </Stack>
                )}
            </Modal>

            {gestionandoNc && (
                <GestionNcEmpaqueModal
                    opened={Boolean(gestionandoNc)}
                    onClose={() => setGestionandoNc(null)}
                    ventaId={gestionandoNc.id}
                    numeroDocumento={gestionandoNc.numero}
                    cliente={gestionandoNc.cliente}
                    agencia={gestionandoNc.tipoEntrega === 'pickup' ? 'Retiro en tienda' : gestionandoNc.agencia}
                    ncAfectacion={gestionandoNc.ncAfectacion}
                />
            )}
        </Box>
    );
}
