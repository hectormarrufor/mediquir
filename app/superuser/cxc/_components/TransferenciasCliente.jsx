'use client';

import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
    ActionIcon, Alert, Badge, Box, Button, CloseButton, Collapse, Divider, Group,
    Paper, Select, SimpleGrid, Stack, Table, Text, TextInput, ThemeIcon, Tooltip, UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
    IconAlertTriangle, IconArrowsExchange, IconBuildingBank, IconCash, IconChevronDown, IconChevronRight,
    IconCircleCheck, IconClockHour4, IconDiscount, IconExternalLink, IconPrinter, IconReceipt, IconRefresh,
    IconSearch, IconSettings, IconUserDollar,
} from '@tabler/icons-react';
import { useRouter } from 'next/navigation';
import { Esqueleto, EstadoVacio, Kpi } from './Piezas';
import CuentasDestinoModal from './CuentasDestinoModal';
import { bolivares, dolares, enviar, fmtFechaLarga, pedir, r2, sinAcentos, useEsTelefono } from './utilidades';

const SIN_CUENTA_KEY = '__SIN_CUENTA__';

function BadgeComision({ comision }) {
    if (!comision || comision.modo === 'SIN_VENDEDOR') {
        return <Badge size="xs" variant="light" color="gray">Sin vendedor externo</Badge>;
    }
    if (comision.modo === 'DESCUENTO_SIN_DINERO') {
        return <Badge size="xs" variant="light" color="violet">$0.00 (solo descuento)</Badge>;
    }
    if (comision.estado === 'PAGADA') {
        return (
            <Badge size="xs" variant="filled" color="teal">
                Pagada · {dolares(comision.totalUsd)}
            </Badge>
        );
    }
    if (comision.estado === 'POR_PAGAR') {
        return (
            <Badge size="xs" variant="filled" color="yellow" c="dark">
                Por pagar · {dolares(comision.porPagarUsd)}
            </Badge>
        );
    }
    if (comision.estado === 'PARCIAL') {
        return (
            <Badge size="xs" variant="light" color="orange">
                Parcial · {dolares(comision.porPagarUsd)} pend.
            </Badge>
        );
    }
    return (
        <Badge size="xs" variant="light" color="gray">
            En espera ({dolares(comision.esperadaUsd ?? 0)} al saldar)
        </Badge>
    );
}

function TextoModoComision({ comision }) {
    if (!comision || comision.modo === 'SIN_VENDEDOR') {
        return <Text fz={11} c="dimmed">Este cliente no tiene vendedor externo asignado</Text>;
    }
    const baseLabel = `${comision.vendedorNombre || 'Vendedor'} (${comision.porcentaje || 0}%)`;
    if (comision.modo === 'DESCUENTO_SIN_DINERO') {
        return (
            <Text fz={11} c="violet.8">
                {baseLabel} · Saldada por descuento (no genera comisión)
            </Text>
        );
    }
    if (comision.modo === 'ABONO') {
        const cant = comision.lineas?.length || 1;
        return (
            <Text fz={11} c="#475569">
                {baseLabel} · Generada en {cant === 1 ? 'su abono' : `${cant} abonos`} (solo dinero cobrado)
            </Text>
        );
    }
    if (comision.modo === 'FACTURA_SALDADA') {
        return (
            <Text fz={11} c="#475569">
                {baseLabel} · Liberada al saldar la factura completa
            </Text>
        );
    }
    return (
        <Text fz={11} c="dimmed">
            {baseLabel} · {comision.lineas?.[0]?.observacion || 'Pendiente de cobro completo'}
        </Text>
    );
}

function TarjetaTransferencia({ t, expandirInicial, mostrarCliente, compacto, onAbrirVenta, onAbrirCliente, onGenerarRecibo }) {
    const [abierta, setAbierta] = useState(expandirInicial);
    const [generandoRecibo, setGenerandoRecibo] = useState(false);
    const telefono = useEsTelefono();

    const colorComision = t.comisionPorPagarUsd > 0
        ? 'yellow'
        : t.comisionPagadaUsd > 0
            ? 'teal'
            : 'gray';

    const emitirRecibo = async () => {
        if (!t.abonoIds?.length) return;
        setGenerandoRecibo(true);
        try {
            await onGenerarRecibo(t.abonoIds);
        } finally {
            setGenerandoRecibo(false);
        }
    };

    return (
        <Paper
            withBorder
            radius="md"
            bg="white"
            style={{
                overflow: 'hidden',
                borderColor: t.comisionPorPagarUsd > 0 ? '#ecd77a' : '#d5dbe5',
                contentVisibility: 'auto',
                containIntrinsicSize: '1px 96px',
            }}
        >
            <UnstyledButton
                onClick={() => setAbierta((v) => !v)}
                w="100%"
                p={compacto ? 'xs' : 'sm'}
                style={{
                    background: abierta ? '#f8fafc' : '#fff',
                    borderBottom: abierta ? '1px solid #e2e8f0' : 'none',
                    textAlign: 'left',
                }}
            >
                <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
                    <Group gap={8} align="flex-start" wrap="nowrap" style={{ flex: '1 1 300px', minWidth: 0 }}>
                        <ThemeIcon size={28} radius="md" variant="light" color="navy" mt={2} style={{ flexShrink: 0 }}>
                            {abierta ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
                        </ThemeIcon>
                        <Box style={{ minWidth: 0, flex: 1 }}>
                            <Group gap={6} wrap="wrap" align="center">
                                {t.banco ? (
                                    <Badge size="sm" variant="filled" color="indigo" leftSection={<IconBuildingBank size={12} />}>
                                        {t.banco}
                                    </Badge>
                                ) : (
                                    <Badge size="sm" variant="light" color="gray" leftSection={<IconBuildingBank size={12} />}>
                                        Sin cuenta asignada
                                    </Badge>
                                )}
                                <Badge size="sm" variant="light" color="navy">
                                    {t.metodoPago || 'Pago'}
                                </Badge>
                                <Badge size="sm" variant="outline" color={t.referencia ? 'blue' : 'gray'}>
                                    {t.referencia ? `Ref. ${t.referencia}` : 'Sin referencia'}
                                </Badge>
                                <Text fz={12} fw={700} c="#475569">
                                    {fmtFechaLarga(t.fechaPago)}
                                </Text>
                                <Badge size="xs" variant="light" color={t.facturasConSaldo === 0 ? 'teal' : 'orange'}>
                                    {t.cantidadFacturas === 1
                                        ? (t.facturasSaldadas === 1 ? '1 factura saldada' : '1 factura con saldo')
                                        : `${t.cantidadFacturas} facturas (${t.facturasSaldadas} saldadas)`}
                                </Badge>
                                {t.descuentoTotalUsd > 0 && (
                                    <Badge size="xs" variant="filled" color="violet" leftSection={<IconDiscount size={11} />}>
                                        Desc. −{dolares(t.descuentoTotalUsd)}
                                    </Badge>
                                )}
                            </Group>

                            <Group gap={8} wrap="wrap" mt={4} align="center">
                                {mostrarCliente && (
                                    <Text fz={13} fw={800} c="navy.9" truncate="end">
                                        {t.clienteNombre}
                                    </Text>
                                )}
                                {t.vendedorNombre && (
                                    <Group gap={4} wrap="nowrap">
                                        <IconUserDollar size={13} color="#5c6675" />
                                        <Text fz={11.5} fw={600} c="#5c6675">
                                            {t.vendedorNombre} ({t.vendedorPorcentaje ?? 0}%)
                                        </Text>
                                    </Group>
                                )}
                                {t.recibos?.length > 0 && (
                                    <Group gap={4} wrap="nowrap">
                                        <IconReceipt size={13} color="#3b5bdb" />
                                        <Text fz={11.5} fw={600} c="indigo.7">
                                            {t.recibos.map((r) => `Recibo #${r.numero}`).join(', ')}
                                        </Text>
                                    </Group>
                                )}
                            </Group>
                        </Box>
                    </Group>

                    <Group gap="md" align="center" wrap="wrap" justify="flex-end">
                        <Box ta="right">
                            <Text fz={16} fw={900} c="navy.9" style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                                {dolares(t.montoTotalUsd)}
                            </Text>
                            {t.montoTotalBs > 0 && (
                                <Text fz={11} fw={600} c="#5c6675" style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                                    {bolivares(t.montoTotalBs)}
                                </Text>
                            )}
                        </Box>

                        <Box ta="right" miw={140}>
                            <Text fz={10} fw={700} tt="uppercase" c="#5c6675">Comisión generada</Text>
                            {t.comisionGeneradaUsd > 0 ? (
                                <Group gap={4} justify="flex-end" wrap="nowrap">
                                    <Badge
                                        size="sm"
                                        variant={colorComision === 'yellow' ? 'filled' : 'light'}
                                        color={colorComision}
                                        c={colorComision === 'yellow' ? 'dark' : undefined}
                                    >
                                        {t.comisionPorPagarUsd > 0
                                            ? `${dolares(t.comisionPorPagarUsd)} por pagar`
                                            : `${dolares(t.comisionPagadaUsd)} pagada`}
                                    </Badge>
                                </Group>
                            ) : (
                                <Text fz={11.5} fw={600} c="dimmed">
                                    {t.vendedorId ? 'Sin liberar aún' : 'Sin vendedor'}
                                </Text>
                            )}
                        </Box>
                    </Group>
                </Group>
            </UnstyledButton>

            <Collapse in={abierta}>
                <Box p={compacto ? 'xs' : 'sm'}>
                    <Group justify="space-between" mb={8} wrap="wrap" gap="xs">
                        {mostrarCliente ? (
                            <Text fz={11.5} c="#5c6675">
                                Cliente: <strong>{t.clienteNombre}</strong> {t.clienteIdentificacion ? `(${t.clienteIdentificacion})` : ''}
                                {t.banco ? <> · Cuenta destino: <strong>{t.banco}</strong></> : null}
                            </Text>
                        ) : (
                            <Text fz={11.5} c="#5c6675">
                                {t.banco ? <>Cuenta destino: <strong>{t.banco}</strong></> : 'Cuenta destino no especificada'}
                            </Text>
                        )}
                        <Group gap={6}>
                            {t.abonoIds?.length > 0 && (
                                <Button
                                    size="compact-xs"
                                    variant="light"
                                    color="teal"
                                    leftSection={<IconPrinter size={12} />}
                                    loading={generandoRecibo}
                                    onClick={emitirRecibo}
                                >
                                    {t.recibos?.length ? `Ver recibo #${t.recibos[0].numero}` : 'Generar recibo'}
                                </Button>
                            )}
                            {mostrarCliente && (
                                <Button
                                    size="compact-xs"
                                    variant="subtle"
                                    rightSection={<IconExternalLink size={12} />}
                                    onClick={() => onAbrirCliente(t.clienteId)}
                                >
                                    Ver ficha del cliente
                                </Button>
                            )}
                        </Group>
                    </Group>

                    {telefono ? (
                        <Stack gap={6}>
                            {t.facturas.map((f) => (
                                <Paper key={f.ventaId} withBorder p="xs" radius="sm" bg="#fafbfc">
                                    <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
                                        <Box>
                                            <Button
                                                size="compact-xs"
                                                variant="subtle"
                                                px={0}
                                                fw={800}
                                                rightSection={<IconExternalLink size={12} />}
                                                onClick={() => onAbrirVenta(f.ventaId)}
                                            >
                                                {f.numeroDocumento}
                                            </Button>
                                            <Text fz={11} c="dimmed">
                                                Emisión {fmtFechaLarga(f.fechaEmision)} · Total {dolares(f.totalFacturaUsd)}
                                            </Text>
                                        </Box>
                                        <Box ta="right">
                                            <Text fz={13} fw={800} c="navy.9">{dolares(f.montoAplicadoUsd)}</Text>
                                            {f.montoAplicadoBs > 0 && <Text fz={10.5} c="dimmed">{bolivares(f.montoAplicadoBs)}</Text>}
                                            {f.montoDescuentoUsd > 0 && <Text fz={10.5} fw={700} c="violet.8">Desc. −{dolares(f.montoDescuentoUsd)}</Text>}
                                        </Box>
                                    </Group>

                                    <Group gap={6} mt={6} wrap="wrap">
                                        <Badge size="xs" variant="light" color={f.saldada ? 'teal' : 'orange'}>
                                            {f.saldada ? 'Deuda saldada ($0.00)' : `Saldo pend.: ${dolares(f.saldoPendienteUsd)}`}
                                        </Badge>
                                        {f.retencion && (
                                            <Badge size="xs" variant="light" color="grape">
                                                Ret. IVA {f.retencion.porcentaje}% ({f.retencion.estado})
                                            </Badge>
                                        )}
                                        {f.desgloseFactura?.descuentosUsd > 0 && (
                                            <Badge size="xs" variant="light" color="violet">
                                                Desc. total: −{dolares(f.desgloseFactura.descuentosUsd)}
                                            </Badge>
                                        )}
                                        {f.desgloseFactura?.notasCreditoUsd > 0 && (
                                            <Badge size="xs" variant="light" color="blue">
                                                NC: −{dolares(f.desgloseFactura.notasCreditoUsd)}
                                            </Badge>
                                        )}
                                    </Group>

                                    <Divider my={6} />
                                    <Group justify="space-between" align="center" wrap="wrap" gap={4}>
                                        <TextoModoComision comision={f.comision} />
                                        <BadgeComision comision={f.comision} />
                                    </Group>
                                </Paper>
                            ))}
                        </Stack>
                    ) : (
                        <Table striped highlightOnHover withTableBorder withColumnBorders fz="xs" verticalSpacing={6}>
                            <Table.Thead bg="#f1f5f9">
                                <Table.Tr>
                                    <Table.Th>Factura / Documento</Table.Th>
                                    <Table.Th ta="right">Aplicado en dinero</Table.Th>
                                    <Table.Th>Descargo de deuda</Table.Th>
                                    <Table.Th>Comisión vendedor externo</Table.Th>
                                </Table.Tr>
                            </Table.Thead>
                            <Table.Tbody>
                                {t.facturas.map((f) => (
                                    <Table.Tr key={f.ventaId}>
                                        <Table.Td>
                                            <Group gap={6} wrap="nowrap">
                                                <Button
                                                    size="compact-xs"
                                                    variant="subtle"
                                                    px={4}
                                                    fw={800}
                                                    rightSection={<IconExternalLink size={12} />}
                                                    onClick={() => onAbrirVenta(f.ventaId)}
                                                >
                                                    {f.numeroDocumento}
                                                </Button>
                                                <Text fz={11} c="dimmed">
                                                    {fmtFechaLarga(f.fechaEmision)}
                                                </Text>
                                            </Group>
                                            <Text fz={11} c="#5c6675" pl={4}>
                                                Total factura: {dolares(f.totalFacturaUsd)}
                                                {f.moneda === 'BS' ? ` (${bolivares(f.totalFacturaOrig)})` : ''}
                                            </Text>
                                        </Table.Td>

                                        <Table.Td ta="right">
                                            <Text fz={13} fw={800} c="navy.9" style={{ fontVariantNumeric: 'tabular-nums' }}>
                                                {dolares(f.montoAplicadoUsd)}
                                            </Text>
                                            {f.montoAplicadoBs > 0 && (
                                                <Text fz={11} c="dimmed" style={{ fontVariantNumeric: 'tabular-nums' }}>
                                                    {bolivares(f.montoAplicadoBs)}
                                                </Text>
                                            )}
                                            {f.montoDescuentoUsd > 0 && (
                                                <Text fz={11} fw={700} c="violet.8" style={{ fontVariantNumeric: 'tabular-nums' }}>
                                                    + Desc. {dolares(f.montoDescuentoUsd)}
                                                </Text>
                                            )}
                                        </Table.Td>

                                        <Table.Td>
                                            <Stack gap={4}>
                                                <Group gap={6} wrap="wrap">
                                                    <Badge
                                                        size="xs"
                                                        variant="light"
                                                        color={f.saldada ? 'teal' : 'orange'}
                                                        leftSection={f.saldada ? <IconCircleCheck size={11} /> : <IconClockHour4 size={11} />}
                                                    >
                                                        {f.saldada
                                                            ? 'Saldada completamente'
                                                            : `Saldo restante: ${dolares(f.saldoPendienteUsd)}`}
                                                    </Badge>
                                                </Group>
                                                <Group gap={4} wrap="wrap">
                                                    {f.retencion && (
                                                        <Tooltip label={`Retención #${f.retencion.id} · ${bolivares(f.retencion.ivaRetenidoBs)}${f.retencion.comprobante ? ` · Comp. ${f.retencion.comprobante}` : ' · Sin comprobante'}`}>
                                                            <Badge size="xs" variant="outline" color="grape">
                                                                Ret. IVA {f.retencion.porcentaje}% ({f.retencion.estado})
                                                            </Badge>
                                                        </Tooltip>
                                                    )}
                                                    {f.desgloseFactura?.descuentosUsd > 0 && (
                                                        <Badge size="xs" variant="outline" color="violet">
                                                            Desc.: −{dolares(f.desgloseFactura.descuentosUsd)}
                                                        </Badge>
                                                    )}
                                                    {f.desgloseFactura?.notasCreditoUsd > 0 && (
                                                        <Badge size="xs" variant="outline" color="blue">
                                                            NC: −{dolares(f.desgloseFactura.notasCreditoUsd)}
                                                        </Badge>
                                                    )}
                                                </Group>
                                            </Stack>
                                        </Table.Td>

                                        <Table.Td>
                                            <Stack gap={4}>
                                                <BadgeComision comision={f.comision} />
                                                <TextoModoComision comision={f.comision} />
                                            </Stack>
                                        </Table.Td>
                                    </Table.Tr>
                                ))}
                            </Table.Tbody>
                        </Table>
                    )}

                    {(t.notas?.length > 0 || t.recibos?.length > 0) && (
                        <Group justify="space-between" mt={8} wrap="wrap" gap="xs">
                            {t.notas?.length > 0 ? (
                                <Text fz={11.5} c="#5c6675">
                                    Notas del pago: {t.notas.join(' · ')}
                                </Text>
                            ) : <Box />}
                            {t.recibos?.length > 0 && (
                                <Group gap={6} wrap="wrap">
                                    {t.recibos.map((r) => (
                                        <Badge key={r.id} size="xs" variant="light" color="indigo" leftSection={<IconReceipt size={11} />}>
                                            Recibo #{r.numero} ({r.moneda === 'USD' ? dolares(r.monto) : bolivares(r.monto)}) · {fmtFechaLarga(r.fecha)}
                                        </Badge>
                                    ))}
                                </Group>
                            )}
                        </Group>
                    )}
                </Box>
            </Collapse>
        </Paper>
    );
}

export default function TransferenciasCliente({ clienteId = null, clienteInicialId = null, compacto = false }) {
    const router = useRouter();
    const queryClient = useQueryClient();
    const [clienteFiltro, setClienteFiltro] = useState(
        clienteId ? String(clienteId) : (clienteInicialId ? String(clienteInicialId) : null),
    );
    const [busqueda, setBusqueda] = useState('');
    const busquedaDiferida = useDeferredValue(busqueda);
    const [metodoFiltro, setMetodoFiltro] = useState(null);
    const [cuentaFiltro, setCuentaFiltro] = useState(null);
    const [cuentasModalAbierto, setCuentasModalAbierto] = useState(false);

    useEffect(() => {
        if (!clienteId && clienteInicialId) {
            setClienteFiltro(String(clienteInicialId));
        }
    }, [clienteId, clienteInicialId]);

    const clienteActivoId = clienteId ? Number(clienteId) : (clienteFiltro ? Number(clienteFiltro) : null);

    const { data, isLoading, isFetching, error, refetch } = useQuery({
        queryKey: ['cxc-transferencias', clienteActivoId || 'todos'],
        queryFn: ({ signal }) => pedir(
            `/api/finanzas/cxc/transferencias${clienteActivoId ? `?clienteId=${clienteActivoId}` : '?limit=150'}`,
            { signal },
        ),
        placeholderData: (prev) => prev,
    });

    const opcionesClientes = useMemo(() => (
        (data?.clientes || []).map((c) => ({
            value: String(c.id),
            label: `${c.nombre}${c.identificacion ? ` · ${c.identificacion}` : ''} (${c.cantidadAbonos} ${c.cantidadAbonos === 1 ? 'pago' : 'pagos'} · ${dolares(c.totalPagadoUsd)})`,
        }))
    ), [data?.clientes]);

    const metodosDisponibles = useMemo(() => {
        const set = new Set((data?.transferencias || []).map((t) => t.metodoPago).filter(Boolean));
        return Array.from(set).sort().map((m) => ({ value: m, label: m }));
    }, [data?.transferencias]);

    const cuentasDisponibles = useMemo(() => {
        const nombres = new Set();
        for (const c of (data?.cuentasDestino || [])) if (c?.nombre) nombres.add(c.nombre);
        let haySinCuenta = false;
        for (const t of (data?.transferencias || [])) {
            if (t.banco) nombres.add(t.banco);
            else haySinCuenta = true;
        }
        const opciones = Array.from(nombres).sort((a, b) => a.localeCompare(b)).map((n) => ({ value: n, label: n }));
        if (haySinCuenta) opciones.push({ value: SIN_CUENTA_KEY, label: 'Sin cuenta asignada' });
        return opciones;
    }, [data?.cuentasDestino, data?.transferencias]);

    const transferenciasSinCuentaFiltro = useMemo(() => {
        const lista = data?.transferencias || [];
        const q = sinAcentos(busquedaDiferida.trim());
        return lista.filter((t) => {
            if (metodoFiltro && t.metodoPago !== metodoFiltro) return false;
            if (!q) return true;
            const textos = [
                t.referencia,
                t.metodoPago,
                t.banco,
                t.clienteNombre,
                t.clienteIdentificacion,
                t.vendedorNombre,
                ...(t.recibos || []).map((r) => `#${r.numero}`),
                ...(t.facturas || []).map((f) => f.numeroDocumento),
            ];
            return textos.some((txt) => sinAcentos(txt).includes(q));
        });
    }, [data?.transferencias, busquedaDiferida, metodoFiltro]);

    // Resumen por cuenta destino (sobre el conjunto antes del filtro de cuenta para permitir hacer clic y cambiar entre bancos)
    const resumenPorCuenta = useMemo(() => {
        const map = new Map();
        for (const t of transferenciasSinCuentaFiltro) {
            const key = t.banco || SIN_CUENTA_KEY;
            const label = t.banco || 'Sin cuenta asignada';
            if (!map.has(key)) map.set(key, { key, label, cantidad: 0, totalUsd: 0, totalBs: 0 });
            const b = map.get(key);
            b.cantidad += 1;
            b.totalUsd = r2(b.totalUsd + t.montoTotalUsd);
            b.totalBs = r2(b.totalBs + t.montoTotalBs);
        }
        return Array.from(map.values()).sort((a, b) => b.totalUsd - a.totalUsd);
    }, [transferenciasSinCuentaFiltro]);

    const transferenciasFiltradas = useMemo(() => {
        if (!cuentaFiltro) return transferenciasSinCuentaFiltro;
        if (cuentaFiltro === SIN_CUENTA_KEY) return transferenciasSinCuentaFiltro.filter((t) => !t.banco);
        return transferenciasSinCuentaFiltro.filter((t) => t.banco === cuentaFiltro);
    }, [transferenciasSinCuentaFiltro, cuentaFiltro]);

    const resumen = useMemo(() => {
        return transferenciasFiltradas.reduce(
            (acc, t) => ({
                totalTransferencias: acc.totalTransferencias + 1,
                totalPagadoUsd: r2(acc.totalPagadoUsd + t.montoTotalUsd),
                totalPagadoBs: r2(acc.totalPagadoBs + t.montoTotalBs),
                totalDescuentoUsd: r2(acc.totalDescuentoUsd + (t.descuentoTotalUsd || 0)),
                facturasAfectadas: acc.facturasAfectadas + t.cantidadFacturas,
                facturasSaldadas: acc.facturasSaldadas + t.facturasSaldadas,
                comisionPorPagarUsd: r2(acc.comisionPorPagarUsd + t.comisionPorPagarUsd),
                comisionPagadaUsd: r2(acc.comisionPagadaUsd + t.comisionPagadaUsd),
            }),
            {
                totalTransferencias: 0,
                totalPagadoUsd: 0,
                totalPagadoBs: 0,
                totalDescuentoUsd: 0,
                facturasAfectadas: 0,
                facturasSaldadas: 0,
                comisionPorPagarUsd: 0,
                comisionPagadaUsd: 0,
            },
        );
    }, [transferenciasFiltradas]);

    const generarReciboTransferencia = async (abonoIds) => {
        const ventana = window.open('', '_blank');
        try {
            const r = await enviar('/api/finanzas/cxc/recibo', 'POST', { abonoIds });
            const url = `/superuser/recibos/${r.id}`;
            if (ventana) ventana.location.href = url; else window.open(url, '_blank');
            notifications.show({ color: 'teal', message: r.yaExistia ? `Recibo N.º ${r.numero}` : `Recibo N.º ${r.numero} generado` });
            queryClient.invalidateQueries({ queryKey: ['cxc-transferencias'] });
        } catch (e) {
            if (ventana) ventana.close();
            notifications.show({ color: 'red', title: 'No se pudo generar el recibo', message: e.message });
        }
    };

    if (isLoading) return <Esqueleto indicadores={4} filas={5} />;
    if (error) return <Alert color="red" icon={<IconAlertTriangle size={18} />}>{error.message}</Alert>;

    return (
        <Stack gap="sm">
            <Paper withBorder p={compacto ? 'xs' : 'sm'} radius="md" bg="#f8fafc">
                <Group gap="xs" wrap="wrap" align="flex-end">
                    {!clienteId && (
                        <Select
                            label="Cliente"
                            placeholder="Todos los clientes (elige uno para filtrar)"
                            data={opcionesClientes}
                            value={clienteFiltro}
                            onChange={setClienteFiltro}
                            searchable
                            clearable
                            nothingFoundMessage="Sin clientes con pagos registrados"
                            style={{ flex: '1 1 260px', minWidth: 200 }}
                            size="xs"
                        />
                    )}
                    <TextInput
                        label="Buscar transferencia o factura"
                        placeholder="Referencia, factura (ej. 146337), banco, recibo..."
                        value={busqueda}
                        onChange={(e) => setBusqueda(e.currentTarget.value)}
                        leftSection={<IconSearch size={14} />}
                        rightSection={busqueda ? <CloseButton size="xs" onClick={() => setBusqueda('')} /> : null}
                        style={{ flex: '1 1 220px', minWidth: 180 }}
                        size="xs"
                    />
                    <Select
                        label="Cuenta destino"
                        placeholder="Todas las cuentas"
                        data={cuentasDisponibles}
                        value={cuentaFiltro}
                        onChange={setCuentaFiltro}
                        leftSection={<IconBuildingBank size={14} />}
                        searchable
                        clearable
                        w={{ base: '100%', sm: 195 }}
                        size="xs"
                    />
                    <Select
                        label="Método"
                        placeholder="Todos"
                        data={metodosDisponibles}
                        value={metodoFiltro}
                        onChange={setMetodoFiltro}
                        clearable
                        w={{ base: '100%', sm: 150 }}
                        size="xs"
                    />
                    <Tooltip label="Administrar cuentas destino (Venezuela, Provincial, Zelle...)">
                        <ActionIcon
                            variant="light"
                            color="indigo"
                            size={30}
                            onClick={() => setCuentasModalAbierto(true)}
                            aria-label="Gestionar cuentas destino"
                        >
                            <IconSettings size={16} />
                        </ActionIcon>
                    </Tooltip>
                    <Tooltip label="Actualizar trazabilidad">
                        <ActionIcon
                            variant="light"
                            color="navy"
                            size={30}
                            loading={isFetching}
                            onClick={() => refetch()}
                            aria-label="Actualizar"
                        >
                            <IconRefresh size={16} />
                        </ActionIcon>
                    </Tooltip>
                </Group>
            </Paper>

            {/* Desglose rápido: a qué cuenta cayó el dinero */}
            {resumenPorCuenta.length > 0 && (
                <Paper withBorder p="xs" radius="md" bg="white">
                    <Group justify="space-between" align="center" mb={6}>
                        <Group gap={6}>
                            <IconBuildingBank size={15} color="#3b5bdb" />
                            <Text fz={11.5} fw={800} tt="uppercase" c="navy.9">
                                Total recibido por cuenta destino
                            </Text>
                        </Group>
                        {cuentaFiltro && (
                            <Button size="compact-xs" variant="subtle" onClick={() => setCuentaFiltro(null)}>
                                Ver todas las cuentas
                            </Button>
                        )}
                    </Group>
                    <Group gap={6} wrap="wrap">
                        {resumenPorCuenta.map((c) => {
                            const activa = cuentaFiltro === c.key;
                            return (
                                <UnstyledButton
                                    key={c.key}
                                    onClick={() => setCuentaFiltro(activa ? null : c.key)}
                                    px={10}
                                    py={6}
                                    style={{
                                        borderRadius: 8,
                                        border: `1px solid ${activa ? '#3b5bdb' : '#d5dbe5'}`,
                                        background: activa ? '#edf2ff' : '#f8fafc',
                                        transition: 'all 120ms ease',
                                    }}
                                >
                                    <Group gap={8} wrap="nowrap">
                                        <Box>
                                            <Text fz={11.5} fw={800} c={activa ? 'indigo.9' : 'navy.9'} lh={1.2}>
                                                {c.label}
                                            </Text>
                                            <Text fz={10.5} c="#5c6675" lh={1.2}>
                                                {c.cantidad} {c.cantidad === 1 ? 'pago' : 'pagos'}
                                            </Text>
                                        </Box>
                                        <Box ta="right">
                                            <Text fz={12.5} fw={900} c="navy.9" lh={1.2} style={{ fontVariantNumeric: 'tabular-nums' }}>
                                                {dolares(c.totalUsd)}
                                            </Text>
                                            {c.totalBs > 0 && (
                                                <Text fz={10} c="#5c6675" lh={1.2} style={{ fontVariantNumeric: 'tabular-nums' }}>
                                                    {bolivares(c.totalBs)}
                                                </Text>
                                            )}
                                        </Box>
                                    </Group>
                                </UnstyledButton>
                            );
                        })}
                    </Group>
                </Paper>
            )}

            <SimpleGrid cols={{ base: 2, sm: 4 }} spacing={8}>
                <Kpi
                    titulo="Pagos / transferencias"
                    valor={String(resumen.totalTransferencias)}
                    detalle={`${resumen.facturasAfectadas} facturas afectadas`}
                    icono={IconArrowsExchange}
                    colorIcono="indigo"
                />
                <Kpi
                    titulo="Total recibido"
                    valor={dolares(resumen.totalPagadoUsd)}
                    detalle={
                        resumen.totalDescuentoUsd > 0
                            ? `${resumen.totalPagadoBs > 0 ? `${bolivares(resumen.totalPagadoBs)} · ` : ''}Desc. ${dolares(resumen.totalDescuentoUsd)}`
                            : (resumen.totalPagadoBs > 0 ? bolivares(resumen.totalPagadoBs) : 'Solo montos en divisas')
                    }
                    icono={IconCash}
                    colorIcono="blue"
                />
                <Kpi
                    titulo="Facturas saldadas"
                    valor={String(resumen.facturasSaldadas)}
                    detalle={`de ${resumen.facturasAfectadas} tocadas por estos pagos`}
                    color="teal.8"
                    icono={IconCircleCheck}
                    colorIcono="teal"
                />
                <Kpi
                    titulo="Comisión por pagar"
                    valor={dolares(resumen.comisionPorPagarUsd)}
                    detalle={`Ya pagada: ${dolares(resumen.comisionPagadaUsd)}`}
                    color={resumen.comisionPorPagarUsd > 0 ? '#9c6500' : 'navy.9'}
                    destacado={resumen.comisionPorPagarUsd > 0 ? '#f59f00' : undefined}
                    icono={IconUserDollar}
                    colorIcono="yellow"
                />
            </SimpleGrid>

            {transferenciasFiltradas.length === 0 ? (
                <EstadoVacio
                    icono={IconArrowsExchange}
                    titulo="No hay transferencias o pagos con ese filtro"
                    texto={
                        clienteActivoId
                            ? 'Este cliente aún no tiene pagos en efectivo/transferencia registrados que coincidan con la búsqueda.'
                            : 'Prueba limpiando el filtro de cliente, cuenta destino, método o referencia.'
                    }
                    accion={(busqueda || metodoFiltro || cuentaFiltro || (!clienteId && clienteFiltro)) ? (
                        <Button
                            size="xs"
                            variant="light"
                            onClick={() => {
                                setBusqueda('');
                                setMetodoFiltro(null);
                                setCuentaFiltro(null);
                                if (!clienteId) setClienteFiltro(null);
                            }}
                        >
                            Limpiar filtros
                        </Button>
                    ) : null}
                />
            ) : (
                <Stack gap={8}>
                    {transferenciasFiltradas.map((t, idx) => (
                        <TarjetaTransferencia
                            key={`${clienteActivoId || 'all'}:${t.clave}`}
                            t={t}
                            expandirInicial={Boolean(clienteActivoId) ? idx < 5 : idx === 0}
                            mostrarCliente={!clienteId}
                            compacto={compacto}
                            onAbrirVenta={(id) => router.push(`/superuser/ventas/${id}`)}
                            onAbrirCliente={(id) => router.push(`/superuser/clientes/${id}`)}
                            onGenerarRecibo={generarReciboTransferencia}
                        />
                    ))}
                </Stack>
            )}

            <CuentasDestinoModal abierto={cuentasModalAbierto} onCerrar={() => setCuentasModalAbierto(false)} />
        </Stack>
    );
}
