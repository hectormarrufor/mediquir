'use client';

import React, { useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ActionIcon, Alert, Badge, Box, Button, Card, Checkbox, Container, Divider, Grid, Group, Loader, Modal, NumberInput, Paper, Select, Stack, Table, Text, TextInput, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowLeft, IconCash, IconEdit, IconFileText, IconReceiptTax, IconAlertTriangle } from '@tabler/icons-react';
import PrecioVisual from '@/app/components/ui/PrecioVisual';
import { formatoExacto } from '@/app/helpers/sinRedondeo';
import { fechaCaracas, formatearFecha, formatearFechaHora } from '@/app/constants/hora';
import { aBolivares, aDolares } from '@/app/constants/facturacion';
import { CONFIG_FISCAL } from '@/app/constants/empresa';
import { useTasaBcv } from '@/hooks/useTasaBcv';
import { useAuth } from '@/hooks/useAuth';
import { OPCIONES_PAGO_PROVEEDOR } from '@/app/constants/metodosPago';
import PagarRetenerModal, { estadoRetencion } from '../_components/PagarRetenerModal';
import NotasCompraCard from '../_components/NotasCompraCard';
import { useVolver } from '@/app/helpers/useVolver';

async function pedirJson(url) {
    const res = await fetch(url);
    const cuerpo = await res.json().catch(() => null);
    if (!res.ok) throw new Error(cuerpo?.error || 'No se pudo cargar la compra');
    return cuerpo;
}

const bs = (n) => new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(n) || 0);

// Lo que se le debe al proveedor por esta compra, los pagos asentados en caja y el botón para registrar uno nuevo
function PagoProveedorCard({ compra, onCambio, onPagarTodo, isAdmin }) {
    const { tasa } = useTasaBcv();
    const [abierto, setAbierto] = useState(false);
    const [enviando, setEnviando] = useState(false);
    const [form, setForm] = useState({ monto: 0, moneda: 'USD', metodoPago: 'Transferencia', referencia: '', fechaPago: fechaCaracas(), sinComprobante: false });
    const [pagoEdit, setPagoEdit] = useState(null);
    const [guardandoPago, setGuardandoPago] = useState(false);
    const cxp = compra.cuentaPorPagar;
    const pagos = compra.pagos || [];
    const monedaCuenta = cxp?.moneda || compra.moneda;
    const simboloCuenta = monedaCuenta === 'BS' ? 'Bs' : '$';
    const saldo = Number(cxp?.saldoPendiente) || 0;
    const vencida = cxp && saldo > 0 && cxp.fechaVencimiento && String(cxp.fechaVencimiento).slice(0, 10) < fechaCaracas();

    const abrir = () => { setForm({ monto: saldo, moneda: monedaCuenta, metodoPago: monedaCuenta === 'BS' ? 'Transferencia' : 'Zelle', referencia: '', fechaPago: fechaCaracas(), sinComprobante: false }); setAbierto(true); };
    const equivalente = form.moneda !== monedaCuenta && tasa > 0 && Number(form.monto) > 0
        ? (monedaCuenta === 'USD' ? `$${aDolares(Number(form.monto), tasa).toFixed(2)}` : `Bs ${bs(aBolivares(Number(form.monto), tasa))}`)
        : null;

    const pagar = async () => {
        if (!(Number(form.monto) > 0)) return notifications.show({ color: 'red', message: 'Indica el monto del pago' });
        setEnviando(true);
        try {
            const res = await fetch(`/api/compras/${compra.id}/pago`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'No se pudo registrar el pago');
            notifications.show({ color: 'teal', title: data.liquidada ? 'Cuenta pagada' : 'Pago registrado', message: data.liquidada ? 'La compra quedó pagada por completo.' : `Saldo restante: ${simboloCuenta} ${bs(data.saldoRestante)}` });
            setAbierto(false);
            onCambio();
        } catch (e) {
            notifications.show({ color: 'red', title: 'Error', message: e.message });
        } finally {
            setEnviando(false);
        }
    };

    const guardarPagoEditado = async () => {
        if (!pagoEdit) return;
        setGuardandoPago(true);
        try {
            const res = await fetch(`/api/compras/${compra.id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ pagoEditado: pagoEdit }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'No se pudo actualizar el pago');
            notifications.show({ color: 'teal', title: 'Pago actualizado', message: 'La transferencia/egreso en caja fue corregida.' });
            setPagoEdit(null);
            onCambio();
        } catch (e) {
            notifications.show({ color: 'red', title: 'Error', message: e.message });
        } finally {
            setGuardandoPago(false);
        }
    };

    return (
        <Card withBorder radius="lg" p="md" bg="white" mb="md">
            <Group gap={6} mb="xs" justify="space-between">
                <Group gap={6}><IconCash size={18} color="var(--mantine-color-teal-7)" /><Title order={5} c="navy.9">Pago al proveedor</Title></Group>
                {cxp ? <Badge color={saldo <= 0 ? 'teal' : vencida ? 'red' : 'orange'} variant="light">{saldo <= 0 ? 'Pagada' : vencida ? 'Vencida' : 'Pendiente'}</Badge> : <Badge color="teal" variant="light">De contado</Badge>}
            </Group>
            {cxp && (
                <>
                    <Group justify="space-between"><Text size="sm">{Number(compra.montoRetencion) > 0 ? 'Monto a pagar (sin la retención)' : 'Monto a pagar'}</Text><PrecioVisual valor={cxp.montoTotal} simbolo={simboloCuenta} size="sm" /></Group>
                    <Group justify="space-between"><Text size="sm">Vence</Text><Text size="sm" fw={600} c={vencida ? 'red.7' : undefined}>{formatearFecha(cxp.fechaVencimiento) || '—'}</Text></Group>
                    <Group justify="space-between" mt={4}><Text fw={800}>Saldo pendiente</Text><PrecioVisual valor={saldo} simbolo={simboloCuenta} size="lg" fw={800} c={saldo > 0 ? 'red.7' : 'teal.7'} /></Group>
                    {saldo > 0 && (
                        <Group grow mt="sm">
                            {/* Pago completo: si la empresa es agente de retención y la factura tiene IVA sin retener, en el mismo paso sale su comprobante */}
                            <Button color="teal" leftSection={<IconCash size={18} />} onClick={onPagarTodo}>{CONFIG_FISCAL.agenteRetencionIva && ['pendiente', 'sin_retener'].includes(estadoRetencion(compra)) ? 'Pagar y retener' : 'Pagar todo'}</Button>
                            <Button variant="light" color="teal" onClick={abrir}>Abono parcial</Button>
                        </Group>
                    )}
                </>
            )}
            <Divider my="sm" label="Pagos asentados en caja" labelPosition="left" />
            {!pagos.length ? <Text size="sm" c="dimmed">Todavía no hay pagos registrados.</Text> : (
                <Stack gap={6}>
                    {pagos.map((p) => (
                        <Group key={p.id} justify="space-between" wrap="nowrap" align="flex-start">
                            <Box style={{ minWidth: 0, flex: 1 }}>
                                <Text size="sm" fw={600}>{formatearFecha(p.fecha)} · {p.metodoPago}</Text>
                                {p.referencia && <Text size="xs" c="dimmed" lineClamp={1}>Ref: {p.referencia}</Text>}
                                {Number(p.tasaBcvAplicada) > 0 && <Text size="xs" c="dimmed">Tasa: {bs(p.tasaBcvAplicada)} Bs/$</Text>}
                            </Box>
                            <Group gap={6} align="flex-start" wrap="nowrap" style={{ flexShrink: 0 }}>
                                <Box ta="right">
                                    <Text size="sm" fw={700}>${Number(p.montoUsd).toFixed(2)}</Text>
                                    <Text size="xs" c="dimmed">Bs {bs(p.montoVes)}</Text>
                                </Box>
                                {isAdmin && (
                                    <ActionIcon
                                        size="sm"
                                        variant="subtle"
                                        color="blue"
                                        aria-label="Editar pago"
                                        title="Corregir este pago / transferencia"
                                        onClick={() => setPagoEdit({
                                            id: p.id,
                                            metodoPago: p.metodoPago,
                                            referencia: p.referencia || '',
                                            fecha: String(p.fecha || '').slice(0, 10),
                                            montoUsd: Number(p.montoUsd) || 0,
                                            montoVes: Number(p.montoVes) || 0,
                                            tasaBcvAplicada: Number(p.tasaBcvAplicada) || Number(compra.tasaCambio) || 1,
                                        })}
                                    >
                                        <IconEdit size={15} />
                                    </ActionIcon>
                                )}
                            </Group>
                        </Group>
                    ))}
                </Stack>
            )}

            <Modal opened={Boolean(pagoEdit)} onClose={() => setPagoEdit(null)} title={<Text fw={800}>Corregir pago / transferencia en caja</Text>} centered>
                {pagoEdit && (
                    <Stack gap="sm">
                        <Select label="Método de pago" data={OPCIONES_PAGO_PROVEEDOR} allowDeselect={false} value={pagoEdit.metodoPago} onChange={(v) => setPagoEdit((p) => ({ ...p, metodoPago: v }))} />
                        <TextInput label="Referencia" value={pagoEdit.referencia} onChange={(e) => { const v = e.currentTarget.value; setPagoEdit((p) => ({ ...p, referencia: v })); }} />
                        <TextInput type="date" label="Fecha" max={fechaCaracas()} value={pagoEdit.fecha} onChange={(e) => { const v = e.currentTarget.value; setPagoEdit((p) => ({ ...p, fecha: v })); }} />
                        <Group grow>
                            <NumberInput label="Monto USD ($)" min={0.01} decimalScale={2} value={pagoEdit.montoUsd} onChange={(v) => setPagoEdit((p) => ({ ...p, montoUsd: Number(v) || 0 }))} />
                            <NumberInput label="Monto Bs" min={0.01} decimalScale={2} value={pagoEdit.montoVes} onChange={(v) => setPagoEdit((p) => ({ ...p, montoVes: Number(v) || 0 }))} />
                        </Group>
                        <NumberInput label="Tasa aplicada (Bs/$)" min={0.01} decimalScale={4} value={pagoEdit.tasaBcvAplicada} onChange={(v) => setPagoEdit((p) => ({ ...p, tasaBcvAplicada: Number(v) || 0 }))} />
                        <Group justify="space-between">
                            <Button size="xs" variant="light" color="gray" onClick={() => setPagoEdit((p) => ({ ...p, montoUsd: p.tasaBcvAplicada > 0 ? Number((p.montoVes / p.tasaBcvAplicada).toFixed(2)) : p.montoUsd }))}>
                                Calcular USD desde Bs
                            </Button>
                            <Button size="xs" variant="light" color="gray" onClick={() => setPagoEdit((p) => ({ ...p, montoVes: p.tasaBcvAplicada > 0 ? Number((p.montoUsd * p.tasaBcvAplicada).toFixed(2)) : p.montoVes }))}>
                                Calcular Bs desde USD
                            </Button>
                        </Group>
                        <Button color="teal" loading={guardandoPago} onClick={guardarPagoEditado}>Guardar corrección del pago</Button>
                    </Stack>
                )}
            </Modal>

            <Modal opened={abierto} onClose={() => setAbierto(false)} title={<Text fw={800}>Registrar pago a {compra.proveedor?.nombre || 'proveedor'}</Text>} centered>
                <Stack gap="sm">
                    <Text size="sm" c="dimmed">Saldo pendiente: <b>{simboloCuenta} {bs(saldo)}</b></Text>
                    <Group grow align="flex-start">
                        <NumberInput label="Monto" min={0} decimalScale={2} value={form.monto} onChange={(v) => setForm((f) => ({ ...f, monto: v }))} withAsterisk />
                        <Select label="Moneda" data={['USD', 'BS']} allowDeselect={false} value={form.moneda} onChange={(v) => setForm((f) => ({ ...f, moneda: v }))} />
                    </Group>
                    {form.moneda !== monedaCuenta && <Text size="xs" c="orange.8">Se convierte con la tasa BCV de hoy ({tasa || '…'} Bs/$){equivalente ? `: equivale a ${equivalente}` : ''}.</Text>}
                    <Select label="Método de pago" data={OPCIONES_PAGO_PROVEEDOR} allowDeselect={false} value={form.metodoPago} onChange={(v) => setForm((f) => ({ ...f, metodoPago: v }))} />
                    <TextInput type="date" label="Fecha del pago" value={form.fechaPago} max={fechaCaracas()} onChange={(e) => { const v = e.currentTarget.value || fechaCaracas(); setForm((f) => ({ ...f, fechaPago: v })); }} />
                    {/* Quien pagó (por ejemplo, el dueño) a veces no pasa el capture: igual se puede marcar como pagado, sin comprobante */}
                    <Checkbox label="Ya se pagó, pero no tengo el comprobante (lo pagó otra persona)" checked={form.sinComprobante} onChange={(e) => { const v = e.currentTarget.checked; setForm((f) => ({ ...f, sinComprobante: v })); }} />
                    {!form.sinComprobante && <TextInput label="Referencia (opcional)" placeholder="Número de la transferencia o del recibo" value={form.referencia} onChange={(e) => { const v = e.currentTarget.value; setForm((f) => ({ ...f, referencia: v })); }} />}
                    <Text size="xs" c="dimmed">El pago se asienta en caja con la fecha del pago y baja la deuda con el proveedor.{form.sinComprobante ? ' Quedará anotado que no hay comprobante y que lo marcaste tú.' : ''}</Text>
                    <Button color="teal" loading={enviando} onClick={pagar} leftSection={<IconCash size={18} />}>Registrar pago</Button>
                </Stack>
            </Modal>
        </Card>
    );
}

// Detalle de una compra a un proveedor: documento, productos que entraron al inventario y su comprobante de retención de IVA
export default function DetalleCompraPage() {
    const { id } = useParams();
    const router = useRouter();
    const volver = useVolver('/superuser/compras');
    const queryClient = useQueryClient();
    const { esVendedor, isAdmin } = useAuth();
    const [accion, setAccion] = useState(null); // 'pagar' | 'retener': ventana de «Pagar y retener» o de solo retener
    const [descartando, setDescartando] = useState(false);
    const [editCompra, setEditCompra] = useState(null);
    const [guardandoCompra, setGuardandoCompra] = useState(false);
    const { data: c, isLoading, error } = useQuery({ queryKey: ['compra-detalle', id], queryFn: () => pedirJson(`/api/compras/${id}`) });
    const refrescar = () => {
        queryClient.invalidateQueries({ queryKey: ['compra-detalle', id] });
        queryClient.invalidateQueries({ queryKey: ['historial-compras'] });
        queryClient.invalidateQueries({ queryKey: ['compras-pendientes'] });
        queryClient.invalidateQueries({ queryKey: ['cuentas'] });
        queryClient.invalidateQueries({ queryKey: ['movimientos'] });
        queryClient.invalidateQueries({ queryKey: ['balance'] });
        queryClient.invalidateQueries({ queryKey: ['productos'] });
    };

    if (isLoading) return <Container py="xl"><Group justify="center"><Loader /></Group></Container>;
    if (error) return (
        <Container size="sm" py="xl">
            <Alert color="red" title="No se pudo cargar">{error.message}</Alert>
            <Button mt="md" variant="default" leftSection={<IconArrowLeft size={16} />} onClick={() => router.push('/superuser/compras')}>Volver a compras</Button>
        </Container>
    );

    const simbolo = c.moneda === 'BS' ? 'Bs' : '$';
    const tasaDoc = Number(c.tasaCambio) > 0 ? Number(c.tasaCambio) : 1;
    const sospechaMoneda = c.moneda === 'USD' && Number(c.totalFinal) >= 10000;
    const ret = (c.retenciones || []).find((r) => r.tipo === 'COMPRA' && r.comprobante);
    const esFactura = c.tipoDocumento === 'FACTURA';
    const estRet = estadoRetencion(c);
    const pendiente = (c.retenciones || []).find((r) => r.estado === 'PENDIENTE' && !r.comprobante);

    const abrirEditorCompra = () => {
        setEditCompra({
            moneda: c.moneda,
            tasaCambio: Number(c.tasaCambio) || 1,
            numeroDocumento: c.numeroDocumento || '',
            numeroControl: c.numeroControl || '',
            fechaFactura: String(c.fechaFactura || '').slice(0, 10),
            fechaRecepcion: String(c.fechaRecepcion || c.fechaFactura || '').slice(0, 10),
            descripcionGasto: c.descripcionGasto || '',
        });
    };

    const guardarCompraEditada = async () => {
        if (!editCompra) return;
        setGuardandoCompra(true);
        try {
            const res = await fetch(`/api/compras/${c.id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(editCompra),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'No se pudo corregir la compra');
            const nProds = data.productosRecalculados?.length || 0;
            notifications.show({
                color: 'teal',
                title: 'Compra actualizada',
                message: nProds > 0 ? `Se recalculó el costo de ${nProds} producto(s) y el movimiento en caja.` : 'Los datos de la compra fueron actualizados.',
            });
            setEditCompra(null);
            refrescar();
        } catch (e) {
            notifications.show({ color: 'red', title: 'Error', message: e.message });
        } finally {
            setGuardandoCompra(false);
        }
    };

    // «No se retiene»: la factura deja de estar «Falta retener» (por ejemplo, se pagó con la tarjeta de la empresa)
    const descartarPendiente = async () => {
        if (!window.confirm('¿Esta factura no lleva retención? Dejará de aparecer en «Falta retener».')) return;
        setDescartando(true);
        try {
            const res = await fetch('/api/compras/retenciones', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ facturaId: c.id }) });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'No se pudo quitar');
            refrescar();
        } catch (e) {
            notifications.show({ color: 'red', title: 'Error', message: e.message });
        } finally {
            setDescartando(false);
        }
    };

    const ratioPreview = editCompra
        ? ((editCompra.moneda === 'BS' ? 1 / (Number(editCompra.tasaCambio) || 1) : 1) / (c.moneda === 'BS' ? 1 / tasaDoc : 1))
        : 1;

    return (
        <Container size="lg" py="md">
            <Group justify="space-between" mb="md" wrap="wrap">
                <Group gap="sm">
                    <Button variant="subtle" color="gray.3" leftSection={<IconArrowLeft size={16} />} onClick={volver}>Volver</Button>
                    <Title order={2} c="white">{esFactura ? 'Factura' : 'Nota de entrega'} {c.numeroDocumento}</Title>
                    <Badge size="lg" color={esFactura ? 'blue' : 'gray'} variant="light">{esFactura ? 'Factura' : 'Nota de entrega'}</Badge>
                    <Badge size="lg" color={c.moneda === 'BS' ? 'teal' : 'blue'} variant="filled">{c.moneda === 'BS' ? 'En Bs' : 'En USD'}</Badge>
                    {c.esGasto && <Badge size="lg" color="teal" variant="light">Gasto</Badge>}
                </Group>
                <Group gap="xs">
                    {isAdmin && <Button color="orange" variant="light" leftSection={<IconEdit size={18} />} onClick={abrirEditorCompra}>Corregir compra / moneda</Button>}
                    {ret && <Button color="green" leftSection={<IconReceiptTax size={18} />} onClick={() => router.push(`/superuser/compras/${c.id}/retencion`)}>Comprobante de retención</Button>}
                </Group>
            </Group>

            {sospechaMoneda && (
                <Alert mb="md" color="red" variant="filled" icon={<IconAlertTriangle size={20} />} title="Posible error de moneda (USD vs Bs)">
                    <Group justify="space-between" wrap="wrap" gap="xs">
                        <Text size="sm">Esta factura está en <b>USD ($)</b> por <b>${bs(c.totalFinal)}</b>. Si los montos en realidad eran en bolívares, usa «Corregir compra / moneda» para pasarla a Bs y recalcular costo e importe en caja.</Text>
                        {isAdmin && <Button size="xs" color="white" variant="white" c="red.9" onClick={abrirEditorCompra}>Corregir ahora</Button>}
                    </Group>
                </Alert>
            )}

            <Grid gutter="md">
                <Grid.Col span={{ base: 12, md: 7 }}>
                    <Paper withBorder radius="lg" p="md" bg="white" mb="md">
                        <Title order={5} c="navy.9" mb="xs">Documento</Title>
                        <Grid>
                            <Grid.Col span={6}><Text size="xs" c="dimmed">Proveedor</Text><Text fw={700}>{c.proveedor?.nombre}</Text><Text size="xs" c="dimmed">RIF: {c.proveedor?.identificacion}</Text></Grid.Col>
                            <Grid.Col span={6}><Text size="xs" c="dimmed">Fecha del documento</Text><Text fw={700}>{formatearFecha(c.fechaFactura)}</Text>{c.numeroControl && <Text size="xs" c="dimmed">Control: {c.numeroControl}</Text>}{c.fechaRecepcion && <Text size="xs" c="dimmed">Recepción: {formatearFecha(c.fechaRecepcion)}</Text>}</Grid.Col>
                            <Grid.Col span={6}><Text size="xs" c="dimmed">Condición de pago</Text><Text fw={700}>{c.condicionPago}{c.condicionPago === 'Credito' ? ` (${c.diasCredito} días)` : ''}</Text></Grid.Col>
                            <Grid.Col span={6}><Text size="xs" c="dimmed">Moneda y tasa</Text><Text fw={700}>{c.moneda === 'BS' ? 'Bolívares (Bs)' : 'Dólares (USD)'}</Text><Text size="xs" c="dimmed">Tasa doc.: {bs(tasaDoc)} Bs/$</Text></Grid.Col>
                            <Grid.Col span={12}><Text size="xs" c="dimmed">Registrada</Text><Text fw={700}>{formatearFechaHora(c.createdAt)}</Text><Text size="xs" c="dimmed">{c.registrador?.empleado ? `${c.registrador.empleado.nombre} ${c.registrador.empleado.apellido}` : c.registrador?.user}</Text></Grid.Col>
                        </Grid>
                    </Paper>

                    <Paper withBorder radius="lg" p="md" bg="white">
                        {c.esGasto ? (
                            <>
                                <Title order={5} c="navy.9" mb="xs">Gasto</Title>
                                <Text fw={700}>{c.descripcionGasto}</Text>
                                <Text size="xs" c="dimmed">No afecta el inventario.</Text>
                            </>
                        ) : <>
                        <Title order={5} c="navy.9" mb="xs">Productos que entraron al inventario</Title>
                        <Table.ScrollContainer minWidth={560}>
                            <Table verticalSpacing="xs" fz="sm">
                                <Table.Thead>
                                    <Table.Tr>
                                        <Table.Th>Producto</Table.Th>
                                        <Table.Th ta="right">Cantidad</Table.Th>
                                        {c.moneda === 'BS' && <Table.Th ta="right">Precio doc. (Bs)</Table.Th>}
                                        <Table.Th ta="right">Costo unit. ($)</Table.Th>
                                        <Table.Th ta="right">Total línea ({simbolo})</Table.Th>
                                        <Table.Th ta="right">Costo ficha ($)</Table.Th>
                                    </Table.Tr>
                                </Table.Thead>
                                <Table.Tbody>
                                    {(c.entradas || []).map((e) => {
                                        const cant = Number(e.cantidad) || 0;
                                        const costoUsd = Number(e.costoUnitario) || 0;
                                        const precioDoc = c.moneda === 'BS' ? costoUsd * tasaDoc : costoUsd;
                                        const totalLinea = precioDoc * cant;
                                        const costoFicha = e.producto?.costoUsd !== undefined ? Number(e.producto.costoUsd) : null;
                                        const alertaCosto = costoFicha !== null && costoUsd > 0 && (costoUsd >= 50 || costoFicha >= 50) && Math.abs(costoFicha - costoUsd) / Math.max(costoFicha, costoUsd) > 0.4;
                                        return (
                                            <Table.Tr key={e.id}>
                                                <Table.Td><Text size="sm" fw={600}>{e.producto?.nombre}</Text><Text size="xs" c="dimmed">{e.producto?.codigo}</Text></Table.Td>
                                                <Table.Td ta="right">{cant}</Table.Td>
                                                {c.moneda === 'BS' && <Table.Td ta="right">{formatoExacto(precioDoc)}</Table.Td>}
                                                <Table.Td ta="right">{formatoExacto(costoUsd)}</Table.Td>
                                                <Table.Td ta="right">{formatoExacto(totalLinea)}</Table.Td>
                                                <Table.Td ta="right">
                                                    {costoFicha !== null ? (
                                                        <Text size="sm" fw={alertaCosto ? 700 : 500} c={alertaCosto ? 'red.7' : 'dimmed'}>
                                                            ${formatoExacto(costoFicha)}
                                                        </Text>
                                                    ) : '—'}
                                                </Table.Td>
                                            </Table.Tr>
                                        );
                                    })}
                                </Table.Tbody>
                            </Table>
                        </Table.ScrollContainer>
                        </>}
                    </Paper>
                </Grid.Col>

                <Grid.Col span={{ base: 12, md: 5 }}>
                    <Card withBorder radius="lg" p="md" bg="white" mb="md">
                        <Title order={5} c="navy.9" mb="xs">Montos</Title>
                        <Group justify="space-between"><Text size="sm">Subtotal</Text><PrecioVisual exacto valor={c.subtotal} simbolo={simbolo} size="sm" /></Group>
                        {esFactura && <Group justify="space-between"><Text size="sm">IVA (16%)</Text><PrecioVisual exacto valor={c.montoIva} simbolo={simbolo} size="sm" /></Group>}
                        {Number(c.montoRetencion) > 0 && <Group justify="space-between"><Text size="sm" c="red.8">Retención de IVA (−)</Text><PrecioVisual exacto valor={c.montoRetencion} simbolo={simbolo} size="sm" c="red.8" /></Group>}
                        <Group justify="space-between" mt={6}><Text fw={800}>Total del documento</Text><PrecioVisual exacto valor={c.totalFinal} simbolo={simbolo} size="lg" fw={800} /></Group>
                        {tasaDoc > 0 && (
                            <Group justify="space-between">
                                <Text size="xs" c="dimmed">Equivalente ({c.moneda === 'BS' ? 'USD' : 'Bs'} · Tasa {bs(tasaDoc)})</Text>
                                <Text size="xs" fw={600} c="dimmed">
                                    {c.moneda === 'BS' ? `$${bs(Number(c.totalFinal) / tasaDoc)}` : `Bs ${bs(Number(c.totalFinal) * tasaDoc)}`}
                                </Text>
                            </Group>
                        )}
                        {Number(c.montoRetencion) > 0 && <Group justify="space-between"><Text size="sm" c="dimmed">A pagar al proveedor</Text><PrecioVisual exacto valor={Number(c.totalFinal) - Number(c.montoRetencion)} simbolo={simbolo} size="sm" fw={700} /></Group>}
                        {!esFactura && <Text size="xs" c="dimmed" mt="xs">Nota de entrega: sin IVA ni retención, no entra al libro de compras.</Text>}
                    </Card>

                    {!esVendedor && <PagoProveedorCard compra={c} onCambio={refrescar} onPagarTodo={() => setAccion('pagar')} isAdmin={isAdmin} />}

                    {!esVendedor && esFactura && <NotasCompraCard compra={c} onCambio={refrescar} />}

                    {esFactura && (CONFIG_FISCAL.agenteRetencionIva || Boolean(ret)) && (
                        <Card withBorder radius="lg" p="md" bg="white">
                            <Group gap={6} mb="xs"><IconFileText size={18} color="var(--mantine-color-green-7)" /><Title order={5} c="navy.9">Retención de IVA</Title></Group>
                            {ret ? (
                                <>
                                    <Text size="xs" c="dimmed">Comprobante N°</Text>
                                    <Text fw={800} fz="lg" c="navy.9">{ret.comprobante}</Text>
                                    <Text size="sm" mt={4}>Retenido ({Number(ret.porcentajeRetencion)}%): <b>Bs {bs(ret.ivaRetenido)}</b></Text>
                                    <Text size="xs" c="dimmed">Emitido el {formatearFecha(ret.fecha)}</Text>
                                    <Button fullWidth mt="sm" color="green" onClick={() => router.push(`/superuser/compras/${c.id}/retencion`)}>Ver, imprimir o enviar al proveedor</Button>
                                </>
                            ) : estRet === 'pendiente' ? (
                                <>
                                    <Text size="sm" c="orange.8" fw={600}>Falta retener: se retiene al pagarla ({Number(pendiente?.porcentajeRetencion) || 75}%, Bs {bs(pendiente?.ivaRetenido)}).</Text>
                                    {!esVendedor && (
                                        <Group grow mt="sm">
                                            <Button color="orange" leftSection={<IconReceiptTax size={16} />} onClick={() => setAccion('retener')}>Retener ahora</Button>
                                            <Button variant="subtle" color="gray" loading={descartando} onClick={descartarPendiente}>No se retiene</Button>
                                        </Group>
                                    )}
                                </>
                            ) : estRet === 'sin_retener' ? (
                                <>
                                    <Text size="sm" c="dimmed">Esta factura se registró sin retener.</Text>
                                    {!esVendedor && <Button fullWidth mt="sm" variant="light" color="orange" leftSection={<IconReceiptTax size={16} />} onClick={() => setAccion('retener')}>Generar su comprobante de retención</Button>}
                                </>
                            ) : <Text size="sm" c="dimmed">Esta factura no tiene IVA: no lleva retención.</Text>}
                        </Card>
                    )}
                </Grid.Col>
            </Grid>
            <Box h={30} />
            {accion && <PagarRetenerModal facturas={[c]} modo={accion} onClose={() => { setAccion(null); refrescar(); }} />}

            <Modal opened={Boolean(editCompra)} onClose={() => setEditCompra(null)} size="lg" title={<Text fw={800}>Corregir compra {c.numeroDocumento}</Text>} centered>
                {editCompra && (
                    <Stack gap="sm">
                        <Group grow>
                            <Select label="Moneda del documento" allowDeselect={false} data={[{ value: 'USD', label: 'Dólares (USD $)' }, { value: 'BS', label: 'Bolívares (Bs)' }]} value={editCompra.moneda} onChange={(v) => setEditCompra((e) => ({ ...e, moneda: v }))} />
                            <NumberInput label="Tasa de cambio (Bs/$)" min={0.01} decimalScale={4} value={editCompra.tasaCambio} onChange={(v) => setEditCompra((e) => ({ ...e, tasaCambio: Number(v) || 0 }))} />
                        </Group>
                        <Group grow>
                            <TextInput label="Nro. factura / documento" value={editCompra.numeroDocumento} onChange={(e) => { const v = e.currentTarget.value; setEditCompra((p) => ({ ...p, numeroDocumento: v })); }} />
                            {esFactura && <TextInput label="Nro. de control" value={editCompra.numeroControl} onChange={(e) => { const v = e.currentTarget.value; setEditCompra((p) => ({ ...p, numeroControl: v })); }} />}
                        </Group>
                        <Group grow>
                            <TextInput type="date" label="Fecha de factura" value={editCompra.fechaFactura} onChange={(e) => { const v = e.currentTarget.value; setEditCompra((p) => ({ ...p, fechaFactura: v })); }} />
                            <TextInput type="date" label="Fecha de recepción" value={editCompra.fechaRecepcion} onChange={(e) => { const v = e.currentTarget.value; setEditCompra((p) => ({ ...p, fechaRecepcion: v })); }} />
                        </Group>
                        {c.esGasto && (
                            <TextInput label="Descripción del gasto" maxLength={200} value={editCompra.descripcionGasto} onChange={(e) => { const v = e.currentTarget.value; setEditCompra((p) => ({ ...p, descripcionGasto: v })); }} />
                        )}

                        {(editCompra.moneda !== c.moneda || Math.abs((Number(editCompra.tasaCambio) || 0) - tasaDoc) > 1e-6) && (
                            <Alert color="blue" variant="light" title="Vista previa del recálculo">
                                <Stack gap={4}>
                                    <Text size="xs">
                                        El total del documento se interpretará en <b>{editCompra.moneda === 'BS' ? `Bs ${bs(c.totalFinal)}` : `$${bs(c.totalFinal)}`}</b>
                                        {Number(editCompra.tasaCambio) > 0 && (
                                            <> (equivale a <b>{editCompra.moneda === 'BS' ? `$${bs(Number(c.totalFinal) / Number(editCompra.tasaCambio))}` : `Bs ${bs(Number(c.totalFinal) * Number(editCompra.tasaCambio))}`}</b> a tasa {bs(editCompra.tasaCambio)}).</>
                                        )}
                                    </Text>
                                    {c.condicionPago === 'Contado' && (c.pagos || []).length === 1 && (
                                        <Text size="xs">El egreso en caja se ajustará automáticamente a ese equivalente.</Text>
                                    )}
                                    {!c.esGasto && (c.entradas || []).length > 0 && (
                                        <Text size="xs">
                                            Costos por unidad ($) en inventario: {(c.entradas || []).map((ent) => `${ent.producto?.nombre}: $${formatoExacto((Number(ent.costoUnitario) || 0) * ratioPreview)}`).join(' · ')}
                                        </Text>
                                    )}
                                </Stack>
                            </Alert>
                        )}

                        <Button color="orange" loading={guardandoCompra} onClick={guardarCompraEditada}>Aplicar corrección</Button>
                    </Stack>
                )}
            </Modal>
        </Container>
    );
}
