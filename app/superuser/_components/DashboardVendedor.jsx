'use client';

import React, { useState } from 'react';
import dynamic from 'next/dynamic';
import { Alert, Badge, Box, Button, Card, Collapse, Divider, Group, Modal, Paper, SimpleGrid, Skeleton, Stack, Table, Text, ThemeIcon, Title, UnstyledButton } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import {
    IconAlertTriangle, IconArchive, IconBuildingStore, IconCash, IconChevronDown, IconCircleCheck, IconClipboardList, IconClock,
    IconFileDiff, IconFileText, IconPackage, IconPrinter, IconTags, IconShoppingCart, IconTag, IconTruckDelivery,
} from '@tabler/icons-react';
import { useAuth } from '@/hooks/useAuth';
import TareasPanel from '@/app/components/tareas/TareasPanel';
import { useTasaBcv } from '@/hooks/useTasaBcv';
import UltimasNotificacionesCard from './UltimasNotificacionesCard';

const ConsultorPrecios = dynamic(() => import('./ConsultorPrecios'), { ssr: false });
const KardexModal = dynamic(() => import('./KardexModal'), { ssr: false });
const PosModal = dynamic(() => import('../../components/admin/PosModal'), { ssr: false });
const EntregaChoferForm = dynamic(() => import('../../components/admin/EntregaChoferForm'), { ssr: false });
const GestionNcEmpaqueModal = dynamic(() => import('../ventas/_components/GestionNcEmpaqueModal'), { ssr: false });

const usd = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtUsd = (v) => `$${usd.format(Number(v) || 0)}`;
const fmtFechaHora = (v) => (v ? new Date(v).toLocaleString('es-VE', { timeZone: 'America/Caracas', dateStyle: 'short', timeStyle: 'short' }) : '—');

async function pedirJson(url, opciones) {
    const res = await fetch(url, opciones);
    let cuerpo = null;
    try { cuerpo = await res.json(); } catch { /* sin cuerpo */ }
    if (!res.ok) throw new Error(cuerpo?.error || 'No se pudo completar la solicitud');
    return cuerpo;
}

const COLOR_ESTADO = { Pendiente: 'blue', Empacado: 'violet', Parcial: 'orange' };

function Indicador({ icono: Icono, color, titulo, valor, detalle, cargando, onClick }) {
    return (
        <Card withBorder radius="lg" p="md" onClick={onClick} style={{ cursor: onClick ? 'pointer' : 'default', boxShadow: 'var(--mm-shadow-card)' }}>
            <Group wrap="nowrap" align="flex-start">
                <ThemeIcon size={44} radius="md" variant="light" color={color}><Icono size={24} /></ThemeIcon>
                <Box style={{ minWidth: 0 }}>
                    <Text size="xs" c="dimmed" fw={700} tt="uppercase">{titulo}</Text>
                    {cargando ? <Skeleton h={28} w={100} mt={4} /> : <Text fz={26} fw={800} lh={1.2} c="navy.9">{valor}</Text>}
                    {detalle && !cargando && <Text size="xs" c="dimmed">{detalle}</Text>}
                </Box>
            </Group>
        </Card>
    );
}

function Acceso({ icono: Icono, color, titulo, descripcion, onClick }) {
    return (
        <UnstyledButton onClick={onClick} style={{ display: 'block', width: '100%' }}>
            <Paper withBorder radius="lg" p="md" h="100%" style={{ boxShadow: 'var(--mm-shadow-card)', transition: 'transform .15s ease, box-shadow .15s ease' }}
                onMouseEnter={(e) => { e.currentTarget.style.transform = 'translateY(-2px)'; }} onMouseLeave={(e) => { e.currentTarget.style.transform = 'none'; }}>
                <Group wrap="nowrap">
                    <ThemeIcon size={46} radius="xl" variant="filled" color={color}><Icono size={24} /></ThemeIcon>
                    <Box style={{ minWidth: 0 }}>
                        <Text fw={800} c="navy.9" lh={1.2}>{titulo}</Text>
                        <Text size="xs" c="dimmed">{descripcion}</Text>
                    </Box>
                </Group>
            </Paper>
        </UnstyledButton>
    );
}

// Una tarea de logística (empacar o etiquetar) con su lista de productos y el botón para firmarla
function TarjetaTarea({ tarea, tipo, onFirmar }) {
    const router = useRouter();
    const [abierto, { toggle }] = useDisclosure(false);
    const esEmpaque = tipo === 'empaque';
    const esperando = !esEmpaque && !tarea.empacado; // no se puede etiquetar lo que aún no está empacado

    return (
        <Paper withBorder radius="lg" p="md" style={{ boxShadow: 'var(--mm-shadow-card)' }}>
            <Group justify="space-between" wrap="nowrap" align="flex-start">
                <Box style={{ minWidth: 0 }}>
                    <Group gap={8}>
                        <Text fw={800} c="navy.9">{tarea.numero}</Text>
                        <Badge variant="light" color={tarea.tipoEntrega === 'pickup' ? 'grape' : 'cyan'} size="sm">{tarea.tipoEntrega === 'pickup' ? 'Retiro' : 'Envío'}</Badge>
                        {tarea.modificadoPorNc && <Badge variant="filled" color="orange" size="xs">Ajustado por NC</Badge>}
                    </Group>
                    <Text size="sm" c="dimmed" truncate>{tarea.cliente} · {tarea.articulos} artículos · {fmtFechaHora(tarea.fecha)}</Text>
                </Box>
                <Button size="xs" variant="subtle" color="gray" onClick={toggle} rightSection={<IconChevronDown size={14} style={{ transform: abierto ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} />}>
                    {abierto ? 'Ocultar' : 'Ver productos'}
                </Button>
            </Group>

            <Collapse in={abierto}>
                <Divider my="sm" />
                <Stack gap={6}>
                    {tarea.detalles.map((d) => (
                        <Group key={d.id} justify="space-between" wrap="nowrap">
                            <Box style={{ minWidth: 0 }}>
                                <Text size="sm" fw={600} lineClamp={2}>{d.nombre}</Text>
                                <Text size="xs" c="dimmed">{[d.codigo, d.marca].filter(Boolean).join(' · ')}</Text>
                            </Box>
                            <Badge size="lg" variant="outline" color="navy.9" style={{ flexShrink: 0 }} tt="none">{d.pedido ? `${d.pedido} (${d.cantidad} und)` : `× ${d.cantidad}`}</Badge>
                        </Group>
                    ))}
                </Stack>
            </Collapse>

            <Group justify="space-between" mt="md" wrap="wrap">
                {esperando
                    ? <Badge color="gray" variant="light" leftSection={<IconClock size={12} />}>Esperando que se firme el empaque</Badge>
                    : <Text size="xs" c="dimmed">{esEmpaque ? (tarea.iniciado ? `Llevas ${tarea.verificados} de ${tarea.renglones} productos verificados.` : 'Verificas cada producto y tomas fotos de la caja; al confirmar quedas como responsable.') : 'Firma cuando las cajas estén etiquetadas.'}</Text>}
                {esEmpaque ? (
                    <Button size="sm" color="brand.6" leftSection={<IconPackage size={16} />} onClick={() => router.push(`/superuser/ventas/${tarea.id}/empacar`)}>
                        {tarea.iniciado ? 'Continuar empaque' : 'Empacar paso a paso'}
                    </Button>
                ) : (
                    <Button size="sm" color="accent.6" disabled={esperando} leftSection={<IconCircleCheck size={16} />} onClick={() => onFirmar(tarea, tipo)}>Firmar etiquetado</Button>
                )}
            </Group>
        </Paper>
    );
}

// Pedido ya empacado y etiquetado: si lo busca el cliente en tienda (pickup), un clic lo pasa a despachado sin pedir datos;
// si lo busca un chofer o agencia, abre el formulario con la lista de choferes frecuentes, firma y confirmación de factura.
function TarjetaEntrega({ tarea, onEntregar, onDespacharCliente, onGestionarNc, despachandoId }) {
    const esPickup = tarea.tipoEntrega === 'pickup';
    const bloqueadoNc = Boolean(tarea.empaqueNc?.bloqueaDespacho);
    return (
        <Paper withBorder radius="lg" p="md" style={{ boxShadow: 'var(--mm-shadow-card)', borderColor: bloqueadoNc ? 'var(--mantine-color-red-6)' : undefined, background: bloqueadoNc ? 'var(--mantine-color-red-0)' : undefined }}>
            <Group justify="space-between" wrap="nowrap" align="flex-start">
                <Box style={{ minWidth: 0 }}>
                    <Group gap={8} wrap="wrap">
                        <Text fw={800} c="navy.9">{tarea.numero}</Text>
                        <Badge variant="light" color={esPickup ? 'teal' : 'grape'} size="sm">
                            {esPickup ? 'Cliente lo busca en tienda' : 'Lo busca chofer / agencia'}
                        </Badge>
                        {bloqueadoNc && <Badge variant="filled" color="red" size="xs">⛔ Retenido por NC</Badge>}
                        {!bloqueadoNc && tarea.empaqueNc?.estadoEfectivo === 'AJUSTADO' && <Badge variant="light" color="teal" size="xs">✓ Ajustado por NC</Badge>}
                    </Group>
                    <Text size="sm" c="dimmed" truncate>{tarea.cliente} · {tarea.articulos} artículos</Text>
                    {tarea.transporte && <Text size="xs" c="dimmed" truncate>Lo retira: {tarea.transporte}</Text>}
                    {bloqueadoNc && <Text size="xs" c="red.8" fw={600} mt={2}>Recibió NC después de empacarse. Resuelve el ajuste antes de entregar.</Text>}
                </Box>
                {bloqueadoNc ? (
                    <Button size="sm" color="red" onClick={() => onGestionarNc(tarea)}>
                        Gestionar ajuste
                    </Button>
                ) : esPickup ? (
                    <Button
                        size="sm"
                        color="teal.7"
                        loading={despachandoId === tarea.id}
                        disabled={Boolean(despachandoId) && despachandoId !== tarea.id}
                        leftSection={<IconCircleCheck size={16} />}
                        onClick={() => onDespacharCliente(tarea)}
                    >
                        Despachar
                    </Button>
                ) : (
                    <Button size="sm" color="grape.6" leftSection={<IconTruckDelivery size={16} />} onClick={() => onEntregar(tarea)}>
                        Entregar a chofer
                    </Button>
                )}
            </Group>
        </Paper>
    );
}

export default function DashboardVendedor() {
    const router = useRouter();
    const queryClient = useQueryClient();
    const { nombre } = useAuth();
    const { tasa } = useTasaBcv();

    const [posAbierto, setPosAbierto] = useState(false);
    const [consultorAbierto, setConsultorAbierto] = useState(false);
    const [kardexAbierto, setKardexAbierto] = useState(false);
    const [porFirmar, setPorFirmar] = useState(null); // { tarea, tipo }
    const [firmando, setFirmando] = useState(false);
    const [porEntregar, setPorEntregar] = useState(null); // tarea que se va a entregar al chofer
    const [entregando, setEntregando] = useState(false);
    const [despachandoId, setDespachandoId] = useState(null);
    const [gestionandoNc, setGestionandoNc] = useState(null);
    const [disponiblesAbierto, { toggle: toggleDisponibles }] = useDisclosure(false);
    const [tomandoId, setTomandoId] = useState(null);

    const porImprimir = useQuery({
        queryKey: ['por-imprimir-conteo'], staleTime: 60_000, refetchInterval: 180_000, refetchOnWindowFocus: false, retry: false,
        queryFn: () => pedirJson('/api/ventas/por-imprimir'),
    });
    const nImprimir = porImprimir.data?.total ?? 0;

    const { data, isLoading, error } = useQuery({
        queryKey: ['vendedor', 'resumen'],
        queryFn: () => pedirJson('/api/vendedor/resumen'),
        staleTime: 60_000,
        refetchInterval: 180_000,
        refetchOnWindowFocus: false,
    });

    const firmar = async () => {
        if (!porFirmar) return;
        setFirmando(true);
        try {
            await pedirJson(`/api/ventas/${porFirmar.tarea.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ accion: porFirmar.tipo === 'empaque' ? 'FIRMAR_EMPAQUE' : 'FIRMAR_ETIQUETADO' }),
            });
            notifications.show({ color: 'teal', title: 'Firmado', message: `${porFirmar.tipo === 'empaque' ? 'Empaque' : 'Etiquetado'} del pedido ${porFirmar.tarea.numero} registrado.` });
            setPorFirmar(null);
            queryClient.invalidateQueries({ queryKey: ['vendedor'] });
        } catch (e) {
            notifications.show({ color: 'red', title: 'No se pudo firmar', message: e.message });
        } finally {
            setFirmando(false);
        }
    };

    const entregar = async (valores) => {
        if (!porEntregar) return;
        setEntregando(true);
        try {
            await pedirJson(`/api/ventas/${porEntregar.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ accion: 'ENTREGAR_CHOFER', ...valores }),
            });
            notifications.show({ color: 'teal', title: 'Mercancía entregada', message: `Pedido ${porEntregar.numero}: entrega al chofer registrada con su firma.` });
            setPorEntregar(null);
            queryClient.invalidateQueries({ queryKey: ['vendedor'] });
        } catch (e) {
            notifications.show({ color: 'red', title: 'No se pudo registrar la entrega', message: e.message });
        } finally {
            setEntregando(false);
        }
    };

    const despacharCliente = async (tarea) => {
        setDespachandoId(tarea.id);
        try {
            await pedirJson(`/api/ventas/${tarea.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ accion: 'DESPACHAR', quienRetira: 'Retirado por el cliente en tienda', costoFlete: 0 }),
            });
            notifications.show({ color: 'teal', title: 'Pedido despachado', message: `El pedido ${tarea.numero} quedó marcado como despachado.` });
            queryClient.invalidateQueries({ queryKey: ['vendedor'] });
        } catch (e) {
            notifications.show({ color: 'red', title: 'No se pudo despachar', message: e.message });
        } finally {
            setDespachandoId(null);
        }
    };

    const nEmpacar = data?.porEmpacar?.length ?? 0;
    const nDisponibles = data?.porEmpacarDisponibles?.length ?? 0;
    const nEntregar = data?.porEntregar?.length ?? 0;
    const nEnviosDespacho = data?.enviosPorDespachar ?? nEntregar;
    const nEnviosNc = data?.enviosConNcPendiente ?? 0;
    const nEtiquetar = data?.porEtiquetar?.length ?? 0;

    const tomarEmpaque = async (pedido) => {
        setTomandoId(pedido.id);
        try {
            await pedirJson(`/api/ventas/${pedido.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ accion: 'TOMAR_EMPAQUE' }),
            });
            notifications.show({ color: 'teal', title: 'Pedido asignado', message: `Tomaste el pedido ${pedido.numero} para empacar y etiquetar.` });
            queryClient.invalidateQueries({ queryKey: ['vendedor'] });
            router.push(`/superuser/ventas/${pedido.id}/empacar`);
        } catch (e) {
            notifications.show({ color: 'red', title: 'No se pudo tomar el pedido', message: e.message });
            queryClient.invalidateQueries({ queryKey: ['vendedor'] });
        } finally {
            setTomandoId(null);
        }
    };

    return (
        <Box w="100%" px={{ base: 2, sm: 6 }} py={{ base: 4, sm: 6 }}>
            <Stack gap={{ base: 6, sm: 10 }}>
                <Group justify="space-between" align="flex-end" wrap="wrap">
                    <Box>
                        <Text size="sm" c="gray.4">{new Date().toLocaleDateString('es-VE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Caracas' })}</Text>
                        <Title order={2} c="white" fz={{ base: 20, sm: 26 }}>Hola, {nombre || 'vendedor'} 👋</Title>
                    </Box>
                    {tasa && <Badge size="lg" radius="sm" variant="filled" color="teal.6" leftSection={<IconCash size={14} />} tt="none">BCV Oficial: {tasa} Bs.</Badge>}
                </Group>

                {error && <Alert color="red" icon={<IconAlertTriangle size={18} />}>{error.message}</Alert>}

                <SimpleGrid cols={{ base: 2, lg: 8 }} spacing={{ base: 6, sm: 'md' }}>
                    <Acceso icono={IconTags} color="teal.7" titulo="Consultor de precios" descripcion="Todos los precios al instante" onClick={() => setConsultorAbierto(true)} />
                    <Acceso icono={IconClipboardList} color="indigo.7" titulo="Kardex" descripcion="Ventas y movimientos por producto" onClick={() => setKardexAbierto(true)} />
                    <Acceso icono={IconAlertTriangle} color="orange.6" titulo="Fallas y Auditoría" descripcion="Reportar fallas en 0 y contar stock" onClick={() => router.push('/superuser/inventario/auditar-stock')} />
                    <Acceso icono={IconShoppingCart} color="navy.9" titulo="Nueva venta o pedido" descripcion="Al detal o pedido al mayor" onClick={() => setPosAbierto(true)} />
                    <Acceso icono={IconFileText} color="orange.6" titulo="Presupuestos" descripcion="Cotizaciones para tus clientes" onClick={() => router.push('/superuser/presupuestos')} />
                    <Acceso icono={IconFileDiff} color="red.6" titulo="Notas crédito / débito" descripcion="Emitir y ver tus notas" onClick={() => router.push('/superuser/notas')} />
                    <Acceso icono={IconArchive} color="brand.6" titulo="Inventario" descripcion="Existencia y precios" onClick={() => router.push('/superuser/inventario/consulta')} />
                    <Acceso icono={IconTruckDelivery} color="grape.6" titulo="Mis ventas y pedidos" descripcion="Historial y seguimiento" onClick={() => router.push('/superuser/ventas')} />
                </SimpleGrid>

                <UltimasNotificacionesCard />

                {!isLoading && (
                    (nDisponibles + nEmpacar) > 0 ? (
                        <Paper
                            radius="lg"
                            p={0}
                            style={{
                                overflow: 'hidden',
                                border: '2px solid rgba(255, 255, 255, 0.35)',
                                boxShadow: '0 10px 28px rgba(245, 0, 87, 0.28)',
                            }}
                        >
                            <UnstyledButton
                                onClick={toggleDisponibles}
                                w="100%"
                                p={{ base: 'sm', sm: 'md' }}
                                style={{
                                    background: 'linear-gradient(135deg, #ff6b00 0%, #f50057 52%, #7c3aed 100%)',
                                    color: 'white',
                                }}
                            >
                                <Group justify="space-between" wrap="nowrap" gap="sm">
                                    <Group wrap="nowrap" gap="sm" style={{ minWidth: 0 }}>
                                        <ThemeIcon size={48} radius="md" color="white" variant="white" c="pink.7" style={{ flexShrink: 0 }}>
                                            <IconPackage size={28} />
                                        </ThemeIcon>
                                        <Box style={{ minWidth: 0 }}>
                                            <Group gap={8} wrap="wrap" align="center">
                                                <Text fw={900} fz={{ base: 'md', sm: 'lg' }} lh={1.2}>
                                                    {(nDisponibles + nEmpacar) === 1 ? '¡1 pedido pendiente por empacar!' : `¡${nDisponibles + nEmpacar} pedidos pendientes por empacar!`}
                                                </Text>
                                                <Badge size="lg" radius="xl" color="yellow" variant="filled" c="dark.9" fw={900}>
                                                    {nDisponibles + nEmpacar} POR EMPACAR
                                                </Badge>
                                                {nDisponibles > 0 && (
                                                    <Badge size="md" radius="xl" color="white" variant="white" c="pink.8" fw={800}>
                                                        {nDisponibles} libre(s) para tomar
                                                    </Badge>
                                                )}
                                            </Group>
                                            <Text size="xs" c="white" opacity={0.92} mt={2}>
                                                {disponiblesAbierto ? 'Toca para ocultar la lista' : 'Toca aquí para ver la lista y presionar «Empacar» (quedarás a cargo del empaque y etiquetado)'}
                                            </Text>
                                        </Box>
                                    </Group>
                                    <IconChevronDown
                                        size={24}
                                        style={{
                                            flexShrink: 0,
                                            transform: disponiblesAbierto ? 'rotate(180deg)' : 'rotate(0deg)',
                                            transition: 'transform 180ms ease',
                                        }}
                                    />
                                </Group>
                            </UnstyledButton>

                            <Collapse in={disponiblesAbierto}>
                                <Stack gap="xs" p={{ base: 'xs', sm: 'md' }} bg="white">
                                    {(data.porEmpacarDisponibles || []).map((pedido) => (
                                        <Paper key={`disp-${pedido.id}`} withBorder radius="md" p="sm" bg="gray.0">
                                            <Group justify="space-between" align="center" gap="sm" wrap="wrap">
                                                <Box style={{ minWidth: 0, flex: '1 1 220px' }}>
                                                    <Group gap={6} wrap="wrap">
                                                        <Text fw={800} size="sm" c="navy.9">{pedido.numero}</Text>
                                                        <Badge size="xs" variant="light" color={pedido.tipoEntrega === 'pickup' ? 'teal' : 'violet'}>
                                                            {pedido.tipoEntrega === 'pickup' ? 'Retiro en tienda' : 'Envío / delivery'}
                                                        </Badge>
                                                        <Badge size="xs" variant="outline" color="orange">
                                                            {pedido.renglones} prod. · {pedido.articulos} uds.
                                                        </Badge>
                                                        <Badge size="xs" variant="filled" color="pink">Libre</Badge>
                                                        {pedido.modificadoPorNc && <Badge size="xs" variant="filled" color="orange">Ajustado por NC</Badge>}
                                                    </Group>
                                                    <Text size="sm" fw={600} c="dark.7" truncate mt={2}>{pedido.cliente}</Text>
                                                    <Text size="xs" c="dimmed">{fmtFechaHora(pedido.fecha)}</Text>
                                                </Box>
                                                <Button
                                                    variant="gradient"
                                                    gradient={{ from: 'orange', to: 'pink', deg: 135 }}
                                                    size="sm"
                                                    radius="md"
                                                    leftSection={<IconPackage size={16} />}
                                                    loading={tomandoId === pedido.id}
                                                    disabled={Boolean(tomandoId) && tomandoId !== pedido.id}
                                                    onClick={() => tomarEmpaque(pedido)}
                                                >
                                                    Empacar
                                                </Button>
                                            </Group>
                                        </Paper>
                                    ))}
                                    {(data.porEmpacar || []).map((pedido) => (
                                        <Paper key={`mio-${pedido.id}`} withBorder radius="md" p="sm" bg="blue.0">
                                            <Group justify="space-between" align="center" gap="sm" wrap="wrap">
                                                <Box style={{ minWidth: 0, flex: '1 1 220px' }}>
                                                    <Group gap={6} wrap="wrap">
                                                        <Text fw={800} size="sm" c="navy.9">{pedido.numero}</Text>
                                                        <Badge size="xs" variant="filled" color="blue">Asignado a ti · {pedido.verificados}/{pedido.renglones}</Badge>
                                                        <Badge size="xs" variant="outline" color="blue">
                                                            {pedido.renglones} prod. · {pedido.articulos} uds.
                                                        </Badge>
                                                        {pedido.modificadoPorNc && <Badge size="xs" variant="filled" color="orange">Ajustado por NC</Badge>}
                                                    </Group>
                                                    <Text size="sm" fw={600} c="dark.7" truncate mt={2}>{pedido.cliente}</Text>
                                                    <Text size="xs" c="dimmed">{fmtFechaHora(pedido.fecha)}</Text>
                                                </Box>
                                                <Button
                                                    color="blue"
                                                    size="sm"
                                                    radius="md"
                                                    leftSection={<IconPackage size={16} />}
                                                    onClick={() => router.push(`/superuser/ventas/${pedido.id}/empacar`)}
                                                >
                                                    {pedido.iniciado ? 'Continuar empaque' : 'Empacar'}
                                                </Button>
                                            </Group>
                                        </Paper>
                                    ))}
                                </Stack>
                            </Collapse>
                        </Paper>
                    ) : (
                        <Paper
                            withBorder
                            radius="lg"
                            p={{ base: 'xs', sm: 'sm' }}
                            style={{
                                background: 'linear-gradient(90deg, rgba(12, 166, 120, 0.14) 0%, rgba(255, 255, 255, 0.96) 100%)',
                                borderColor: 'var(--mantine-color-teal-5)',
                                boxShadow: 'var(--mm-shadow-card)',
                            }}
                        >
                            <Group justify="space-between" wrap="wrap" gap="xs">
                                <Group gap="sm" wrap="nowrap">
                                    <ThemeIcon size={38} radius="md" color="teal" variant="filled">
                                        <IconPackage size={20} />
                                    </ThemeIcon>
                                    <Box>
                                        <Text fw={800} size="sm" c="navy.9">Ventas por empacar: 0 pendientes</Text>
                                        <Text size="xs" c="dimmed">Todo al día · Cuando haya un pedido por empacar aparecerá aquí resaltado.</Text>
                                    </Box>
                                </Group>
                                <Badge color="teal" variant="light" size="md">Al día</Badge>
                            </Group>
                        </Paper>
                    )
                )}

                {/* Envíos empacados pendientes de despacho por agencia */}
                {!isLoading && nEnviosDespacho > 0 && (
                    <Paper
                        radius="lg"
                        p={0}
                        style={{
                            overflow: 'hidden',
                            border: '2px solid rgba(255, 255, 255, 0.35)',
                            boxShadow: '0 8px 24px rgba(103, 65, 217, 0.28)',
                        }}
                    >
                        <UnstyledButton
                            onClick={() => router.push('/superuser/ventas/despachos')}
                            w="100%"
                            p={{ base: 'sm', sm: 'md' }}
                            style={{
                                background: 'linear-gradient(135deg, #4c6ef5 0%, #7950f2 55%, #ae3ec9 100%)',
                                color: 'white',
                            }}
                        >
                            <Group justify="space-between" wrap="nowrap" gap="sm">
                                <Group wrap="nowrap" gap="sm" style={{ minWidth: 0 }}>
                                    <ThemeIcon size={44} radius="md" color="white" variant="white" c="grape.7" style={{ flexShrink: 0 }}>
                                        <IconTruckDelivery size={24} />
                                    </ThemeIcon>
                                    <Box style={{ minWidth: 0 }}>
                                        <Group gap={8} wrap="wrap" align="center">
                                            <Text fw={900} fz={{ base: 'md', sm: 'lg' }} lh={1.2}>
                                                {nEnviosDespacho === 1 ? '1 envío pendiente de despacho' : `${nEnviosDespacho} envíos pendientes de despacho`}
                                            </Text>
                                            <Badge size="md" radius="xl" color="yellow" variant="filled" c="dark.9" fw={900}>
                                                ENTREGAR A AGENCIA / CLIENTE
                                            </Badge>
                                            {nEnviosNc > 0 && (
                                                <Badge size="md" radius="xl" color="red" variant="filled" fw={900}>
                                                    {nEnviosNc} RETENIDO(S) POR NC
                                                </Badge>
                                            )}
                                        </Group>
                                        <Text size="xs" c="white" opacity={0.92} mt={2}>
                                            ¿Llegó el chofer de una agencia de envíos? Toca aquí, elige la agencia y entrega todos sus paquetes con firma y Acta PDF.
                                        </Text>
                                    </Box>
                                </Group>
                                <Badge size="lg" variant="white" color="grape.8" style={{ flexShrink: 0 }}>Abrir →</Badge>
                            </Group>
                        </UnstyledButton>
                    </Paper>
                )}

                <SimpleGrid cols={{ base: 1, sm: 2, lg: 5 }} spacing="md">
                    <Indicador icono={IconPrinter} color={nImprimir ? 'orange' : 'gray'} titulo="Documentos por imprimir" cargando={porImprimir.isLoading} valor={nImprimir} detalle={nImprimir ? 'Facturas y notas ya aprobadas: toca para imprimirlas' : 'Ninguno aprobado pendiente'} onClick={() => router.push('/superuser/ventas/por-imprimir')} />
                    <Indicador icono={IconPackage} color="blue" titulo="Por empacar" cargando={isLoading} valor={nEmpacar} detalle={nEmpacar ? 'Pedidos que te asignaron' : 'Nada pendiente'} />
                    <Indicador icono={IconTag} color="violet" titulo="Por etiquetar" cargando={isLoading} valor={nEtiquetar} detalle={nEtiquetar ? 'Pedidos que te asignaron' : 'Nada pendiente'} />
                    <Indicador icono={IconTruckDelivery} color="grape" titulo="Envíos por despachar" cargando={isLoading} valor={nEnviosDespacho} detalle={nEnviosDespacho ? 'Toca para despachar por agencia o cliente' : 'Ver historial de actas PDF'} onClick={() => router.push('/superuser/ventas/despachos')} />
                    <Indicador icono={IconCash} color="teal" titulo="Vendido hoy" cargando={isLoading} valor={fmtUsd(data?.hoy?.totalUsd)} detalle={`${data?.hoy?.ventas ?? 0} ventas · ${data?.hoy?.detal ?? 0} al detal`} />
                </SimpleGrid>

                <SimpleGrid cols={{ base: 1, lg: 3 }} spacing="lg" style={{ alignItems: 'start' }}>
                    <Stack gap="sm">
                        <Group gap={8}><IconPackage size={20} color="var(--mantine-color-brand-6)" /><Title order={4} c="white">Mis tareas de empaque</Title></Group>
                        {isLoading ? <Skeleton h={120} radius="lg" />
                            : nEmpacar === 0 ? <Paper withBorder radius="lg" p="lg"><Group gap="xs"><IconCircleCheck color="var(--mantine-color-teal-6)" /><Text c="dimmed">No tienes pedidos por empacar.</Text></Group></Paper>
                                : data.porEmpacar.map((t) => <TarjetaTarea key={t.id} tarea={t} tipo="empaque" onFirmar={(tarea, tipo) => setPorFirmar({ tarea, tipo })} />)}
                    </Stack>
                    <Stack gap="sm">
                        <Group gap={8}><IconTag size={20} color="var(--mantine-color-accent-6)" /><Title order={4} c="white">Mis tareas de etiquetado</Title></Group>
                        {isLoading ? <Skeleton h={120} radius="lg" />
                            : nEtiquetar === 0 ? <Paper withBorder radius="lg" p="lg"><Group gap="xs"><IconCircleCheck color="var(--mantine-color-teal-6)" /><Text c="dimmed">No tienes pedidos por etiquetar.</Text></Group></Paper>
                                : data.porEtiquetar.map((t) => <TarjetaTarea key={t.id} tarea={t} tipo="etiquetado" onFirmar={(tarea, tipo) => setPorFirmar({ tarea, tipo })} />)}
                    </Stack>
                    <Stack gap="sm">
                        <Group gap={8}><IconTruckDelivery size={20} color="var(--mantine-color-grape-6)" /><Title order={4} c="white">Mis entregas / Por despachar</Title></Group>
                        {isLoading ? <Skeleton h={120} radius="lg" />
                            : nEntregar === 0 ? <Paper withBorder radius="lg" p="lg"><Group gap="xs"><IconCircleCheck color="var(--mantine-color-teal-6)" /><Text c="dimmed">No tienes pedidos listos para entregar.</Text></Group></Paper>
                                : data.porEntregar.map((t) => <TarjetaEntrega key={t.id} tarea={t} onEntregar={setPorEntregar} onDespacharCliente={despacharCliente} onGestionarNc={setGestionandoNc} despachandoId={despachandoId} />)}
                    </Stack>
                </SimpleGrid>

                <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="lg" style={{ alignItems: 'start' }}>
                    <Paper withBorder radius="lg" p="md" style={{ boxShadow: 'var(--mm-shadow-card)' }}>
                        <Group justify="space-between" mb="sm"><Title order={4} c="navy.9">Mis pedidos en curso</Title>
                            <Button variant="subtle" size="xs" onClick={() => router.push('/superuser/ventas')}>Ver todos</Button></Group>
                        {isLoading ? <Skeleton h={100} /> : !data?.pedidosEnCurso?.length ? <Text c="dimmed" size="sm">No tienes pedidos al mayor en curso.</Text> : (
                            <Table.ScrollContainer minWidth={380}>
                                <Table verticalSpacing="xs" highlightOnHover>
                                    <Table.Tbody>
                                        {data.pedidosEnCurso.map((p) => (
                                            <Table.Tr key={p.id} style={{ cursor: 'pointer' }} onClick={() => router.push(`/superuser/ventas/${p.id}`)}>
                                                <Table.Td><Text fw={700} size="sm">{p.numero}</Text><Text size="xs" c="dimmed" truncate maw={160}>{p.cliente}</Text></Table.Td>
                                                <Table.Td><Badge variant="light" color={COLOR_ESTADO[p.estado] || 'gray'}>{p.estado}</Badge></Table.Td>
                                                <Table.Td ta="right"><Text size="sm" fw={700}>{fmtUsd(p.total)}</Text></Table.Td>
                                            </Table.Tr>
                                        ))}
                                    </Table.Tbody>
                                </Table>
                            </Table.ScrollContainer>
                        )}
                    </Paper>

                    <Paper withBorder radius="lg" p="md" style={{ boxShadow: 'var(--mm-shadow-card)' }}>
                        <Title order={4} c="navy.9" mb="sm">Firmado recientemente</Title>
                        {isLoading ? <Skeleton h={100} /> : !data?.firmadas?.length ? <Text c="dimmed" size="sm">Aún no has firmado tareas.</Text> : (
                            <Stack gap={8}>
                                {data.firmadas.map((f) => (
                                    <Group key={f.id} justify="space-between" wrap="nowrap" style={{ cursor: 'pointer' }} onClick={() => router.push(`/superuser/ventas/${f.id}`)}>
                                        <Box style={{ minWidth: 0 }}><Text size="sm" fw={700}>{f.numero}</Text><Text size="xs" c="dimmed" truncate>{f.cliente}</Text></Box>
                                        <Stack gap={2} align="flex-end">
                                            {f.empaque && <Badge size="sm" variant="light" color="blue">Empaque · {fmtFechaHora(f.empaque)}</Badge>}
                                            {f.etiquetado && <Badge size="sm" variant="light" color="violet">Etiquetado · {fmtFechaHora(f.etiquetado)}</Badge>}
                                        </Stack>
                                    </Group>
                                ))}
                            </Stack>
                        )}
                    </Paper>
                </SimpleGrid>
                {/* Tareas del día (las suyas; un vendedor no asigna a otros) */}
                <Paper radius="lg" bg="white" style={{ boxShadow: 'var(--mm-shadow-card)' }}><TareasPanel /></Paper>
            </Stack>

            <Modal opened={Boolean(porFirmar)} onClose={() => setPorFirmar(null)} centered title={<Text fw={800}>Confirmar firma</Text>}>
                <Stack gap="md">
                    <Text size="sm">
                        Vas a firmar el <b>{porFirmar?.tipo === 'empaque' ? 'empaque' : 'etiquetado'}</b> del pedido <b>{porFirmar?.tarea?.numero}</b>. Quedará registrado a tu nombre con fecha y hora.
                        {porFirmar?.tipo === 'empaque' && ' Se descontará la mercancía del inventario.'}
                    </Text>
                    <Group justify="flex-end">
                        <Button variant="default" onClick={() => setPorFirmar(null)}>Volver</Button>
                        <Button color="navy.9" loading={firmando} onClick={firmar} leftSection={<IconCircleCheck size={16} />}>Sí, firmar</Button>
                    </Group>
                </Stack>
            </Modal>

            <Modal opened={Boolean(porEntregar)} onClose={() => setPorEntregar(null)} fullScreen={false} size="lg" centered title={<Text fw={800}>Entregar al chofer</Text>} closeOnClickOutside={false}>
                {porEntregar && <EntregaChoferForm key={porEntregar.id} numeroDocumento={porEntregar.numero} empresaInicial={porEntregar.transporte} cargando={entregando} onConfirmar={entregar} />}
            </Modal>

            {gestionandoNc && (
                <GestionNcEmpaqueModal
                    opened={Boolean(gestionandoNc)}
                    onClose={() => setGestionandoNc(null)}
                    ventaId={gestionandoNc.id}
                    numeroDocumento={gestionandoNc.numero}
                    cliente={gestionandoNc.cliente}
                    agencia={gestionandoNc.tipoEntrega === 'pickup' ? 'Retiro en tienda' : gestionandoNc.transporte}
                    ncAfectacion={gestionandoNc.empaqueNc}
                />
            )}

            {consultorAbierto && <ConsultorPrecios opened={consultorAbierto} onClose={() => setConsultorAbierto(false)} />}
            {kardexAbierto && <KardexModal opened={kardexAbierto} onClose={() => setKardexAbierto(false)} />}
            {posAbierto && <PosModal opened={posAbierto} onClose={() => { setPosAbierto(false); queryClient.invalidateQueries({ queryKey: ['vendedor'] }); }} tasaBcv={tasa || 0} />}
        </Box>
    );
}
