'use client';

import React from 'react';
import { Badge, Group, Paper, Progress, Skeleton, Stack, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { IconAlertTriangle, IconCheck, IconClock, IconCoin, IconPackageOff, IconSitemap } from '@tabler/icons-react';

// Indicadores globales compactos + barra de avance de la auditoría progresiva (Verde / Rojo / Naranja).
// Los estados son botones de filtro de 1 clic para mantener la tabla visible sin hacer scroll.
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

    const pills = [
        {
            key: 'auditados', label: 'Verdes', valor: resumen?.auditados,
            icono: IconCheck, color: 'teal',
            activo: params.auditoria === 'auditado',
            filtro: { auditoria: params.auditoria === 'auditado' ? '' : 'auditado', stock: '' },
        },
        {
            key: 'pendientes', label: 'Sin auditar', valor: resumen?.pendientes,
            icono: IconClock, color: 'orange',
            activo: params.auditoria === 'pendiente',
            filtro: { auditoria: params.auditoria === 'pendiente' ? '' : 'pendiente', stock: '' },
        },
        {
            key: 'falla', label: 'En falla', valor: resumen?.enFalla ?? resumen?.agotados,
            icono: IconPackageOff, color: 'red',
            activo: params.auditoria === 'falla',
            filtro: { auditoria: params.auditoria === 'falla' ? '' : 'falla', stock: '' },
        },
        {
            key: 'bajos', label: 'Bajo mínimo', valor: resumen?.bajos,
            icono: IconAlertTriangle, color: 'yellow',
            activo: params.stock === 'bajo',
            filtro: { stock: params.stock === 'bajo' ? '' : 'bajo', auditoria: '' },
        },
    ];

    return (
        <Paper withBorder radius="md" p="xs" mb="xs" bg="white">
            <Stack gap={6}>
                <Group justify="space-between" wrap="wrap" gap="xs">
                    <Text size="xs" fw={800} c="navy.9">
                        Avance: {pctRevisado}% revisado
                        <Text span c="dimmed" fw={500}> ({revisados.toLocaleString('es-VE')} / {totalEntradas.toLocaleString('es-VE')} renglones · {Number(resumen?.total || 0).toLocaleString('es-VE')} productos)</Text>
                    </Text>
                    <Group gap={6} wrap="wrap">
                        <Badge size="sm" variant="light" color="grape" leftSection={<IconSitemap size={12} />} tt="none">
                            Grupos: {resumen?.grupos ?? '—'}
                        </Badge>
                        {resumen?.valor !== undefined && (
                            <Badge size="sm" variant="light" color="blue" leftSection={<IconCoin size={12} />} tt="none">
                                ${resumen.valor.toLocaleString('es-VE', { maximumFractionDigits: 0 })}
                            </Badge>
                        )}
                    </Group>
                </Group>

                {totalEntradas > 0 && (
                    <Progress.Root size="md" radius="xl">
                        <Tooltip label={`Auditados (verde): ${auditados}`}><Progress.Section value={pctAuditados} color="teal.6" /></Tooltip>
                        <Tooltip label={`En falla / stock 0 (rojo): ${enFalla}`}><Progress.Section value={pctFalla} color="red.6" /></Tooltip>
                        <Tooltip label={`Sin auditar (naranja): ${pendientes}`}><Progress.Section value={pctPend} color="orange.3" /></Tooltip>
                    </Progress.Root>
                )}

                <Group gap={6} wrap="wrap">
                    {pills.map(({ key, label, valor, icono: Icono, color, activo, filtro }) => (
                        <UnstyledButton
                            key={key}
                            onClick={() => setParams(filtro)}
                            aria-pressed={activo}
                            style={{ cursor: 'pointer' }}
                        >
                            <Badge
                                size="md"
                                radius="xl"
                                color={color}
                                variant={activo ? 'filled' : 'light'}
                                leftSection={<Icono size={13} />}
                                tt="none"
                                style={{ border: activo ? `1px solid var(--mantine-color-${color}-7)` : `1px solid var(--mantine-color-${color}-3)` }}
                            >
                                {label}: {valor === undefined || valor === null
                                    ? (cargando ? '…' : '—')
                                    : <>{typeof valor === 'number' ? valor.toLocaleString('es-VE') : valor}</>}
                            </Badge>
                        </UnstyledButton>
                    ))}
                    {!resumen && cargando && <Skeleton h={20} w={120} radius="xl" />}
                </Group>
            </Stack>
        </Paper>
    );
}
