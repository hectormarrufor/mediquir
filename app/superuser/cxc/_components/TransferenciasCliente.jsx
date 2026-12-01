'use client';

import React, { useDeferredValue, useMemo, useState } from 'react';
import {
    ActionIcon, Alert, Badge, Box, Button, CloseButton, Collapse, Divider, Group,
    Paper, Select, SimpleGrid, Stack, Table, Text, TextInput, ThemeIcon, Tooltip, UnstyledButton,
} from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import {
    IconAlertTriangle, IconArrowsExchange, IconCash, IconChevronDown, IconChevronRight,
    IconCircleCheck, IconClockHour4, IconExternalLink, IconReceipt, IconRefresh,
    IconSearch, IconUserDollar,
} from '@tabler/icons-react';
import { useRouter } from 'next/navigation';
import { Esqueleto, EstadoVacio, Kpi } from './Piezas';
import { bolivares, dolares, fmtFechaLarga, pedir, r2, sinAcentos, useEsTelefono } from './utilidades';

function BadgeComision({ comision }) {
    if (!comision || comision.modo === 'SIN_VENDEDOR') {
        return <Badge size="xs" variant="light" color="gray">Sin vendedor externo</Badge>;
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
    if (comision.modo === 'ABONO') {
        const cant = comision.lineas?.length || 1;
        return (
            <Text fz={11} c="#475569">
                {baseLabel} · Generada en {cant === 1 ? 'su abono' : `${cant} abonos`}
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

function TarjetaTransferencia({ t, expandirInicial, mostrarCliente, compacto, onAbrirVenta, onAbrirCliente }) {
    const [abierta, setAbierta] = useState(expandirInicial);
    const telefono = useEsTelefono();

    const colorComision = t.comisionPorPagarUsd > 0
        ? 'yellow'
        : t.comisionPagadaUsd > 0
            ? 'teal'
            : 'gray';

    return (
        <Paper
            withBorder
            radius="md"
            bg="white"
            style={{
                overflow: 'hidden',
                borderColor: t.comisionPorPagarUsd > 0 ? '#ecd77a' : '#d5dbe5',
                contentVisibility: 'auto',
                containIntrinsicSize: '1px 92px',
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
                    <Group gap={8} align="flex-start" wrap="nowrap" style={{ flex: '1 1 280px', minWidth: 0 }}>
                        <ThemeIcon size={28} radius="md" variant="light" color="navy" mt={2} style={{ flexShrink: 0 }}>
                            {abierta ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
                        </ThemeIcon>
                        <Box style={{ minWidth: 0, flex: 1 }}>
                            <Group gap={6} wrap="wrap" align="center">
                                <Badge size="sm" variant="filled" color="navy">
                                    {t.metodoPago || 'Pago'}
                                </Badge>
                                <Badge size="sm" variant="outline" color={t.referencia ? 'blue' : 'gray'}>
                                    {t.referencia ? `Ref. ${t.referencia}` : 'Sin referencia'}
                                </Badge>
                                <Text fz={12} fw={700} c="#475569">
                                    {fmtFechaLarga(t.fechaPago)}
                                </Text>
                                {t.banco && (
                                    <Badge size="xs" variant="light" color="indigo">
                                        {t.banco}
                                    </Badge>
                                )}
                                <Badge size="xs" variant="light" color={t.facturasConSaldo === 0 ? 'teal' : 'orange'}>
                                    {t.cantidadFacturas === 1
                                        ? (t.facturasSaldadas === 1 ? '1 factura saldada' : '1 factura con saldo')
                                        : `${t.cantidadFacturas} facturas (${t.facturasSaldadas} saldadas)`}
                                </Badge>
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
                    {mostrarCliente && (
                        <Group justify="space-between" mb={8} wrap="wrap" gap="xs">
                            <Text fz={11.5} c="#5c6675">
                                Cliente: <strong>{t.clienteNombre}</strong> {t.clienteIdentificacion ? `(${t.clienteIdentificacion})` : ''}
                            </Text>
                            <Button
                                size="compact-xs"
                                variant="subtle"
                                rightSection={<IconExternalLink size={12} />}
                                onClick={() => onAbrirCliente(t.clienteId)}
                            >
                                Ver ficha del cliente
                            </Button>
                        </Group>
                    )}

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
                                        {f.desgloseFactura?.notasCreditoUsd > 0 && (
                                            <Badge size="xs" variant="light" color="blue">
                                                NC: -{dolares(f.desgloseFactura.notasCreditoUsd)}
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
                                    <Table.Th ta="right">Aplicado aquí</Table.Th>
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
                                                    {f.desgloseFactura?.notasCreditoUsd > 0 && (
                                                        <Badge size="xs" variant="outline" color="blue">
                                                            NC: -{dolares(f.desgloseFactura.notasCreditoUsd)}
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

export default function TransferenciasCliente({ clienteId = null, compacto = false }) {
    const router = useRouter();
    const [clienteFiltro, setClienteFiltro] = useState(clienteId ? String(clienteId) : null);
    const [busqueda, setBusqueda] = useState('');
    const busquedaDiferida = useDeferredValue(busqueda);
    const [metodoFiltro, setMetodoFiltro] = useState(null);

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

    const transferenciasFiltradas = useMemo(() => {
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

    const resumen = useMemo(() => {
        return transferenciasFiltradas.reduce(
            (acc, t) => ({
                totalTransferencias: acc.totalTransferencias + 1,
                totalPagadoUsd: r2(acc.totalPagadoUsd + t.montoTotalUsd),
                totalPagadoBs: r2(acc.totalPagadoBs + t.montoTotalBs),
                facturasAfectadas: acc.facturasAfectadas + t.cantidadFacturas,
                facturasSaldadas: acc.facturasSaldadas + t.facturasSaldadas,
                comisionPorPagarUsd: r2(acc.comisionPorPagarUsd + t.comisionPorPagarUsd),
                comisionPagadaUsd: r2(acc.comisionPagadaUsd + t.comisionPagadaUsd),
            }),
            {
                totalTransferencias: 0,
                totalPagadoUsd: 0,
                totalPagadoBs: 0,
                facturasAfectadas: 0,
                facturasSaldadas: 0,
                comisionPorPagarUsd: 0,
                comisionPagadaUsd: 0,
            },
        );
    }, [transferenciasFiltradas]);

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
                            style={{ flex: '1 1 280px', minWidth: 220 }}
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
                        style={{ flex: '1 1 240px', minWidth: 200 }}
                        size="xs"
                    />
                    <Select
                        label="Método"
                        placeholder="Todos"
                        data={metodosDisponibles}
                        value={metodoFiltro}
                        onChange={setMetodoFiltro}
                        clearable
                        w={{ base: '100%', sm: 170 }}
                        size="xs"
                    />
                    <Tooltip label="Actualizar trazabilidad">
                        <ActionIcon
                            variant="light"
                            color="navy"
                            size={30}
                            loading={isFetching}
                            onClick={() => refetch()}
                        >
                            <IconRefresh size={16} />
                        </ActionIcon>
                    </Tooltip>
                </Group>
            </Paper>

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
                    detalle={resumen.totalPagadoBs > 0 ? bolivares(resumen.totalPagadoBs) : 'Solo montos en divisas'}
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
                            : 'Prueba limpiando el filtro de cliente, método o referencia.'
                    }
                    accion={(busqueda || metodoFiltro || (!clienteId && clienteFiltro)) ? (
                        <Button
                            size="xs"
                            variant="light"
                            onClick={() => {
                                setBusqueda('');
                                setMetodoFiltro(null);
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
                        />
                    ))}
                </Stack>
            )}
        </Stack>
    );
}
