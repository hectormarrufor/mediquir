// app/superuser/inventario/page.jsx
'use client';

import React, { useState } from 'react';
import dynamic from 'next/dynamic';
import { Badge, Box, Button, Card, Group, Paper, Progress, SimpleGrid, Stack, Text, ThemeIcon, Title, Tooltip } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import {
    IconArrowLeft, IconArrowUpRight, IconBarcode, IconCategory, IconChartBar, IconCheck,
    IconClipboardCheck, IconClipboardList, IconClock, IconLink, IconPackageOff, IconPhotoCheck,
    IconReceipt2, IconSearch, IconTable, IconTags,
} from '@tabler/icons-react';
import { useAuth } from '@/hooks/useAuth';
import { useVolver } from '@/app/helpers/useVolver';
import { useEsTelefono } from '@/app/components/ui/modalMovil';

const ConsultorPrecios = dynamic(() => import('../_components/ConsultorPrecios'), { ssr: false });
const KardexModal = dynamic(() => import('../_components/KardexModal'), { ssr: false });

const SECCIONES = [
    {
        titulo: 'Operación diaria',
        descripcion: 'Lo que más se usa en el día a día del almacén y mostrador.',
        items: [
            { href: '/superuser/inventario/auditar-stock', titulo: 'Fallas y conteo de stock', detalle: 'Marca fallas en 0 (rojo), cuenta productos por grupo y pásalos a verde.', icono: IconClipboardCheck, color: 'orange' },
            { href: '/superuser/inventario/productos', titulo: 'Hoja de productos', detalle: 'Vista simple de stock, precios, costos y creación de productos.', icono: IconTable, color: 'blue' },
            { accion: 'precios', titulo: 'Consultor rápido de precios', detalle: 'Existencia y todos los precios al instante en USD y Bs.', icono: IconTags, color: 'teal' },
        ],
    },
    {
        titulo: 'Catálogo y abastecimiento',
        descripcion: 'Consulta, compras y organización de marcas, grupos y códigos.',
        items: [
            { href: '/superuser/inventario/consulta', titulo: 'Consultar existencias', detalle: 'Busca un producto, mira su stock y reporta fallas al instante.', icono: IconSearch, color: 'cyan' },
            { href: '/superuser/compras', titulo: 'Entradas (compras)', detalle: 'Cada compra registrada suma stock, reactiva fallas y actualiza costos.', icono: IconReceipt2, color: 'grape' },
            { href: '/superuser/inventario/clasificacion', titulo: 'Marcas, categorías y grupos', detalle: 'Organiza grupos de equivalencia y detecta diferencias para B2B.', icono: IconCategory, color: 'violet' },
            { href: '/superuser/inventario/codigos', titulo: 'Códigos de barras', detalle: 'Escanea y guarda el código de cada empaque desde el teléfono.', icono: IconBarcode, color: 'blue' },
        ],
    },
    {
        titulo: 'Reportes y mantenimiento',
        descripcion: 'Historial de movimientos, fichas visuales y auditorías.',
        items: [
            { accion: 'kardex', titulo: 'Kardex de producto', detalle: 'Historial de ventas, compras, devoluciones y auditorías.', icono: IconClipboardList, color: 'indigo' },
            { href: '/superuser/inventario/salidas', titulo: 'Salidas de inventario', detalle: 'Lo que salió por ventas y pedidos, con su estado.', icono: IconArrowUpRight, color: 'red' },
            { href: '/superuser/inventario/auditar', titulo: 'Revisar fotos y empaques', detalle: 'Fotos, precios, presentación, caja y bulto de cada producto.', icono: IconPhotoCheck, color: 'orange' },
            { href: '/superuser/inventario/ventas-por-producto', titulo: 'Ventas por producto', detalle: 'Unidades y dólares vendidos de cada producto en un periodo.', icono: IconChartBar, color: 'green', soloAdmin: true },
            { href: '/superuser/inventario/sin-producto', titulo: 'Ventas sin producto', detalle: 'Renglones escritos a mano: enlázalos a su producto real.', icono: IconLink, color: 'yellow', soloAdmin: true },
        ],
    },
];

export default function InventarioDashboardPage() {
    const router = useRouter();
    const volver = useVolver('/superuser');
    const { isAdmin } = useAuth();
    const telefono = useEsTelefono();
    const [kardexAbierto, setKardexAbierto] = useState(false);
    const [consultorAbierto, setConsultorAbierto] = useState(false);

    const { data: resumen } = useQuery({
        queryKey: ['productos', 'inventario', 'resumen'],
        queryFn: async () => {
            const res = await fetch('/api/inventario/productos/resumen');
            return res.ok ? res.json() : null;
        },
        staleTime: 30_000,
    });

    const totalEntradas = Number(resumen?.totalEntradas) || 0;
    const auditados = Number(resumen?.auditados) || 0;
    const enFalla = Number(resumen?.enFalla ?? resumen?.agotados) || 0;
    const pendientes = Number(resumen?.pendientes) || 0;
    const pctRevisado = totalEntradas > 0 ? (((auditados + enFalla) / totalEntradas) * 100).toFixed(1) : '0.0';

    const abrirOpcion = (o) => {
        if (o.accion === 'kardex') return setKardexAbierto(true);
        if (o.accion === 'precios') return setConsultorAbierto(true);
        if (o.href) router.push(o.href);
    };

    return (
        <Box maw={1040} mx="auto" px={{ base: 'xs', sm: 'md' }} py={{ base: 'xs', sm: 'md' }}>
            <Stack gap="md">
                <Group justify="space-between" align="center" gap="xs" wrap="wrap">
                    <Group gap="xs">
                        <Button variant="subtle" color="gray.3" size={telefono ? 'compact-sm' : 'sm'} leftSection={<IconArrowLeft size={16} />} onClick={volver}>Panel</Button>
                        <Title order={telefono ? 3 : 2} c="white">Inventario</Title>
                    </Group>
                    <Group gap={6}>
                        <Button size="xs" radius="xl" variant="white" color="indigo.8" leftSection={<IconClipboardList size={15} />} onClick={() => setKardexAbierto(true)}>
                            Kardex
                        </Button>
                        <Button size="xs" radius="xl" variant="white" color="teal.8" leftSection={<IconTags size={15} />} onClick={() => setConsultorAbierto(true)}>
                            Precios
                        </Button>
                    </Group>
                </Group>

                {/* Banner de progreso en vivo */}
                {resumen && (
                    <Paper withBorder radius="lg" p={{ base: 'xs', sm: 'sm' }} bg="white" style={{ boxShadow: 'var(--mm-shadow-card)' }}>
                        <Stack gap="xs">
                            <Group justify="space-between" wrap="wrap" gap="xs">
                                <Group gap="xs" wrap="wrap">
                                    <Text size="sm" fw={800} c="navy.9">Progreso del inventario: {pctRevisado}% revisado</Text>
                                    <Badge size="sm" color="teal" variant="light" leftSection={<IconCheck size={12} />}>Verdes: {auditados}</Badge>
                                    <Badge size="sm" color="orange" variant="light" leftSection={<IconClock size={12} />}>Sin auditar: {pendientes}</Badge>
                                    <Badge size="sm" color="red" variant={enFalla > 0 ? 'filled' : 'light'} leftSection={<IconPackageOff size={12} />}>Fallas: {enFalla}</Badge>
                                </Group>
                                <Group gap={6}>
                                    <Button size="xs" color="orange" leftSection={<IconClipboardCheck size={14} />} onClick={() => router.push('/superuser/inventario/auditar-stock')} tt="none">
                                        Reportar / Contar
                                    </Button>
                                    {enFalla > 0 && (
                                        <Button size="xs" color="red" variant="light" onClick={() => router.push('/superuser/inventario/auditar-stock?vista=fallas')} tt="none">
                                            Ver fallas
                                        </Button>
                                    )}
                                </Group>
                            </Group>
                            {totalEntradas > 0 && (
                                <Progress.Root size="md" radius="xl">
                                    <Tooltip label={`Auditados (verde): ${auditados}`}><Progress.Section value={(auditados / totalEntradas) * 100} color="teal.6" /></Tooltip>
                                    <Tooltip label={`En falla (rojo): ${enFalla}`}><Progress.Section value={(enFalla / totalEntradas) * 100} color="red.6" /></Tooltip>
                                    <Tooltip label={`Sin auditar (naranja): ${pendientes}`}><Progress.Section value={(pendientes / totalEntradas) * 100} color="orange.3" /></Tooltip>
                                </Progress.Root>
                            )}
                        </Stack>
                    </Paper>
                )}

                {SECCIONES.map((sec) => {
                    const itemsVisibles = sec.items.filter((o) => !o.soloAdmin || isAdmin);
                    if (!itemsVisibles.length) return null;
                    return (
                        <Box key={sec.titulo}>
                            <Box mb={6} px={2}>
                                <Text fw={800} size="sm" c="white" tt="uppercase" lts={0.6}>{sec.titulo}</Text>
                                <Text size="xs" c="gray.4">{sec.descripcion}</Text>
                            </Box>
                            <SimpleGrid cols={{ base: 2, sm: 2, md: itemsVisibles.length >= 4 ? 4 : 3 }} spacing={{ base: 8, sm: 'sm' }}>
                                {itemsVisibles.map((o) => (
                                    <Card
                                        key={o.href || o.accion}
                                        withBorder
                                        radius={telefono ? 'md' : 'lg'}
                                        p={{ base: 'xs', sm: 'md' }}
                                        style={{ cursor: 'pointer', boxShadow: 'var(--mm-shadow-card)' }}
                                        onClick={() => abrirOpcion(o)}
                                    >
                                        <Stack gap={telefono ? 4 : 6}>
                                            <Group gap={8} wrap="nowrap" align="center">
                                                <ThemeIcon size={telefono ? 30 : 38} radius="md" variant="light" color={o.color} style={{ flexShrink: 0 }}>
                                                    <o.icono size={telefono ? 17 : 21} />
                                                </ThemeIcon>
                                                {telefono && <Text fw={800} size="xs" c="navy.9" lh={1.2} lineClamp={2}>{o.titulo}</Text>}
                                            </Group>
                                            {!telefono && <Text fw={800} size="sm" c="navy.9" lh={1.25}>{o.titulo}</Text>}
                                            <Text fz={telefono ? 11 : 'xs'} c="dimmed" lh={1.3} lineClamp={telefono ? 2 : 3}>{o.detalle}</Text>
                                        </Stack>
                                    </Card>
                                ))}
                            </SimpleGrid>
                        </Box>
                    );
                })}
            </Stack>

            {kardexAbierto && <KardexModal opened={kardexAbierto} onClose={() => setKardexAbierto(false)} />}
            {consultorAbierto && <ConsultorPrecios opened={consultorAbierto} onClose={() => setConsultorAbierto(false)} />}
        </Box>
    );
}
