'use client';

import React, { useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { ActionIcon, Badge, Box, Button, Card, Collapse, Grid, Group, Paper, SimpleGrid, Skeleton, Stack, Text, ThemeIcon, Title, Tooltip, UnstyledButton } from '@mantine/core';
import { LineChart } from '@mantine/charts';
import { useDisclosure, useMediaQuery } from '@mantine/hooks';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { notifications } from '@mantine/notifications';
import { useAuth } from '@/hooks/useAuth';
import ErroresEmpaqueCard from './ErroresEmpaqueCard';
import DeliveryDiferenciasCard from './DeliveryDiferenciasCard';
import UltimasNotificacionesCard from './UltimasNotificacionesCard';
import {
    IconAlertTriangle, IconArrowDownRight, IconArrowRight, IconArrowUpRight, IconBuildingStore, IconCash, IconCheck, IconChevronDown, IconClipboardList, IconClockExclamation, IconPackage,
    IconPrinter, IconTags, IconReceipt, IconReceiptTax, IconSettings, IconShoppingCart, IconTruckDelivery, IconWallet,
} from '@tabler/icons-react';

const ConsultorPrecios = dynamic(() => import('./ConsultorPrecios'), { ssr: false });
const CardexModal = dynamic(() => import('./CardexModal'), { ssr: false });

const usd = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtUsd = (v) => `$${usd.format(Number(v) || 0)}`;
const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const diaCorto = (iso) => DIAS[new Date(`${iso}T12:00:00Z`).getUTCDay()];
const fmtFechaHora = (v) => (v ? new Date(v).toLocaleString('es-VE', { timeZone: 'America/Caracas', dateStyle: 'short', timeStyle: 'short' }) : '—');

async function pedirJson(url) {
    const res = await fetch(url);
    const cuerpo = await res.json().catch(() => null);
    if (!res.ok) throw new Error(cuerpo?.error || 'No se pudo cargar');
    return cuerpo;
}

function Pulso({ icono: Icono, color, titulo, valor, detalle, detalleColor = 'dimmed', detalleBold = false, cambio, href, cargando }) {
    const contenido = (
        <Card withBorder radius="md" p={{ base: 'xs', sm: 'sm' }} h="100%" style={{ boxShadow: 'var(--mm-shadow-card)', transition: 'transform .15s ease' }}
            onMouseEnter={href ? (e) => { e.currentTarget.style.transform = 'translateY(-2px)'; } : undefined} onMouseLeave={href ? (e) => { e.currentTarget.style.transform = 'none'; } : undefined}>
            <Group wrap="nowrap" align="flex-start" gap={{ base: 6, sm: 'sm' }}>
                <ThemeIcon size={38} radius="md" variant="light" color={color} visibleFrom="sm"><Icono size={20} /></ThemeIcon>
                <ThemeIcon size={26} radius="md" variant="light" color={color} hiddenFrom="sm"><Icono size={15} /></ThemeIcon>
                <Box style={{ minWidth: 0 }}>
                    <Text fz={{ base: 9, sm: 11.5 }} c="dimmed" fw={700} tt="uppercase" lineClamp={1}>{titulo}</Text>
                    {cargando ? <Skeleton h={24} w={90} mt={4} /> : <Text fz={{ base: 16, sm: 21 }} fw={800} lh={1.2} c="navy.9">{valor}</Text>}
                    {!cargando && (
                        <Group gap={4} wrap="nowrap">
                            {cambio !== undefined && cambio !== null && (cambio >= 0 ? <IconArrowUpRight size={14} color="var(--mantine-color-teal-6)" /> : <IconArrowDownRight size={14} color="var(--mantine-color-red-6)" />)}
                            {cambio !== undefined && cambio !== null && <Text size="xs" fw={700} c={cambio >= 0 ? 'teal.7' : 'red.7'}>{cambio >= 0 ? '+' : ''}{cambio.toFixed(1)}%</Text>}
                            <Text fz={{ base: 10, sm: 11.5 }} c={detalleColor} fw={detalleBold ? 700 : undefined} lineClamp={1}>{detalle}</Text>
                        </Group>
                    )}
                </Box>
            </Group>
        </Card>
    );
    return href ? <UnstyledButton component={Link} href={href} style={{ display: 'block', height: '100%' }}>{contenido}</UnstyledButton> : contenido;
}

// Panel de inicio del personal: cabecera, pulso del negocio, alertas, módulos y tareas
export default function PanelInicio({ nombre, tasa, onPos, onCompra, onAjustes, modulos, tareas }) {
    const router = useRouter();
    const queryClient = useQueryClient();
    const { isAdmin } = useAuth();
    const [consultorAbierto, setConsultorAbierto] = useState(false);
    const [cardexAbierto, setCardexAbierto] = useState(false);
    const [empaqueAbierto, { toggle: toggleEmpaque }] = useDisclosure(false);
    const [tomandoId, setTomandoId] = useState(null);
    const movil = useMediaQuery('(max-width: 48em)');
    const { data, isLoading } = useQuery({ queryKey: ['dashboard', 'resumen'], queryFn: () => pedirJson('/api/dashboard/resumen'), staleTime: 60_000, refetchInterval: 180_000, refetchOnWindowFocus: false });
    const d = data;
    const listaPorEmpacar = d?.pedidos?.listaPorEmpacar || [];
    const nPorEmpacar = listaPorEmpacar.length;
    const nSinAsignar = listaPorEmpacar.filter((p) => !p.empacadorId).length;

    const tomarEmpaque = async (pedido) => {
        setTomandoId(pedido.id);
        try {
            const res = await fetch(`/api/ventas/${pedido.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ accion: 'TOMAR_EMPAQUE' }),
            });
            const cuerpo = await res.json().catch(() => null);
            if (!res.ok) throw new Error(cuerpo?.error || 'No se pudo tomar el pedido');
            notifications.show({ color: 'teal', title: 'Pedido asignado', message: `Tomaste el pedido ${pedido.numero} para empacar y etiquetar.` });
            queryClient.invalidateQueries({ queryKey: ['dashboard'] });
            router.push(`/superuser/ventas/${pedido.id}/empacar`);
        } catch (e) {
            notifications.show({ color: 'red', title: 'No se pudo tomar el pedido', message: e.message });
            queryClient.invalidateQueries({ queryKey: ['dashboard'] });
        } finally {
            setTomandoId(null);
        }
    };
    const totalPorAprobar = d?.conteos?.porAprobar ?? 0;
    const totalPorImprimir = d?.conteos?.porImprimir ?? 0;

    const atencion = [];
    if (totalPorImprimir > 0) atencion.push({ color: 'orange', icono: IconPrinter, texto: `${totalPorImprimir} documento(s) por imprimir`, detalle: 'Aún sin número de control: se asigna al imprimirlos', href: '/superuser/ventas/por-imprimir' });
    if (totalPorAprobar > 0) atencion.push({ color: 'orange', icono: IconReceipt, texto: `${totalPorAprobar} factura(s) o nota(s) de vendedores por aprobar`, detalle: 'Revísalas, corrígelas y apruébalas para imprimir', href: '/superuser/ventas/por-aprobar' });
    if (d?.porCobrar.vencidas > 0) atencion.push({ color: 'red', icono: IconClockExclamation, texto: `${d.porCobrar.vencidas} cuenta(s) por cobrar vencida(s)`, detalle: fmtUsd(d.porCobrar.montoVencido), href: '/superuser/cxc' });
    if (d?.porPagar.vencidas > 0) atencion.push({ color: 'red', icono: IconClockExclamation, texto: `${d.porPagar.vencidas} cuenta(s) por pagar vencida(s)`, detalle: 'Revisa tus proveedores', href: '/superuser/cxp' });
    if (d?.porPagar.porVencer > 0) atencion.push({ color: 'orange', icono: IconWallet, texto: `${d.porPagar.porVencer} pago(s) a proveedor vencen esta semana`, detalle: 'Próximos 7 días', href: '/superuser/cxp' });
    if (d?.pedidos.sinAsignar > 0) atencion.push({ color: 'blue', icono: IconPackage, texto: `${d.pedidos.sinAsignar} pedido(s) sin empacador asignado`, detalle: 'Asigna quién empaca y etiqueta', href: '/superuser/ventas' });
    if (d?.pedidos.empacadosConNcPendiente > 0) atencion.unshift({ color: 'red', icono: IconAlertTriangle, texto: `${d.pedidos.empacadosConNcPendiente} caja(s) empacada(s) retenida(s) por Nota de Crédito`, detalle: 'Gestiona el ajuste o desarme antes de despachar', href: '/superuser/ventas/despachos' });
    if (d?.alertas?.porVerificar > 0) atencion.unshift({ color: 'red', icono: IconAlertTriangle, texto: `${d.alertas.porVerificar} compra(s) de la tienda con pago por verificar`, detalle: 'Confírmalo en el banco o recházalo', href: '/superuser/ventas' });
    if (d?.alertas?.intentosFallidos > 0) atencion.push({ color: 'orange', icono: IconAlertTriangle, texto: `${d.alertas.intentosFallidos} intento(s) de pago sin coincidencia en 24 h`, detalle: 'Referencias que no existen o montos distintos', href: '/superuser/pagos-recibidos' });
    if (d?.alertas?.enRevision > 0) atencion.push({ color: 'violet', icono: IconPackage, texto: `${d.alertas.enRevision} pedido(s) B2B en revisión de existencias`, detalle: 'Confirma o ajusta las cantidades', href: '/superuser/ventas' });
    if (d?.alertas?.retencionesPorRevisar > 0) atencion.push({ color: 'orange', icono: IconReceiptTax, texto: `${d.alertas.retencionesPorRevisar} comprobante(s) de retención por confirmar`, detalle: 'El cliente ya lo subió', href: '/superuser/ventas' });
    if (d?.alertas?.retencionesPendientes > 0) atencion.push({ color: 'yellow', icono: IconReceiptTax, texto: `${d.alertas.retencionesPendientes} retención(es) de IVA esperan el comprobante del cliente`, detalle: 'Aún no entran al libro de ventas', href: '/superuser/ventas' });
    if (d?.stockBajo.total > 0) atencion.push({ color: 'orange', icono: IconAlertTriangle, texto: `${d.stockBajo.total} producto(s) por debajo del stock mínimo`, detalle: d.stockBajo.top.slice(0, 2).map((p) => p.nombre).join(' · '), href: '/superuser/inventario/productos' });

    return (
        <Box w="100%" px={{ base: 2, sm: 6 }} py={{ base: 4, sm: 6 }}>
            <Stack gap={{ base: 6, sm: 10 }}>
                {/* Cabecera compacta con degradado de marca */}
                <Paper radius="lg" px={{ base: 'xs', sm: 'md' }} py={{ base: 8, sm: 10 }} style={{ background: 'var(--mm-gradient-brand, linear-gradient(90deg,#0B1B3D,#005AAA))', border: '1px solid rgba(255,255,255,.12)', boxShadow: '0 10px 24px rgba(0,0,0,.22)', position: 'relative', overflow: 'hidden' }}>
                    <Box style={{ position: 'absolute', inset: 0, background: 'radial-gradient(600px 220px at 85% -20%, rgba(249,50,0,.35), transparent 70%)', pointerEvents: 'none' }} />
                    <Group justify="space-between" align="center" wrap="wrap" style={{ position: 'relative' }} gap="xs">
                        <Group gap="xs" wrap="wrap" align="center">
                            <Box>
                                <Title order={2} c="white" fz={{ base: 16, sm: 20 }} lh={1.15}>Hola, {nombre || 'equipo'} 👋</Title>
                                <Text fz={{ base: 11, sm: 12 }} c="gray.3" tt="capitalize" lh={1.2}>
                                    {new Date().toLocaleDateString('es-VE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Caracas' })}
                                </Text>
                            </Box>
                            <Badge component={Link} href="/superuser/bcv" size="sm" variant="white" color="teal" leftSection={<IconCash size={13} />} tt="none" style={{ cursor: 'pointer' }}>
                                BCV: {tasa ? `${tasa} Bs.` : 'Cargando…'}
                            </Badge>
                            {onAjustes && (
                                <Tooltip label="Control de accesos">
                                    <ActionIcon size="sm" variant="white" color="gray" radius="xl" onClick={onAjustes}>
                                        <IconSettings size={15} />
                                    </ActionIcon>
                                </Tooltip>
                            )}
                        </Group>
                        <Group gap={6} w={{ base: '100%', md: 'auto' }} wrap="wrap">
                            {isAdmin && <Button component={Link} href={`/superuser/notas/vista-previa${tasa ? `?tasa=${tasa}` : ''}`} size="xs" radius="md" tt="none" variant="white" color="navy.9" leftSection={<IconReceiptTax size={15} />} style={{ flex: '1 1 auto' }}>Vista previa nota</Button>}
                            <Button size="xs" radius="md" tt="none" variant="white" color="teal.8" leftSection={<IconTags size={15} />} onClick={() => setConsultorAbierto(true)} style={{ flex: '1 1 auto' }}>Consultor</Button>
                            <Button size="xs" radius="md" tt="none" variant="white" color="indigo.8" leftSection={<IconClipboardList size={15} />} onClick={() => setCardexAbierto(true)} style={{ flex: '1 1 auto' }}>Cardex</Button>
                            <Button size="xs" radius="md" tt="none" variant="white" color="navy.9" leftSection={<IconReceipt size={15} />} onClick={onCompra} style={{ flex: '1 1 auto' }}>Compra</Button>
                            <Button size="xs" radius="md" tt="none" color="accent.6" leftSection={<IconBuildingStore size={15} />} onClick={onPos} style={{ flex: '1 1 auto' }}>Nueva venta (POS)</Button>
                        </Group>
                    </Group>
                </Paper>

                {/* Ventanita en vivo de las últimas notificaciones */}
                <UltimasNotificacionesCard />

                {/* Pedidos por empacar + Envíos por despachar en una sola fila */}
                {!isLoading && (
                    <SimpleGrid cols={{ base: 1, md: 2 }} spacing={{ base: 6, sm: 10 }} style={{ alignItems: 'start' }}>
                        {nPorEmpacar > 0 ? (
                            <Paper
                                radius="lg"
                                p={0}
                                style={{
                                    overflow: 'hidden',
                                    border: '2px solid rgba(255, 255, 255, 0.4)',
                                    boxShadow: '0 8px 22px rgba(245, 0, 87, 0.24)',
                                }}
                            >
                                <UnstyledButton
                                    onClick={toggleEmpaque}
                                    w="100%"
                                    p={{ base: 'xs', sm: 'sm' }}
                                    style={{
                                        background: 'linear-gradient(135deg, #ff6b00 0%, #f50057 52%, #7c3aed 100%)',
                                        color: 'white',
                                    }}
                                >
                                    <Group justify="space-between" wrap="nowrap" gap="xs">
                                        <Group wrap="nowrap" gap="xs" style={{ minWidth: 0 }}>
                                            <ThemeIcon size={40} radius="md" color="white" variant="white" c="pink.7" style={{ flexShrink: 0 }}>
                                                <IconPackage size={22} />
                                            </ThemeIcon>
                                            <Box style={{ minWidth: 0 }}>
                                                <Group gap={6} wrap="wrap" align="center">
                                                    <Text fw={900} fz={{ base: 'sm', sm: 'md' }} lh={1.2}>
                                                        {nPorEmpacar === 1 ? '1 venta por empacar' : `${nPorEmpacar} ventas por empacar`}
                                                    </Text>
                                                    <Badge size="sm" radius="xl" color="yellow" variant="filled" c="dark.9" fw={900}>
                                                        {nPorEmpacar} POR EMPACAR
                                                    </Badge>
                                                    {nSinAsignar > 0 && (
                                                        <Badge size="xs" radius="xl" color="white" variant="white" c="pink.8" fw={800}>
                                                            {nSinAsignar} libre(s)
                                                        </Badge>
                                                    )}
                                                </Group>
                                                <Text size="xs" c="white" opacity={0.92} mt={2} lineClamp={1}>
                                                    {empaqueAbierto
                                                        ? 'Toca para ocultar la lista'
                                                        : 'Toca para desplegar pedidos pendientes y tomarlos'}
                                                </Text>
                                            </Box>
                                        </Group>
                                        <IconChevronDown
                                            size={20}
                                            style={{
                                                flexShrink: 0,
                                                transform: empaqueAbierto ? 'rotate(180deg)' : 'rotate(0deg)',
                                                transition: 'transform 180ms ease',
                                            }}
                                        />
                                    </Group>
                                </UnstyledButton>

                                <Collapse in={empaqueAbierto}>
                                    <Stack gap="xs" p={{ base: 'xs', sm: 'sm' }} bg="white">
                                        {listaPorEmpacar.map((pedido) => (
                                            <Paper key={pedido.id} withBorder radius="md" p="xs" bg="gray.0">
                                                <Group justify="space-between" align="center" gap="xs" wrap="wrap">
                                                    <Box style={{ minWidth: 0, flex: '1 1 200px' }}>
                                                        <Group gap={5} wrap="wrap">
                                                            <Text fw={800} size="sm" c="navy.9">{pedido.numero}</Text>
                                                            <Badge size="xs" variant="light" color={pedido.tipoEntrega === 'pickup' ? 'teal' : 'violet'}>
                                                                {pedido.tipoEntrega === 'pickup' ? 'Retiro en tienda' : 'Envío / delivery'}
                                                            </Badge>
                                                            <Badge size="xs" variant="outline" color="orange">
                                                                {pedido.renglones} prod. · {pedido.articulos} uds.
                                                            </Badge>
                                                            {pedido.empacador ? (
                                                                <Badge size="xs" variant="filled" color="blue">
                                                                    Empacando: {pedido.empacador}
                                                                </Badge>
                                                            ) : (
                                                                <Badge size="xs" variant="filled" color="pink">
                                                                    Libre
                                                                </Badge>
                                                            )}
                                                            {pedido.modificadoPorNc && (
                                                                <Badge size="xs" variant="filled" color="orange">
                                                                    Ajustado por NC
                                                                </Badge>
                                                            )}
                                                        </Group>
                                                        <Text size="xs" fw={600} c="dark.7" truncate mt={2}>{pedido.cliente}</Text>
                                                        <Text fz={11} c="dimmed">{fmtFechaHora(pedido.fecha)}</Text>
                                                    </Box>
                                                    <Group gap={6} wrap="nowrap">
                                                        <Button
                                                            size="compact-xs"
                                                            variant="default"
                                                            radius="md"
                                                            onClick={() => router.push(`/superuser/ventas/${pedido.id}`)}
                                                        >
                                                            Ver
                                                        </Button>
                                                        {!pedido.empacadorId && (
                                                            <Button
                                                                variant="gradient"
                                                                gradient={{ from: 'orange', to: 'pink', deg: 135 }}
                                                                size="compact-xs"
                                                                radius="md"
                                                                leftSection={<IconPackage size={14} />}
                                                                loading={tomandoId === pedido.id}
                                                                disabled={Boolean(tomandoId) && tomandoId !== pedido.id}
                                                                onClick={() => tomarEmpaque(pedido)}
                                                            >
                                                                Empacar
                                                            </Button>
                                                        )}
                                                    </Group>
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
                                <Group justify="space-between" wrap="nowrap" gap="xs">
                                    <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
                                        <ThemeIcon size={36} radius="md" color="teal" variant="filled" style={{ flexShrink: 0 }}>
                                            <IconPackage size={18} />
                                        </ThemeIcon>
                                        <Box style={{ minWidth: 0 }}>
                                            <Text fw={800} size="sm" c="navy.9" lh={1.2}>Por empacar: 0 pendientes</Text>
                                            <Text size="xs" c="dimmed" lineClamp={1}>Todo al día · Los nuevos pedidos aparecerán aquí.</Text>
                                        </Box>
                                    </Group>
                                    <Badge color="teal" variant="light" size="sm" style={{ flexShrink: 0 }}>Al día</Badge>
                                </Group>
                            </Paper>
                        )}

                        {d?.pedidos?.empacadosPorDespachar > 0 ? (
                            <Paper
                                radius="lg"
                                p={0}
                                style={{
                                    overflow: 'hidden',
                                    border: '2px solid rgba(255, 255, 255, 0.35)',
                                    boxShadow: '0 8px 22px rgba(103, 65, 217, 0.24)',
                                }}
                            >
                                <UnstyledButton
                                    component={Link}
                                    href="/superuser/ventas/despachos"
                                    w="100%"
                                    p={{ base: 'xs', sm: 'sm' }}
                                    style={{
                                        display: 'block',
                                        background: 'linear-gradient(135deg, #4c6ef5 0%, #7950f2 55%, #ae3ec9 100%)',
                                        color: 'white',
                                    }}
                                >
                                    <Group justify="space-between" wrap="nowrap" gap="xs">
                                        <Group wrap="nowrap" gap="xs" style={{ minWidth: 0 }}>
                                            <ThemeIcon size={40} radius="md" color="white" variant="white" c="grape.7" style={{ flexShrink: 0 }}>
                                                <IconTruckDelivery size={22} />
                                            </ThemeIcon>
                                            <Box style={{ minWidth: 0 }}>
                                                <Group gap={6} wrap="wrap" align="center">
                                                    <Text fw={900} fz={{ base: 'sm', sm: 'md' }} lh={1.2}>
                                                        {d.pedidos.empacadosPorDespachar === 1
                                                            ? '1 envío por despachar'
                                                            : `${d.pedidos.empacadosPorDespachar} envíos por despachar`}
                                                    </Text>
                                                    <Badge size="sm" radius="xl" color="yellow" variant="filled" c="dark.9" fw={900}>
                                                        DESPACHOS
                                                    </Badge>
                                                    {d.pedidos.empacadosConNcPendiente > 0 && (
                                                        <Badge size="xs" radius="xl" color="red" variant="filled" fw={900}>
                                                            {d.pedidos.empacadosConNcPendiente} RETENIDO(S) NC
                                                        </Badge>
                                                    )}
                                                </Group>
                                                <Text size="xs" c="white" opacity={0.92} mt={2} lineClamp={1}>
                                                    Ver por agencia, entregar al chofer o imprimir Actas PDF
                                                </Text>
                                            </Box>
                                        </Group>
                                        <Badge size="sm" variant="white" color="grape.8" style={{ flexShrink: 0 }}>Abrir →</Badge>
                                    </Group>
                                </UnstyledButton>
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
                                <UnstyledButton component={Link} href="/superuser/ventas/despachos" w="100%" style={{ display: 'block' }}>
                                    <Group justify="space-between" wrap="nowrap" gap="xs">
                                        <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
                                            <ThemeIcon size={36} radius="md" color="teal" variant="filled" style={{ flexShrink: 0 }}>
                                                <IconTruckDelivery size={18} />
                                            </ThemeIcon>
                                            <Box style={{ minWidth: 0 }}>
                                                <Text fw={800} size="sm" c="navy.9" lh={1.2}>Por despachar: 0 pendientes</Text>
                                                <Text size="xs" c="dimmed" lineClamp={1}>Todo entregado · Toca para ver despachos y actas.</Text>
                                            </Box>
                                        </Group>
                                        <Badge color="teal" variant="light" size="sm" style={{ flexShrink: 0 }}>Al día</Badge>
                                    </Group>
                                </UnstyledButton>
                            </Paper>
                        )}
                    </SimpleGrid>
                )}

                {/* Pulso del negocio */}
                <SimpleGrid cols={{ base: 2, lg: 4 }} spacing={{ base: 6, sm: 8 }}>
                    <Pulso icono={IconCash} color="teal" titulo="Ventas de hoy" cargando={isLoading} valor={fmtUsd(d?.ventas.hoyTotal)} cambio={d?.ventas.cambioVsAyer} detalle={`${d?.ventas.hoyVentas ?? 0} venta(s) · vs ayer`} href="/superuser/ventas" />
                    <Pulso icono={IconReceipt} color="blue" titulo="Ventas del mes" cargando={isLoading} valor={fmtUsd(d?.ventas.mesTotal)} detalle={`${d?.ventas.mesVentas ?? 0} venta(s)`} href="/superuser/ventas" />
                    <Pulso
                        icono={IconWallet}
                        color={d?.porCobrar.vencidas > 0 ? 'red' : 'orange'}
                        titulo="Por cobrar"
                        cargando={isLoading}
                        valor={fmtUsd(d?.porCobrar.total)}
                        detalle={d?.porCobrar.vencidas
                            ? `${d.porCobrar.vencidas} vencida(s)${d?.porCobrar.montoVencido > 0 ? ` · ${fmtUsd(d.porCobrar.montoVencido)}` : ''}`
                            : 'Sin vencidas'}
                        detalleColor={d?.porCobrar.vencidas > 0 ? 'red.7' : 'dimmed'}
                        detalleBold={Boolean(d?.porCobrar.vencidas > 0)}
                        href="/superuser/cxc"
                    />
                    <Pulso icono={IconWallet} color="red" titulo="Por pagar" cargando={isLoading} valor={fmtUsd(d?.porPagar.total)} detalle={d?.porPagar.vencidas ? `${d.porPagar.vencidas} vencida(s)` : 'Sin vencidas'} detalleColor={d?.porPagar.vencidas > 0 ? 'red.7' : 'dimmed'} detalleBold={Boolean(d?.porPagar.vencidas > 0)} href="/superuser/cxp" />
                    <Pulso icono={IconTruckDelivery} color="violet" titulo="Por despachar" cargando={isLoading} valor={d?.pedidos.empacadosPorDespachar ?? d?.pedidos.porDespachar ?? 0} detalle="Despachos por agencia y Actas PDF" href="/superuser/ventas/despachos" />
                    <Pulso icono={IconShoppingCart} color="cyan" titulo="Tienda online hoy" cargando={isLoading} valor={fmtUsd(d?.tienda?.hoyTotal)} detalle={`${d?.tienda?.hoyCompras ?? 0} compra(s) · ${d?.tienda?.recibosMes ?? 0} recibo(s) sin factura en el mes`} href="/superuser/ventas" />
                    <Pulso icono={IconReceiptTax} color="grape" titulo="IVA facturado del mes" cargando={isLoading} valor={fmtUsd(d?.ivaMes)} detalle="Solo facturas, por fecha de emisión" href="/superuser/finanzas" />
                    <Pulso icono={IconAlertTriangle} color="yellow" titulo="Stock bajo" cargando={isLoading} valor={d?.stockBajo.total ?? 0} detalle={`${d?.stockBajo.agotados ?? 0} agotado(s)`} href="/superuser/inventario/productos" />
                </SimpleGrid>

                <Grid gutter={{ base: 6, lg: 'lg' }}>
                    <Grid.Col span={{ base: 12, lg: 7 }}>
                        <Paper withBorder radius="lg" p={{ base: 'xs', sm: 'md' }} h="100%" style={{ boxShadow: 'var(--mm-shadow-card)' }}>
                            <Group justify="space-between" mb="xs"><Title order={5} c="navy.9">Ventas de los últimos 7 días (USD)</Title>
                                <Button component={Link} href="/superuser/finanzas" variant="subtle" size="xs" rightSection={<IconArrowRight size={14} />}>Balance</Button></Group>
                            {isLoading ? <Skeleton h={movil ? 140 : 210} /> : (
                                <LineChart h={movil ? 140 : 210} data={(d?.serie || []).map((s) => ({ dia: diaCorto(s.dia), Ventas: Number(s.total.toFixed(2)) }))} dataKey="dia" series={[{ name: 'Ventas', color: 'brand.6' }]}
                                    curveType="monotone" withDots valueFormatter={(v) => fmtUsd(v)} tickLine="none" gridAxis="xy" />
                            )}
                        </Paper>
                    </Grid.Col>
                    <Grid.Col span={{ base: 12, lg: 5 }}>
                        <Paper withBorder radius="lg" p={{ base: 'xs', sm: 'md' }} h="100%" style={{ boxShadow: 'var(--mm-shadow-card)' }}>
                            <Title order={5} c="navy.9" mb="xs">Necesita tu atención</Title>
                            {isLoading ? <Skeleton h={190} /> : !atencion.length ? (
                                <Group gap="xs" py="lg" justify="center"><IconCheck color="var(--mantine-color-teal-6)" /><Text c="dimmed" size="sm">Todo en orden por ahora.</Text></Group>
                            ) : (
                                <Stack gap={8}>
                                    {atencion.map((a) => (
                                        <UnstyledButton key={a.texto} component={Link} href={a.href}>
                                            <Paper withBorder radius="md" p="xs" style={{ borderLeft: `4px solid var(--mantine-color-${a.color}-6)` }}>
                                                <Group wrap="nowrap" gap="sm">
                                                    <ThemeIcon variant="light" color={a.color} size={30} radius="md"><a.icono size={16} /></ThemeIcon>
                                                    <Box style={{ minWidth: 0, flex: 1 }}><Text size="sm" fw={700} lineClamp={1}>{a.texto}</Text><Text size="xs" c="dimmed" lineClamp={1}>{a.detalle}</Text></Box>
                                                    <IconArrowRight size={16} color="var(--mantine-color-gray-5)" />
                                                </Group>
                                            </Paper>
                                        </UnstyledButton>
                                    ))}
                                </Stack>
                            )}
                        </Paper>
                    </Grid.Col>
                </Grid>

                {/* Quién se equivoca más al empacar (solo administradores) */}
                {isAdmin && <ErroresEmpaqueCard />}

                {/* Diferencias acumuladas entre el delivery cobrado y el real (solo administradores) */}
                {isAdmin && <DeliveryDiferenciasCard datos={d?.delivery} cargando={isLoading} />}

                {/* Módulos */}
                <Box>
                    <Title order={6} mb="xs" c="gray.5" tt="uppercase" fz={11} lts={1.5}>Módulos</Title>
                    <SimpleGrid cols={{ base: 2, md: 3, xl: 4 }} spacing={{ base: 6, sm: 'md' }}>
                        {modulos.map((m) => (
                            <UnstyledButton key={m.href} component={Link} href={m.href} style={{ display: 'block', height: '100%' }}>
                                <Card withBorder radius="lg" p={{ base: 'xs', sm: 'md' }} h="100%" style={{ boxShadow: 'var(--mm-shadow-card)', transition: 'transform .15s ease, box-shadow .15s ease' }}
                                    onMouseEnter={(e) => { e.currentTarget.style.transform = 'translateY(-3px)'; }} onMouseLeave={(e) => { e.currentTarget.style.transform = 'none'; }}>
                                    <Group wrap="nowrap" align="center">
                                        <ThemeIcon size={48} radius="xl" variant="light" color={m.color} visibleFrom="sm"><m.icon size={26} stroke={1.5} /></ThemeIcon>
                                        <ThemeIcon size={30} radius="xl" variant="light" color={m.color} hiddenFrom="sm"><m.icon size={17} stroke={1.5} /></ThemeIcon>
                                        <Box style={{ minWidth: 0, flex: 1 }}>
                                            <Text fw={800} c="navy.9" lh={1.2} lineClamp={2} fz={{ base: 12, sm: 16 }}>{m.title}</Text>
                                            <Text size="xs" c="dimmed" lineClamp={2} visibleFrom="sm">{m.description}</Text>
                                        </Box>
                                        <IconArrowRight size={18} color="var(--mantine-color-gray-5)" style={{ display: movil ? 'none' : undefined }} />
                                    </Group>
                                </Card>
                            </UnstyledButton>
                        ))}
                    </SimpleGrid>
                </Box>

                {tareas && (
                    <Box>
                        <Title order={6} mb="xs" c="gray.6" tt="uppercase" fz={11} lts={1.5}>Centro de tareas</Title>
                        <Paper radius="lg" bg="white" style={{ boxShadow: 'var(--mm-shadow-card)' }}>{tareas}</Paper>
                    </Box>
                )}
            </Stack>
            {consultorAbierto && <ConsultorPrecios opened={consultorAbierto} onClose={() => setConsultorAbierto(false)} />}
            {cardexAbierto && <CardexModal opened={cardexAbierto} onClose={() => setCardexAbierto(false)} />}
        </Box>
    );
}
