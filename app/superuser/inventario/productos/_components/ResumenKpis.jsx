'use client';

import React from 'react';
import { Box, Group, Paper, Progress, SimpleGrid, Skeleton, Stack, Text, ThemeIcon, Tooltip, UnstyledButton } from '@mantine/core';
import { IconAlertTriangle, IconCheck, IconClock, IconCoin, IconPackageOff, IconSitemap } from '@tabler/icons-react';

// Indicadores globales del inventario y barra de avance de la auditoría progresiva (Verde / Rojo / Naranja).
// Los que representan un filtro son botones: un clic filtra la hoja.
export default function ResumenKpis({ resumen, params, setParams, cargando }) {
    const totalEntradas = Number(resumen?.totalEntradas) || 0;
    const auditados = Number(resumen?.auditados) || 0;
    const enFalla = Number(resumen?.enFalla ?? resumen?.agotados) || 0;
    const pendientes = Number(resumen?.pendientes) || 0;
    const revisados = auditados + enFalla;
    const pctAuditados = totalEntradas > 0 ? (auditados / totalEntradas) * 100 : 0;
    const pctFalla = totalEntradas > 0 ? (enFalla / totalEntradas) * 100 : 0;
    const pctPend = totalEntradas > 0 ? (pendientes / totalEntradas) * 100 : 0;
    const pctRevisado = totalEntradas > 0 ? ((revisados / totalEntradas) * 100).toFixed(1) : '0.0';

    const tarjetas = [
        {
            key: 'auditados', label: 'Auditados (verde)', valor: resumen?.auditados,
            icono: IconCheck, color: 'teal',
            activo: params.auditoria === 'auditado',
            filtro: { auditoria: params.auditoria === 'auditado' ? '' : 'auditado', stock: '' },
        },
        {
            key: 'pendientes', label: 'Sin auditar (naranja)', valor: resumen?.pendientes,
            icono: IconClock, color: 'orange',
            activo: params.auditoria === 'pendiente',
            filtro: { auditoria: params.auditoria === 'pendiente' ? '' : 'pendiente', stock: '' },
        },
        {
            key: 'falla', label: 'En falla (rojo · 0)', valor: resumen?.enFalla ?? resumen?.agotados,
            icono: IconPackageOff, color: 'red',
            activo: params.auditoria === 'falla',
            filtro: { auditoria: params.auditoria === 'falla' ? '' : 'falla', stock: '' },
        },
        {
            key: 'bajos', label: 'Bajo el mínimo', valor: resumen?.bajos,
            icono: IconAlertTriangle, color: 'yellow',
            activo: params.stock === 'bajo',
            filtro: { stock: params.stock === 'bajo' ? '' : 'bajo', auditoria: '' },
        },
        { key: 'grupos', label: 'Grupos de equivalencia', valor: resumen?.grupos, icono: IconSitemap, color: 'grape', activo: false },
        { key: 'valor', label: 'Valor del inventario', valor: resumen && `$${resumen.valor.toLocaleString('es-VE', { maximumFractionDigits: 0 })}`, icono: IconCoin, color: 'blue', activo: false },
    ];

    return (
        <Stack gap="xs" mb="sm">
            {totalEntradas > 0 && (
                <Paper withBorder radius="md" p="xs" bg="white">
                    <Group justify="space-between" mb={4} wrap="wrap" gap="xs">
                        <Text size="xs" fw={800} c="navy.9">
                            Avance del inventario: {pctRevisado}% revisado
                            <Text span c="dimmed" fw={500}> ({revisados.toLocaleString('es-VE')} de {totalEntradas.toLocaleString('es-VE')} renglones · {auditados.toLocaleString('es-VE')} verdes + {enFalla.toLocaleString('es-VE')} rojos · {pendientes.toLocaleString('es-VE')} naranjas)</Text>
                        </Text>
                        <Text size="xs" c="dimmed">
                            {Number(resumen?.total || 0).toLocaleString('es-VE')} productos totales
                        </Text>
                    </Group>
                    <Progress.Root size="lg" radius="xl">
                        <Tooltip label={`Auditados (verde): ${auditados}`}>
                            <Progress.Section value={pctAuditados} color="teal.6" />
                        </Tooltip>
                        <Tooltip label={`En falla / stock 0 (rojo): ${enFalla}`}>
                            <Progress.Section value={pctFalla} color="red.6" />
                        </Tooltip>
                        <Tooltip label={`Sin auditar (naranja): ${pendientes}`}>
                            <Progress.Section value={pctPend} color="orange.3" />
                        </Tooltip>
                    </Progress.Root>
                </Paper>
            )}

            <SimpleGrid cols={{ base: 2, sm: 3, lg: 6 }} spacing="xs">
                {tarjetas.map(({ key, label, valor, icono: Icono, color, activo, filtro }) => (
                    <Paper
                        key={key} withBorder radius="md" p="xs" bg="white"
                        component={filtro ? UnstyledButton : 'div'}
                        onClick={filtro ? () => setParams(filtro) : undefined}
                        style={{ borderColor: activo ? `var(--mantine-color-${color}-6)` : undefined, boxShadow: activo ? `0 0 0 2px var(--mantine-color-${color}-2)` : undefined, cursor: filtro ? 'pointer' : 'default' }}
                        aria-pressed={filtro ? activo : undefined}
                    >
                        <Group gap="xs" wrap="nowrap">
                            <ThemeIcon variant="light" color={color} size="lg" radius="md"><Icono size={18} /></ThemeIcon>
                            <Box style={{ minWidth: 0 }}>
                                <Text fz={10} fw={800} c="dimmed" tt="uppercase" lts={0.5} truncate>{label}</Text>
                                {valor === undefined || valor === null
                                    ? <Skeleton h={18} w={50} mt={2} visible={cargando} />
                                    : <Text fw={900} fz="lg" lh={1.1}>{typeof valor === 'number' ? valor.toLocaleString('es-VE') : valor}</Text>}
                            </Box>
                        </Group>
                    </Paper>
                ))}
            </SimpleGrid>
        </Stack>
    );
}
