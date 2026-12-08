'use client';

import React, { useMemo, useState } from 'react';
import {
    ActionIcon, Alert, Badge, Box, Button, CloseButton, Group, Paper,
    SimpleGrid, Stack, Text, TextInput, ThemeIcon, Tooltip,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import {
    IconAlertTriangle, IconCheck, IconCircleCheck, IconCurrencyDollar, IconExternalLink, IconFilePlus, IconSearch,
} from '@tabler/icons-react';
import { useRouter } from 'next/navigation';
import { EstadoVacio, Esqueleto } from './Piezas';
import { bolivares, dolares, fmtFecha, sinAcentos } from './utilidades';
import DiferencialCambiarioModal from '../../ventas/_components/DiferencialCambiarioModal';

export default function DiferencialesPendientes() {
    const router = useRouter();
    const queryClient = useQueryClient();
    const [filtro, setFiltro] = useState('');
    const [facturaNd, setFacturaNd] = useState(null);

    const { data, isLoading, error, refetch } = useQuery({
        queryKey: ['cxc-diferenciales'],
        queryFn: async () => {
            const r = await fetch('/api/finanzas/cxc/diferenciales');
            const j = await r.json();
            if (!r.ok) throw new Error(j.error || 'No se pudo cargar');
            return j;
        },
    });

    const marcarPagado = useMutation({
        mutationFn: async (ventaId) => {
            const r = await fetch('/api/finanzas/cxc/diferenciales', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ventaId, pendiente: false }),
            });
            const j = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(j.error || 'No se pudo actualizar');
            return j;
        },
        onSuccess: () => {
            notifications.show({ color: 'teal', title: 'Diferencial cerrado', message: 'La factura salió de la lista de diferenciales pendientes.' });
            queryClient.invalidateQueries({ queryKey: ['cxc-diferenciales'] });
        },
        onError: (e) => notifications.show({ color: 'red', title: 'Error', message: e.message }),
    });

    const items = useMemo(() => data?.items || [], [data]);
    const tasaHoy = Number(data?.tasaHoy) || 0;
    const q = sinAcentos(filtro.trim());
    const filtrados = useMemo(() => (
        !q ? items : items.filter((r) => [r.documento, r.cliente, r.rif].some((x) => sinAcentos(x).includes(q)))
    ), [items, q]);

    if (isLoading) return <Esqueleto indicadores={3} filas={4} />;
    if (error) return <Alert color="red" icon={<IconAlertTriangle size={18} />}>{error.message}</Alert>;

    const totalBs = filtrados.reduce((a, r) => a + (Number(r.diferencialBsEst) || 0), 0);
    const totalUsd = filtrados.reduce((a, r) => a + (Number(r.diferencialUsdEst) || 0), 0);

    return (
        <Stack gap="sm">
            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="xs">
                <Paper withBorder p="sm" radius="md" bg="white">
                    <Text size="xs" fw={700} tt="uppercase" c="dimmed">Facturas pendientes</Text>
                    <Text fz={22} fw={800} c="indigo.8" style={{ fontVariantNumeric: 'tabular-nums' }}>{filtrados.length}</Text>
                </Paper>
                <Paper withBorder p="sm" radius="md" bg="white">
                    <Text size="xs" fw={700} tt="uppercase" c="dimmed">Diferencial estimado</Text>
                    <Group gap={8} align="baseline">
                        <Text fz={20} fw={800} c="navy.9" style={{ fontVariantNumeric: 'tabular-nums' }}>{bolivares(totalBs)}</Text>
                        <Text size="xs" fw={700} c="dimmed">({dolares(totalUsd)})</Text>
                    </Group>
                </Paper>
                <Paper withBorder p="sm" radius="md" bg="white">
                    <Text size="xs" fw={700} tt="uppercase" c="dimmed">Tasa BCV vigente</Text>
                    <Text fz={22} fw={800} c="teal.8" style={{ fontVariantNumeric: 'tabular-nums' }}>{tasaHoy > 0 ? `Bs ${tasaHoy.toFixed(2)}` : '—'}</Text>
                </Paper>
            </SimpleGrid>

            {items.length > 3 && (
                <Paper withBorder px="sm" py={6} radius="md" bg="white">
                    <TextInput
                        size="xs"
                        placeholder="Filtrar por factura, cliente o RIF…"
                        leftSection={<IconSearch size={14} />}
                        value={filtro}
                        onChange={(e) => setFiltro(e.currentTarget.value)}
                        rightSection={filtro ? <CloseButton size="xs" onClick={() => setFiltro('')} aria-label="Limpiar filtro" /> : null}
                    />
                </Paper>
            )}

            <Paper withBorder radius="md" p="sm" bg="white">
                <Group justify="space-between" mb={6} wrap="wrap" gap="xs">
                    <Group gap="xs">
                        <ThemeIcon size={28} radius="md" color="indigo" variant="light"><IconCurrencyDollar size={16} /></ThemeIcon>
                        <Text fw={800} size="sm" c="navy.9">Facturas pendientes de pago de diferencial cambiario ({filtrados.length})</Text>
                    </Group>
                </Group>
                <Text size="xs" c="dimmed" mb="xs">
                    Facturas pagadas a una tasa anterior donde quedó pendiente cobrar el diferencial cambiario. Puedes emitir su Nota de Débito o marcarla como pagada cuando se cancele.
                </Text>

                {!filtrados.length ? (
                    <EstadoVacio
                        icono={IconCircleCheck}
                        color="teal"
                        titulo={q ? 'Sin coincidencias' : 'No hay facturas pendientes de diferencial cambiario'}
                        descripcion={q ? 'Prueba otro término de búsqueda.' : 'Cuando marques una factura al registrar un abono, aparecerá aquí.'}
                    />
                ) : (
                    <Stack gap={6}>
                        {filtrados.map((r) => (
                            <Paper key={r.ventaId} withBorder px="sm" py="xs" radius="md" bg="gray.0">
                                <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                                    <Box style={{ minWidth: 220, flex: 1 }}>
                                        <Group gap={6} wrap="wrap" align="center">
                                            <Text fw={800} size="sm" c="navy.9">{r.documento}</Text>
                                            <Text fw={700} size="xs" c="dark.6">{r.cliente}</Text>
                                            {r.rif && <Text size="xs" c="dimmed">{r.rif}</Text>}
                                            <Badge size="xs" variant="light" color={r.dias >= 7 ? 'red' : 'indigo'}>{r.dias}d</Badge>
                                            {r.notasDiferencial?.map((n) => (
                                                <Badge key={n.id} size="xs" color="teal" variant="light">
                                                    {n.numeroDocumento} · {bolivares(n.totalFinal)}
                                                </Badge>
                                            ))}
                                        </Group>
                                        <Text size="xs" c="dimmed" mt={2}>
                                            Emisión: {fmtFecha(r.fecha)} · Tasa factura: <b>Bs {r.tasaFactura.toFixed(2)}</b> → Hoy: <b>Bs {tasaHoy.toFixed(2)}</b> · Total fact.: {dolares(r.totalUsd)}
                                        </Text>
                                    </Box>

                                    <Group gap="xs" align="center" wrap="wrap">
                                        <Box ta="right" mr={4}>
                                            <Text fw={800} size="sm" c="indigo.8" style={{ fontVariantNumeric: 'tabular-nums' }}>
                                                {r.diferencialBsEst > 0 ? bolivares(r.diferencialBsEst) : 'Sin dif. a favor'}
                                            </Text>
                                            {r.diferencialUsdEst > 0 && (
                                                <Text size="xs" c="dimmed" style={{ fontVariantNumeric: 'tabular-nums' }}>≈ {dolares(r.diferencialUsdEst)}</Text>
                                            )}
                                        </Box>

                                        <Tooltip label="Ver factura">
                                            <ActionIcon variant="subtle" color="navy.9" onClick={() => router.push(`/superuser/ventas/${r.ventaId}`)} aria-label={`Ver ${r.documento}`}>
                                                <IconExternalLink size={16} />
                                            </ActionIcon>
                                        </Tooltip>
                                        <Button
                                            size="compact-xs"
                                            color="indigo"
                                            variant="light"
                                            leftSection={<IconFilePlus size={14} />}
                                            onClick={() => setFacturaNd({ id: r.ventaId, numeroDocumento: r.documento })}
                                        >
                                            Generar N/D
                                        </Button>
                                        <Button
                                            size="compact-xs"
                                            color="teal"
                                            variant="filled"
                                            leftSection={<IconCheck size={14} />}
                                            loading={marcarPagado.isPending}
                                            onClick={() => marcarPagado.mutate(r.ventaId)}
                                        >
                                            Marcar pagado
                                        </Button>
                                    </Group>
                                </Group>
                            </Paper>
                        ))}
                    </Stack>
                )}
            </Paper>

            {facturaNd && (
                <DiferencialCambiarioModal
                    opened
                    factura={facturaNd}
                    onEmitida={() => {
                        refetch();
                        queryClient.invalidateQueries({ queryKey: ['cxc-libro'] });
                    }}
                    onClose={() => setFacturaNd(null)}
                />
            )}
        </Stack>
    );
}
