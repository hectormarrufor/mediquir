'use client';

import React, { useState } from 'react';
import { Badge, Button, Card, Group, Stack, Text, Title } from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconFileDiff } from '@tabler/icons-react';
import NotaCompraModal from '../NotaCompraModal';
import NotaAcciones from '@/app/superuser/ventas/_components/NotaAcciones';

const nf = (v) => new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v) || 0);
const fmtFecha = (v) => (v ? `${String(v).slice(8, 10)}/${String(v).slice(5, 7)}/${String(v).slice(0, 4)}` : '');

// Notas de crédito y de débito emitidas por el proveedor sobre una factura de compra
export default function NotasCompraCard({ compra, onCambio }) {
    const queryClient = useQueryClient();
    const [tipoModal, setTipoModal] = useState(null); // 'CREDITO' | 'DEBITO'

    const { data, refetch } = useQuery({
        queryKey: ['notas-compra', compra?.id],
        enabled: Boolean(compra?.id) && compra?.tipoDocumento === 'FACTURA',
        queryFn: async () => {
            const res = await fetch(`/api/compras/${compra.id}/notas`);
            return res.ok ? res.json() : null;
        },
    });

    if (!compra || compra.tipoDocumento !== 'FACTURA') return null;

    const simbolo = compra.moneda === 'BS' ? 'Bs' : '$';
    const notas = data?.notas || [];
    const refrescar = () => {
        refetch();
        queryClient.invalidateQueries({ queryKey: ['notas-compra', compra.id] });
        queryClient.invalidateQueries({ queryKey: ['notas'] });
        onCambio?.();
    };

    return (
        <Card withBorder radius="lg" p="md" bg="white" mb="md">
            <Group gap={6} mb="xs">
                <IconFileDiff size={18} color="var(--mantine-color-grape-7)" />
                <Title order={5} c="navy.9">Notas de crédito y débito</Title>
            </Group>
            <Group gap="xs" mb="sm" grow>
                <Button size="xs" variant="light" color="red" onClick={() => setTipoModal('CREDITO')}>Nota de crédito</Button>
                <Button size="xs" variant="light" color="blue" onClick={() => setTipoModal('DEBITO')}>Nota de débito</Button>
            </Group>

            {!notas.length ? (
                <Text size="xs" c="dimmed">Esta factura no tiene notas registradas.</Text>
            ) : (
                <Stack gap={8}>
                    {notas.map((n) => (
                        <Group key={n.id} justify="space-between" wrap="nowrap" align="flex-start">
                            <div style={{ minWidth: 0 }}>
                                <Group gap={6}>
                                    <Text size="sm" fw={700}>{n.numeroDocumento}</Text>
                                    <Badge size="xs" color={n.tipo === 'CREDITO' ? 'red' : 'blue'} variant="light">
                                        {n.tipo === 'CREDITO' ? 'Crédito' : 'Débito'}
                                    </Badge>
                                    {n.estado === 'ANULADA' && <Badge size="xs" color="gray">Anulada</Badge>}
                                </Group>
                                <Text size="xs" c="dimmed" lineClamp={2}>
                                    {fmtFecha(n.fecha)}{n.numeroControl ? ` · Control ${n.numeroControl}` : ''} · {n.motivo}
                                </Text>
                                {Number(n.saldoAFavorUsd) > 0.005 && n.estado === 'EMITIDA' && (
                                    <Text size="xs" c="teal.8">Saldo a favor con el proveedor: ${nf(n.saldoAFavorUsd)}</Text>
                                )}
                            </div>
                            <Group gap={4} wrap="nowrap">
                                <Text
                                    size="sm"
                                    fw={800}
                                    c={n.tipo === 'CREDITO' ? 'red.7' : 'blue.7'}
                                    style={{ whiteSpace: 'nowrap', textDecoration: n.estado === 'ANULADA' ? 'line-through' : undefined }}
                                >
                                    {n.tipo === 'CREDITO' ? '−' : '+'}{simbolo}{nf(n.totalFinal)}
                                </Text>
                                <NotaAcciones nota={n} onCambio={refrescar} />
                            </Group>
                        </Group>
                    ))}
                </Stack>
            )}

            {tipoModal && (
                <NotaCompraModal
                    opened
                    onClose={() => setTipoModal(null)}
                    compra={compra}
                    tipoInicial={tipoModal}
                    onRegistrada={refrescar}
                />
            )}
        </Card>
    );
}
