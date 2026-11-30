'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ActionIcon, Alert, Anchor, Badge, Box, Button, Group, Loader, Modal, NumberInput, Paper, Select, SegmentedControl, Stack, Table, Text, Textarea, TextInput, Title, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconArrowLeft, IconBan, IconBuildingBank, IconCheck, IconCopy, IconDeviceMobile, IconFileTypePdf, IconPlus, IconTrash } from '@tabler/icons-react';
import { fechaCaracas } from '@/app/constants/hora';
import { TIPOS_PAGO, FORMAS_PAGO_ACTIVAS, ESTADOS_PAGO, totalesPago, fechaCorta, textoPeriodo } from '@/app/constants/pagosEmpleados';
import { resumenDatoPago, textoParaCopiarDatoPago } from '@/app/constants/datosPagoEmpleado';
import { abrirReciboPdf, montoEnLetras } from './_lib/reciboPdf';
import { useVolver } from '@/app/helpers/useVolver';

const nf = (v) => new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v) || 0);

async function pedir(url, opciones) {
    const res = await fetch(url, opciones);
    const cuerpo = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(cuerpo.error || 'No se pudo completar');
    return cuerpo;
}
const enviar = (url, datos) => pedir(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos) });

// Un recibo en blanco del tipo elegido; si ya hubo uno de ese tipo, arranca con SUS montos (casi siempre se repiten)
function reciboNuevo(tipo, anteriores) {
    const cfg = TIPOS_PAGO[tipo];
    const previo = (anteriores || []).find((p) => p.tipo === tipo && p.estado !== 'ANULADO');
    return {
        tipo, empleadoId: null, cuentaDestinoId: null, fecha: fechaCaracas(), periodoDesde: '', periodoHasta: '', dias: previo?.dias || 7,
        filas: cfg.conceptos.map((concepto, i) => ({ concepto, asignacion: previo?.conceptos?.[i]?.asignacion || '', deduccion: previo?.conceptos?.[i]?.deduccion || '' })),
        monto: '', formaPago: 'TRANSFERENCIA', referencia: '', conceptoTexto: '',
    };
}

function FormularioRecibo({ opened, onClose, empleados, historial }) {
    const queryClient = useQueryClient();
    const [f, setF] = useState(() => reciboNuevo('ALIMENTACION', historial));
    const [enviando, setEnviando] = useState(false);
    const [error, setError] = useState(null);
    useEffect(() => { if (opened) { setF(reciboNuevo('ALIMENTACION', historial)); setError(null); } /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [opened]);

    const cfg = TIPOS_PAGO[f.tipo];
    const esQuincena = f.tipo === 'QUINCENA';
    const empleado = (empleados || []).find((e) => String(e.id) === String(f.empleadoId));
    const cuentasEmpleado = useMemo(() => (Array.isArray(empleado?.datosPago) ? empleado.datosPago : []), [empleado]);
    const cuentaSeleccionada = cuentasEmpleado.find((c) => c.id === f.cuentaDestinoId) || null;
    const t = esQuincena ? { totalAsignaciones: Number(f.monto) || 0, totalDeducciones: 0, totalCobrar: Number(f.monto) || 0 } : totalesPago(f.filas);
    const conceptoQuincena = f.conceptoTexto || (f.periodoDesde && f.periodoHasta ? `Quincena del ${fechaCorta(f.periodoDesde).replace(/\//g, '-')} al ${fechaCorta(f.periodoHasta).replace(/\//g, '-')}` : 'Quincena');
    const set = (parche) => setF((x) => ({ ...x, ...parche }));
    const setFila = (i, parche) => setF((x) => ({ ...x, filas: x.filas.map((fila, j) => (j === i ? { ...fila, ...parche } : fila)) }));

    const elegirEmpleado = (nuevoId) => {
        const emp = (empleados || []).find((e) => String(e.id) === String(nuevoId));
        const lista = Array.isArray(emp?.datosPago) ? emp.datosPago : [];
        const principal = lista.find((c) => c.principal) || lista[0] || null;
        set({
            empleadoId: nuevoId,
            cuentaDestinoId: principal?.id || null,
            formaPago: principal ? (principal.tipo === 'PAGO_MOVIL' ? 'PAGO_MOVIL' : 'TRANSFERENCIA') : f.formaPago,
        });
    };

    const elegirCuenta = (cuentaId) => {
        const c = cuentasEmpleado.find((x) => x.id === cuentaId) || null;
        set({
            cuentaDestinoId: cuentaId || null,
            formaPago: c ? (c.tipo === 'PAGO_MOVIL' ? 'PAGO_MOVIL' : 'TRANSFERENCIA') : f.formaPago,
        });
    };

    const copiarCuenta = async () => {
        if (!cuentaSeleccionada) return;
        const txt = textoParaCopiarDatoPago(cuentaSeleccionada, empleado?.nombre, empleado?.cedula);
        try {
            await navigator.clipboard.writeText(txt);
            notifications.show({ color: 'teal', message: 'Datos bancarios copiados al portapapeles' });
        } catch {
            notifications.show({ color: 'orange', message: 'No se pudo copiar automáticamente' });
        }
    };

    const valido = f.empleadoId && t.totalCobrar > 0 && (esQuincena || (f.periodoDesde && f.periodoHasta && Number(f.dias) > 0));

    const guardar = async () => {
        setEnviando(true); setError(null);
        try {
            const cuerpo = {
                tipo: f.tipo, empleadoId: Number(f.empleadoId), fecha: f.fecha, periodoDesde: f.periodoDesde || undefined, periodoHasta: f.periodoHasta || undefined, dias: Number(f.dias) || undefined,
                conceptos: esQuincena ? [{ concepto: conceptoQuincena, asignacion: Number(f.monto) || 0, deduccion: 0 }] : f.filas.map((x) => ({ concepto: x.concepto, asignacion: Number(x.asignacion) || 0, deduccion: Number(x.deduccion) || 0 })),
                formaPago: esQuincena ? f.formaPago : undefined, referencia: f.referencia || undefined, conceptoTexto: esQuincena ? conceptoQuincena : undefined,
                cuentaDestino: cuentaSeleccionada || undefined,
            };
            const r = await enviar('/api/rrhh/pagos', cuerpo);
            notifications.show({ color: 'teal', title: 'Recibo registrado', message: `Imprímelo para que ${empleado?.nombre} lo firme y márcalo como firmado al archivarlo.` });
            queryClient.invalidateQueries({ queryKey: ['pagos-empleados'] });
            onClose();
            abrirReciboPdf(r.pago).catch(() => {});
        } catch (e) { setError(e.message); } finally { setEnviando(false); }
    };

    return (
        <Modal opened={opened} onClose={onClose} size="lg" title={<Text fw={800}>Nuevo recibo de pago</Text>} centered>
            <Stack gap="sm">
                <SegmentedControl fullWidth value={f.tipo} onChange={(v) => setF(reciboNuevo(v, historial))} data={Object.entries(TIPOS_PAGO).map(([value, c]) => ({ value, label: c.etiqueta }))} />
                <Select label="Empleado" withAsterisk searchable value={f.empleadoId ? String(f.empleadoId) : null} onChange={elegirEmpleado} placeholder="Elige al empleado"
                    data={(empleados || []).map((e) => ({ value: String(e.id), label: `${e.nombre} · C.I. ${e.cedula}` }))} />

                {empleado && (
                    <Paper withBorder radius="md" p="xs" bg="gray.0">
                        {cuentasEmpleado.length > 0 ? (
                            <Stack gap={6}>
                                <Select
                                    size="xs"
                                    label="Cuenta bancaria / Pago móvil destino"
                                    clearable
                                    placeholder="Selecciona dónde realizar el pago"
                                    value={f.cuentaDestinoId}
                                    onChange={elegirCuenta}
                                    data={cuentasEmpleado.map((c) => ({
                                        value: c.id,
                                        label: `${resumenDatoPago(c)}${c.principal ? ' (Principal)' : ''}`,
                                    }))}
                                />
                                {cuentaSeleccionada && (
                                    <Group justify="space-between" align="center" wrap="nowrap" gap="xs" px={4}>
                                        <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
                                            {cuentaSeleccionada.tipo === 'PAGO_MOVIL' ? <IconDeviceMobile size={16} color="var(--mantine-color-teal-7)" /> : <IconBuildingBank size={16} color="var(--mantine-color-blue-7)" />}
                                            <Box style={{ minWidth: 0 }}>
                                                <Text size="xs" fw={700} lineClamp={1}>
                                                    {cuentaSeleccionada.banco} · {cuentaSeleccionada.tipo === 'PAGO_MOVIL' ? cuentaSeleccionada.telefono : cuentaSeleccionada.numeroCuenta}
                                                </Text>
                                                <Text size="xs" c="dimmed" lineClamp={1}>
                                                    C.I. {cuentaSeleccionada.cedula || empleado.cedula}
                                                    {cuentaSeleccionada.titular ? ` · ${cuentaSeleccionada.titular}` : ''}
                                                    {cuentaSeleccionada.tipo === 'CUENTA_BANCARIA' && cuentaSeleccionada.tipoCuenta ? ` · ${cuentaSeleccionada.tipoCuenta}` : ''}
                                                </Text>
                                            </Box>
                                        </Group>
                                        <Button size="compact-xs" variant="light" color="teal" leftSection={<IconCopy size={13} />} onClick={copiarCuenta}>
                                            Copiar
                                        </Button>
                                    </Group>
                                )}
                            </Stack>
                        ) : (
                            <Group justify="space-between" wrap="wrap" gap="xs">
                                <Text size="xs" c="dimmed">Este empleado aún no tiene cuenta bancaria ni pago móvil registrado.</Text>
                                <Anchor component={Link} href={`/superuser/rrhh/empleados/${empleado.id}`} size="xs" fw={700} target="_blank">
                                    Agregar en su ficha
                                </Anchor>
                            </Group>
                        )}
                    </Paper>
                )}
                <Group grow align="flex-start">
                    <TextInput type="date" label="Fecha del recibo" value={f.fecha} onChange={(e) => set({ fecha: e.currentTarget.value })} />
                    <TextInput type="date" label={esQuincena ? 'Quincena desde' : 'Desde'} withAsterisk={!esQuincena} value={f.periodoDesde} onChange={(e) => set({ periodoDesde: e.currentTarget.value })} />
                    <TextInput type="date" label={esQuincena ? 'Quincena hasta' : 'Hasta'} withAsterisk={!esQuincena} value={f.periodoHasta} onChange={(e) => set({ periodoHasta: e.currentTarget.value })} />
                </Group>
                {!esQuincena && f.periodoDesde && f.periodoHasta && <Text size="sm" fw={700} c="blue.9">{textoPeriodo(f.periodoDesde, f.periodoHasta)}</Text>}

                {esQuincena ? (
                    <>
                        <NumberInput label="Monto (Bs)" withAsterisk min={0} decimalScale={2} thousandSeparator="." decimalSeparator="," hideControls value={f.monto} onChange={(v) => set({ monto: v })} />
                        <TextInput label="Por concepto de" value={f.conceptoTexto} onChange={(e) => set({ conceptoTexto: e.currentTarget.value })} placeholder={conceptoQuincena} maxLength={250} />
                        <Group grow align="flex-start">
                            <Select label="¿Cómo se pagó?" allowDeselect={false} value={f.formaPago} onChange={(v) => set({ formaPago: v })} data={Object.entries(FORMAS_PAGO_ACTIVAS).map(([value, label]) => ({ value, label }))} />
                            <TextInput label="Referencia (opcional)" value={f.referencia} onChange={(e) => set({ referencia: e.currentTarget.value })} maxLength={100} />
                        </Group>
                        {t.totalCobrar > 0 && <Text size="sm" c="dimmed">La cantidad de: <b>{montoEnLetras(t.totalCobrar)}</b></Text>}
                    </>
                ) : (
                    <>
                        <NumberInput label="Días trabajados" withAsterisk min={1} max={31} allowDecimal={false} value={f.dias} onChange={(v) => set({ dias: v })} w={160} />
                        <Stack gap={6}>
                            <Text size="sm" fw={600}>Conceptos (los montos son editables)</Text>
                            {f.filas.map((fila, i) => (
                                <Group key={i} gap="xs" wrap="wrap" align="flex-end">
                                    <TextInput style={{ flex: '1 1 180px' }} placeholder="Concepto" value={fila.concepto} onChange={(e) => setFila(i, { concepto: e.currentTarget.value })} maxLength={120} />
                                    <NumberInput style={{ flex: '1 1 110px' }} placeholder="Asignación" min={0} decimalScale={2} thousandSeparator="." decimalSeparator="," hideControls value={fila.asignacion} onChange={(v) => setFila(i, { asignacion: v })} />
                                    <NumberInput style={{ flex: '1 1 110px' }} placeholder="Deducción" min={0} decimalScale={2} thousandSeparator="." decimalSeparator="," hideControls value={fila.deduccion} onChange={(v) => setFila(i, { deduccion: v })} />
                                    <ActionIcon variant="subtle" color="red" onClick={() => setF((x) => ({ ...x, filas: x.filas.filter((_, j) => j !== i) }))} disabled={f.filas.length <= 1}><IconTrash size={16} /></ActionIcon>
                                </Group>
                            ))}
                            <Button variant="subtle" size="compact-sm" leftSection={<IconPlus size={14} />} onClick={() => setF((x) => ({ ...x, filas: [...x.filas, { concepto: '', asignacion: '', deduccion: '' }] }))} w="fit-content">Agregar concepto</Button>
                        </Stack>
                    </>
                )}

                <Alert color="blue" variant="light" title={`Total a cobrar: Bs ${nf(t.totalCobrar)}`}>
                    {!esQuincena && <Text size="xs">Asignaciones Bs {nf(t.totalAsignaciones)} − deducciones Bs {nf(t.totalDeducciones)}.</Text>}
                    <Text size="xs">El recibo se abre en PDF para imprimirlo, que el empleado lo firme y se archive. Luego lo marcas como firmado aquí.</Text>
                </Alert>
                {error && <Alert color="red">{error}</Alert>}
                <Group justify="flex-end">
                    <Button variant="default" onClick={onClose}>Cancelar</Button>
                    <Button leftSection={<IconCheck size={18} />} loading={enviando} disabled={!valido} onClick={guardar}>Registrar y abrir PDF</Button>
                </Group>
            </Stack>
        </Modal>
    );
}

export default function PagosEmpleadosPage() {
    const router = useRouter();
    const volver = useVolver('/superuser/rrhh');
    const queryClient = useQueryClient();
    const [tipo, setTipo] = useState('TODOS');
    const [empleadoId, setEmpleadoId] = useState(null);
    const [estado, setEstado] = useState(null);
    const [desde, setDesde] = useState('');
    const [hasta, setHasta] = useState('');
    const [nuevo, setNuevo] = useState(false);
    const [aAnular, setAAnular] = useState(null);
    const [motivo, setMotivo] = useState('');

    const qs = useMemo(() => {
        const p = new URLSearchParams();
        if (tipo !== 'TODOS') p.set('tipo', tipo);
        if (empleadoId) p.set('empleadoId', empleadoId);
        if (estado) p.set('estado', estado);
        if (desde) p.set('desde', desde);
        if (hasta) p.set('hasta', hasta);
        return p.toString();
    }, [tipo, empleadoId, estado, desde, hasta]);

    const { data: pagos, isLoading, error } = useQuery({ queryKey: ['pagos-empleados', qs], queryFn: () => pedir(`/api/rrhh/pagos?${qs}`) });
    const { data: empleados } = useQuery({ queryKey: ['pagos-empleados-lista'], staleTime: 60_000, queryFn: () => pedir('/api/rrhh/pagos/empleados') });
    const total = (pagos || []).filter((p) => p.estado !== 'ANULADO').reduce((a, p) => a + Number(p.totalCobrar), 0);

    const anular = async () => {
        try {
            await enviar(`/api/rrhh/pagos/${aAnular.id}/anular`, { motivo });
            notifications.show({ color: 'teal', message: 'Recibo anulado' });
            setAAnular(null); setMotivo('');
            queryClient.invalidateQueries({ queryKey: ['pagos-empleados'] });
        } catch (e) { notifications.show({ color: 'red', message: e.message }); }
    };
    const marcarFirmado = async (p) => {
        try {
            await enviar(`/api/rrhh/pagos/${p.id}/confirmar`, {});
            notifications.show({ color: 'teal', message: 'Recibo marcado como firmado' });
            queryClient.invalidateQueries({ queryKey: ['pagos-empleados'] });
        } catch (e) { notifications.show({ color: 'red', message: e.message }); }
    };
    const verPdf = (p) => abrirReciboPdf(p).catch((e) => notifications.show({ color: 'red', message: e.message || 'No se pudo generar el PDF' }));

    return (
        <Box p={{ base: 'sm', sm: 'lg' }} maw={1200} mx="auto">
            <Group justify="space-between" mb="md" wrap="wrap">
                <Group gap="sm">
                    <Button variant="subtle" color="gray.2" leftSection={<IconArrowLeft size={18} />} onClick={volver}>Personal</Button>
                    <Title order={2} c="white">Pagos a empleados</Title>
                </Group>
                <Button leftSection={<IconPlus size={18} />} onClick={() => setNuevo(true)}>Nuevo recibo</Button>
            </Group>

            <Paper withBorder radius="lg" p="md" mb="md">
                <Stack gap="sm">
                    <SegmentedControl value={tipo} onChange={setTipo} data={[{ value: 'TODOS', label: 'Todos' }, ...Object.entries(TIPOS_PAGO).map(([value, c]) => ({ value, label: c.etiqueta }))]} />
                    <Group grow align="flex-end">
                        <Select label="Empleado" clearable searchable value={empleadoId} onChange={setEmpleadoId} data={(empleados || []).map((e) => ({ value: String(e.id), label: e.nombre }))} placeholder="Todos" />
                        <Select label="Estado" clearable value={estado} onChange={setEstado} data={Object.entries(ESTADOS_PAGO).map(([value, c]) => ({ value, label: c.etiqueta }))} placeholder="Todos" />
                        <TextInput type="date" label="Desde" value={desde} onChange={(e) => setDesde(e.currentTarget.value)} />
                        <TextInput type="date" label="Hasta" value={hasta} onChange={(e) => setHasta(e.currentTarget.value)} />
                    </Group>
                </Stack>
            </Paper>

            {error && <Alert color="red" mb="md">{error.message}</Alert>}
            {isLoading ? <Group justify="center" py="xl"><Loader /></Group> : (
                <Paper withBorder radius="lg" p="md">
                    <Table.ScrollContainer minWidth={760}>
                        <Table striped verticalSpacing="xs">
                            <Table.Thead><Table.Tr><Table.Th>Fecha</Table.Th><Table.Th>Tipo</Table.Th><Table.Th>Empleado</Table.Th><Table.Th>Período</Table.Th><Table.Th ta="right">Total (Bs)</Table.Th><Table.Th>Estado</Table.Th><Table.Th /></Table.Tr></Table.Thead>
                            <Table.Tbody>
                                {(pagos || []).map((p) => (
                                    <Table.Tr key={p.id}>
                                        <Table.Td>{fechaCorta(p.fecha)}</Table.Td>
                                        <Table.Td><Badge variant="light" color={TIPOS_PAGO[p.tipo]?.color}>{TIPOS_PAGO[p.tipo]?.etiqueta}</Badge></Table.Td>
                                        <Table.Td>
                                            <Text size="sm" fw={600}>{p.empleadoNombre}</Text>
                                            <Text size="xs" c="dimmed">C.I. {p.cedula}</Text>
                                            {p.cuentaDestino && <Text size="xs" c="blue.7" lineClamp={1}>{resumenDatoPago(p.cuentaDestino)}</Text>}
                                        </Table.Td>
                                        <Table.Td><Text size="xs">{p.periodoDesde && p.periodoHasta ? `${fechaCorta(p.periodoDesde)} al ${fechaCorta(p.periodoHasta)}` : '—'}</Text></Table.Td>
                                        <Table.Td ta="right" fw={700}>{nf(p.totalCobrar)}</Table.Td>
                                        <Table.Td>
                                            <Badge color={ESTADOS_PAGO[p.estado]?.color}>{ESTADOS_PAGO[p.estado]?.etiqueta}</Badge>
                                            {p.estado === 'CONFIRMADO' && p.confirmadoAt && <Text size="xs" c="dimmed">{new Date(p.confirmadoAt).toLocaleString('es-VE', { timeZone: 'America/Caracas', dateStyle: 'short', timeStyle: 'short' })}</Text>}
                                        </Table.Td>
                                        <Table.Td>
                                            <Group gap={4} wrap="nowrap" justify="flex-end">
                                                {p.estado === 'PENDIENTE' && <Tooltip label="Marcar como firmado y archivado"><ActionIcon variant="light" color="teal" onClick={() => marcarFirmado(p)}><IconCheck size={18} /></ActionIcon></Tooltip>}
                                                <Tooltip label="PDF para imprimir"><ActionIcon variant="light" onClick={() => verPdf(p)}><IconFileTypePdf size={18} /></ActionIcon></Tooltip>
                                                {p.estado !== 'ANULADO' && <Tooltip label="Anular"><ActionIcon variant="subtle" color="red" onClick={() => setAAnular(p)}><IconBan size={18} /></ActionIcon></Tooltip>}
                                            </Group>
                                        </Table.Td>
                                    </Table.Tr>
                                ))}
                                {!pagos?.length && <Table.Tr><Table.Td colSpan={7} ta="center" c="dimmed">No hay recibos con estos filtros.</Table.Td></Table.Tr>}
                            </Table.Tbody>
                        </Table>
                    </Table.ScrollContainer>
                    {pagos?.length > 0 && <Text ta="right" fw={700} mt="sm">Total (sin anulados): Bs {nf(total)}</Text>}
                </Paper>
            )}

            <FormularioRecibo opened={nuevo} onClose={() => setNuevo(false)} empleados={empleados} historial={pagos} />
            <Modal opened={Boolean(aAnular)} onClose={() => setAAnular(null)} centered title={<Text fw={800}>Anular recibo</Text>}>
                <Stack>
                    <Text size="sm">{aAnular?.empleadoNombre} · {TIPOS_PAGO[aAnular?.tipo]?.etiqueta} · Bs {nf(aAnular?.totalCobrar)}. No se borra: queda en el histórico como anulado.</Text>
                    <Textarea label="Motivo" withAsterisk minRows={2} value={motivo} onChange={(e) => setMotivo(e.currentTarget.value)} maxLength={250} />
                    <Group justify="flex-end"><Button variant="default" onClick={() => setAAnular(null)}>Cancelar</Button><Button color="red" disabled={motivo.trim().length < 5} onClick={anular}>Anular</Button></Group>
                </Stack>
            </Modal>
        </Box>
    );
}
