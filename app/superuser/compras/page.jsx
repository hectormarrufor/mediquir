'use client';

import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
    ActionIcon, Box, Title, Paper, Table, Badge, Group, Text, TextInput, Button, SimpleGrid, Checkbox, Stack, SegmentedControl
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconSearch, IconArrowLeft, IconArrowRight, IconCalendarEvent, IconCash, IconReceiptTax, IconFileInvoice, IconFilePlus, IconCoins, IconBook2, IconReceiptOff, IconNotes, IconBuildingWarehouse } from '@tabler/icons-react';
import { useRouter } from 'next/navigation';
import PrecioVisual from '@/app/components/ui/PrecioVisual';
import NotaCompraModal from './NotaCompraModal';
import PagarRetenerModal, { estadoRetencion, saldoDe } from './_components/PagarRetenerModal';
import { fechaCaracas, formatearFecha } from '@/app/constants/hora';
import { CONFIG_FISCAL } from '@/app/constants/empresa';
import { useTasaBcv } from '@/hooks/useTasaBcv';
import { useAuth } from '@/hooks/useAuth';
import GuiaTutorial from '../_components/GuiaTutorial';
import { IconListDetails, IconPrinter } from '@tabler/icons-react';

const CompraModal = dynamic(() => import('@/app/components/admin/CompraModal'), { ssr: false });

const fmt = (n) => Number(n || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sim = (moneda) => (moneda === 'BS' ? 'Bs' : '$');
const RETENCION = {
    retenida: { color: 'teal', label: 'Retenida' },
    pendiente: { color: 'orange', label: 'Por retener' },
    sin_retener: { color: 'gray', label: 'Sin retener' },
    no_aplica: { color: 'gray', label: 'No aplica' },
    sin_iva: { color: 'gray', label: 'Sin IVA' },
    nota: { color: 'indigo', label: 'Nota de entrega' },
};
const esAgenteRet = CONFIG_FISCAL.agenteRetencionIva;
const VISTAS = {
    periodo: { titulo: 'Historial de compras y gastos', sub: 'Las facturas, notas de entrega y gastos registrados en el periodo.' },
    retenciones: { titulo: 'Retenciones de IVA', sub: 'Comprobantes de retención emitidos.' },
    por_pagar: { titulo: 'Cuentas por pagar', sub: esAgenteRet ? 'Lo que se le debe a cada proveedor: pagar y retener en un paso.' : 'Lo que se le debe a cada proveedor.' },
};

async function pedir(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error('No se pudo cargar');
    return res.json();
}

// Botón grande del inicio (como el modelo de «Registro de compras» que mandó administración)
function BotonModulo({ icono: Icono, titulo, sub, onClick, href, disabled }) {
    const contenido = (
        <Stack gap={6} align="center" justify="center" h="100%">
            <Icono size={28} />
            <Text fw={800} size="sm" ta="center" lh={1.2}>{titulo}</Text>
            {sub && <Text size="xs" ta="center" lh={1.2} c="teal.0">{sub}</Text>}
        </Stack>
    );
    const props = { color: 'teal', h: 112, radius: 'lg', fullWidth: true, disabled, styles: { label: { whiteSpace: 'normal', width: '100%' } } };
    return href ? <Button component={Link} href={href} {...props}>{contenido}</Button> : <Button onClick={onClick} {...props}>{contenido}</Button>;
}

// Registro de compras: al entrar, botones para cada cosa y un resumen de documentos; cada botón abre SOLO lo suyo
// (historial, retenciones de IVA o cuentas por pagar). Los gastos se registran aparte de las compras de mercancía.
export default function ComprasDashboardPage() {
    const router = useRouter();
    const { esVendedor } = useAuth();
    const queryClient = useQueryClient();

    const [vista, setVista] = useState(null); // null = inicio · periodo | retenciones | por_pagar
    const [subRet, setSubRet] = useState('pendientes'); // dentro de Retenciones: pendientes | emitidos
    // Por defecto, el mes en curso (antes solo hoy: la lista casi siempre salía vacía)
    const [fechaInicio, setFechaInicio] = useState(`${fechaCaracas().slice(0, 8)}01`);
    const [fechaFin, setFechaFin] = useState(fechaCaracas());
    const [search, setSearch] = useState('');
    const [monedaFiltro, setMonedaFiltro] = useState('todas'); // todas | USD | BS
    const [tipoFiltro, setTipoFiltro] = useState('todos'); // todos | FACTURA | NOTA_ENTREGA | GASTO
    const [notaDe, setNotaDe] = useState(null); // factura de compra a la que se le registra una nota del proveedor
    const [gastoAbierto, setGastoAbierto] = useState(false); // registrar un gasto (no afecta el inventario)
    const [compraAbierta, setCompraAbierta] = useState(false); // registrar una compra de mercancía
    const [seleccion, setSeleccion] = useState([]); // facturas de UN proveedor para pagar o retener juntas
    const [accion, setAccion] = useState(null); // { modo: 'pagar' | 'retener', facturas }

    // Enlaces de afuera: ?vista=periodo|retenciones|por_pagar
    useEffect(() => {
        const v = new URLSearchParams(window.location.search).get('vista');
        if (v === 'falta_retener') setVista('retenciones');
        else if (VISTAS[v]) setVista(v);
    }, []);

    // Tasa BCV vigente (antes se descargaba el histórico completo solo para leer la última)
    const { tasa: tasaBcv } = useTasaBcv();
    const alCerrar = () => {
        queryClient.invalidateQueries({ queryKey: ['historial-compras'] });
        queryClient.invalidateQueries({ queryKey: ['compras-pendientes'] });
        queryClient.invalidateQueries({ queryKey: ['retenciones-compras'] });
        queryClient.invalidateQueries({ queryKey: ['cuentas'] });
    };

    const { data: compras, isLoading } = useQuery({
        queryKey: ['historial-compras', fechaInicio, fechaFin],
        queryFn: () => pedir(`/api/compras?fechaInicio=${fechaInicio}&fechaFin=${fechaFin}`),
    });
    // Lo pendiente (por pagar o por retener) de cualquier fecha
    const { data: pendientes } = useQuery({ queryKey: ['compras-pendientes'], enabled: !esVendedor, queryFn: () => pedir('/api/compras?pendientes=1') });
    const { data: ret } = useQuery({
        queryKey: ['retenciones-compras', fechaInicio, fechaFin], enabled: !esVendedor,
        queryFn: () => pedir(`/api/compras/retenciones?desde=${fechaInicio}&hasta=${fechaFin}`),
    });

    const porPagar = (pendientes || []).filter((c) => saldoDe(c) > 0.005)
        .sort((a, b) => String(a.proveedor?.nombre).localeCompare(String(b.proveedor?.nombre)) || String(a.fechaFactura).localeCompare(String(b.fechaFactura)));
    const faltaRetener = (pendientes || []).filter((c) => estadoRetencion(c) === 'pendiente')
        .sort((a, b) => String(a.proveedor?.nombre).localeCompare(String(b.proveedor?.nombre)) || String(a.fechaFactura).localeCompare(String(b.fechaFactura)));
    const deudaPor = (m) => porPagar.filter((c) => (c.cuentaPorPagar?.moneda || c.moneda) === m).reduce((a, c) => a + saldoDe(c), 0);
    const deudaTexto = [deudaPor('USD') > 0 && `$ ${fmt(deudaPor('USD'))}`, deudaPor('BS') > 0 && `Bs ${fmt(deudaPor('BS'))}`].filter(Boolean).join(' + ');
    const comprobantes = ret?.comprobantes || [];
    const delPeriodo = compras || [];

    const q = search.trim().toLowerCase();
    const coincide = (...campos) => !q || campos.some((x) => String(x || '').toLowerCase().includes(q));
    const base = vista === 'por_pagar' ? porPagar : vista === 'retenciones' ? faltaRetener : delPeriodo;
    const lista = base.filter((c) => {
        if (!coincide(c.numeroDocumento, c.numeroControl, c.proveedor?.nombre, c.proveedor?.identificacion, c.descripcionGasto)) return false;
        if (vista === 'periodo') {
            if (monedaFiltro !== 'todas' && c.moneda !== monedaFiltro) return false;
            if (tipoFiltro === 'GASTO' && !c.esGasto) return false;
            if (tipoFiltro === 'FACTURA' && (c.esGasto || c.tipoDocumento !== 'FACTURA')) return false;
            if (tipoFiltro === 'NOTA_ENTREGA' && (c.esGasto || c.tipoDocumento !== 'NOTA_ENTREGA')) return false;
        }
        return true;
    });
    const comprobantesFiltrados = comprobantes.filter((c) => coincide(c.comprobante, c.proveedor, c.rif, c.facturas.join(' ')));

    const totalListaUsd = lista.reduce((acc, c) => {
        const tot = Number(c.totalFinal) || 0;
        const t = Number(c.tasaCambio) > 0 ? Number(c.tasaCambio) : 1;
        return acc + (c.moneda === 'BS' ? tot / t : tot);
    }, 0);
    const totalListaBs = lista.reduce((acc, c) => {
        const tot = Number(c.totalFinal) || 0;
        const t = Number(c.tasaCambio) > 0 ? Number(c.tasaCambio) : 1;
        return acc + (c.moneda === 'BS' ? tot : tot * t);
    }, 0);

    const conCasillas = !esVendedor && (vista === 'por_pagar' || (vista === 'retenciones' && subRet === 'pendientes'));
    const proveedorSel = seleccion[0]?.proveedorId ?? null;
    const alternar = (c) => setSeleccion((prev) => (prev.some((x) => x.id === c.id) ? prev.filter((x) => x.id !== c.id) : [...prev, c]));
    const abrir = (v) => { setVista(v); setSeleccion([]); setSearch(''); setMonedaFiltro('todas'); setTipoFiltro('todos'); };
    const selConSaldo = seleccion.some((c) => saldoDe(c) > 0.005);
    const selPorRetener = seleccion.some((c) => ['pendiente', 'sin_retener'].includes(estadoRetencion(c)));

    // «No aplica retención»: la factura deja de estar por retener (por ejemplo, se pagó con la tarjeta de la empresa)
    const noAplica = async (compra) => {
        if (!window.confirm(`¿A la factura ${compra.numeroDocumento} de ${compra.proveedor?.nombre || 'este proveedor'} no se le hará retención de IVA? Dejará de salir en «Por retener».`)) return;
        try {
            const res = await fetch('/api/compras/retenciones', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ facturaId: compra.id }) });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'No se pudo cambiar');
            notifications.show({ color: 'green', message: `Factura ${compra.numeroDocumento}: no aplica retención.` });
            setSeleccion((s) => s.filter((x) => x.id !== compra.id));
            alCerrar();
        } catch (e) {
            notifications.show({ color: 'red', title: 'No se pudo cambiar', message: e.message });
        }
    };

    const formatearFechaHora = (fechaStr) => (fechaStr ? new Date(fechaStr).toLocaleString('es-VE', { timeZone: 'America/Caracas', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }) : '');

    const filaCompra = (compra) => {
        const est = estadoRetencion(compra);
        const saldo = saldoDe(compra);
        const monedaCxp = compra.cuentaPorPagar?.moneda || compra.moneda;
        const vencida = saldo > 0 && compra.cuentaPorPagar?.fechaVencimiento && String(compra.cuentaPorPagar.fechaVencimiento).slice(0, 10) < fechaCaracas();
        const comprobante = (compra.retenciones || []).find((r) => r.comprobante)?.comprobante;
        const bloqueada = proveedorSel != null && compra.proveedorId !== proveedorSel;
        const movPago = compra.movimientos?.[0];
        const tasaDoc = Number(compra.tasaCambio) > 0 ? Number(compra.tasaCambio) : 0;
        const totalNum = Number(compra.totalFinal) || 0;
        const sospechaMoneda = compra.moneda === 'USD' && totalNum >= 10000;
        const equivalenteTexto = tasaDoc > 0
            ? (compra.moneda === 'BS'
                ? `≈ $${fmt(totalNum / tasaDoc)} · Tasa ${fmt(tasaDoc)}`
                : `≈ Bs ${fmt(totalNum * tasaDoc)} · Tasa ${fmt(tasaDoc)}`)
            : null;
        const nombreRegistrador = compra.registrador?.empleado
            ? `${compra.registrador.empleado.nombre} ${compra.registrador.empleado.apellido}`.replace(/\s+/g, ' ').trim()
            : compra.registrador?.user;
        return (
            <Table.Tr key={compra.id} bg={seleccion.some((x) => x.id === compra.id) ? 'orange.0' : sospechaMoneda ? 'red.0' : undefined}>
                {conCasillas && (
                    <Table.Td w={36}>
                        <Checkbox color="orange" checked={seleccion.some((x) => x.id === compra.id)} disabled={bloqueada} onChange={() => alternar(compra)}
                            title={bloqueada ? 'Se juntan solo facturas de un mismo proveedor' : 'Elegir junto con otras facturas del proveedor'} aria-label={`Elegir ${compra.numeroDocumento}`} />
                    </Table.Td>
                )}
                <Table.Td>
                    <Text size="sm" fw={600}>{formatearFecha(compra.fechaFactura)}</Text>
                    {vista === 'periodo' && <Text size="xs" c="dimmed">Reg. {formatearFechaHora(compra.createdAt)}</Text>}
                </Table.Td>
                <Table.Td fw={700}>
                    <Group gap={6} wrap="wrap">
                        <span>{compra.tipoDocumento === 'FACTURA' ? 'Factura ' : 'Nota '}{compra.numeroDocumento}</span>
                        {compra.esGasto && <Badge size="xs" color="teal" variant="light">Gasto</Badge>}
                    </Group>
                    {compra.numeroControl && <Text size="xs" c="dimmed" fw={400}>Control: {compra.numeroControl}</Text>}
                    {compra.esGasto && compra.descripcionGasto && <Text size="xs" c="dimmed" fw={400} lineClamp={1}>{compra.descripcionGasto}</Text>}
                    {nombreRegistrador && <Text size="xs" c="dimmed" fw={400}>Por: {nombreRegistrador}</Text>}
                </Table.Td>
                <Table.Td>
                    <Text fw={600} size="sm">{compra.proveedor?.nombre}</Text>
                    <Text size="xs" c="dimmed">RIF: {compra.proveedor?.identificacion}</Text>
                </Table.Td>
                <Table.Td>
                    {compra.condicionPago === 'Contado'
                        ? (
                            <>
                                <Badge color="green" variant="light">Contado</Badge>
                                {movPago && (
                                    <Text size="xs" c="dimmed" mt={2} lineClamp={1}>
                                        {movPago.metodoPago}{movPago.referencia ? ` · Ref: ${movPago.referencia}` : ''}
                                    </Text>
                                )}
                            </>
                        )
                        : saldo > 0.005
                            ? <><Badge color={vencida ? 'red' : 'orange'} variant="light">{vencida ? 'Vencida' : 'Por pagar'}</Badge><Text size="xs" fw={700} mt={2}>{sim(monedaCxp)} {fmt(saldo)}</Text>{compra.cuentaPorPagar?.fechaVencimiento && <Text size="xs" c="dimmed">vence {formatearFecha(compra.cuentaPorPagar.fechaVencimiento)}</Text>}</>
                            : <Badge color="teal" variant="light">Pagada</Badge>}
                </Table.Td>
                <Table.Td>
                    <Badge color={RETENCION[est].color} variant="light">{RETENCION[est].label}</Badge>
                    {comprobante && <Text size="xs" c="dimmed" mt={2}>{comprobante}</Text>}
                </Table.Td>
                <Table.Td>
                    <Group gap={6} wrap="nowrap">
                        <Badge size="xs" color={compra.moneda === 'BS' ? 'teal' : 'blue'} variant="light">
                            {compra.moneda === 'BS' ? 'Bs' : 'USD'}
                        </Badge>
                        <PrecioVisual valor={compra.totalFinal} simbolo={sim(compra.moneda)} size="sm" fw={700} />
                    </Group>
                    {equivalenteTexto && <Text size="xs" c="dimmed" mt={2}>{equivalenteTexto}</Text>}
                    {sospechaMoneda && <Badge size="xs" color="red" variant="filled" mt={3}>Revisar moneda</Badge>}
                </Table.Td>
                <Table.Td>
                    <Group gap={6} justify="flex-end" wrap="nowrap">
                        {!esVendedor && vista === 'por_pagar' && saldo > 0.005 && <Button size="xs" color="teal" leftSection={<IconCash size={14} />} onClick={() => setAccion({ modo: 'pagar', facturas: [compra] })}>{esAgenteRet && ['pendiente', 'sin_retener'].includes(est) ? 'Pagar y retener' : 'Pagar'}</Button>}
                        {!esVendedor && esAgenteRet && vista !== 'por_pagar' && ['pendiente', 'sin_retener'].includes(est) && <Button size="xs" color="orange" variant={est === 'pendiente' ? 'filled' : 'light'} onClick={() => setAccion({ modo: 'retener', facturas: [compra] })}>Retener</Button>}
                        {/* Pedido de administración: un botón aparte para las facturas a las que nunca se les hará retención */}
                        {!esVendedor && esAgenteRet && vista === 'retenciones' && est === 'pendiente' && <Button size="xs" variant="default" leftSection={<IconReceiptOff size={14} />} onClick={() => noAplica(compra)}>No aplica retención</Button>}
                        {est === 'retenida' && vista !== 'por_pagar' && <Button size="xs" variant="light" color="green" onClick={() => router.push(`/superuser/compras/${compra.id}/retencion`)}>Comprobante</Button>}
                        {compra.tipoDocumento === 'FACTURA' && !esVendedor && (vista === 'periodo' || vista === 'por_pagar') && <Button size="xs" variant="subtle" color="grape" onClick={() => setNotaDe(compra)}>Nota del proveedor</Button>}
                        <Button size="xs" variant="light" color="blue" rightSection={<IconArrowRight size={14} />} onClick={() => router.push(`/superuser/compras/${compra.id}`)}>Ver</Button>
                    </Group>
                </Table.Td>
            </Table.Tr>
        );
    };

    const fechas = (
        <Group gap="xs" wrap="nowrap">
            <TextInput type="date" size="sm" label="Desde" value={fechaInicio} max={fechaFin} onChange={(e) => setFechaInicio(e.currentTarget.value)} />
            <TextInput type="date" size="sm" label="Hasta" value={fechaFin} min={fechaInicio} onChange={(e) => setFechaFin(e.currentTarget.value)} />
        </Group>
    );
    const buscador = (conFechas) => (
        <Paper p="sm" mb="md" withBorder radius="md" bg="blue.0">
            <Group justify="space-between" wrap="wrap" align="flex-end" gap="sm">
                <Group gap="sm" align="center" style={{ flex: '1 1 260px' }}>
                    <IconCalendarEvent size={20} color="#1971C2" />
                    <TextInput placeholder={vista === 'retenciones' && subRet === 'emitidos' ? 'Buscar por comprobante, proveedor o factura…' : 'Buscar por número, control o proveedor…'} style={{ flex: 1 }} size="sm"
                        leftSection={<IconSearch size={16} />} value={search} onChange={(e) => setSearch(e.currentTarget.value)} />
                </Group>
                {conFechas && fechas}
            </Group>
            {vista === 'periodo' && (
                <Group justify="space-between" wrap="wrap" gap="sm" mt="sm" pt="xs" style={{ borderTop: '1px solid rgba(25, 113, 194, 0.16)' }}>
                    <Group gap="xs" wrap="wrap">
                        <SegmentedControl
                            size="xs"
                            value={monedaFiltro}
                            onChange={setMonedaFiltro}
                            data={[
                                { value: 'todas', label: 'Todas las monedas' },
                                { value: 'USD', label: 'Solo USD ($)' },
                                { value: 'BS', label: 'Solo Bs' },
                            ]}
                        />
                        <SegmentedControl
                            size="xs"
                            value={tipoFiltro}
                            onChange={setTipoFiltro}
                            data={[
                                { value: 'todos', label: 'Todos' },
                                { value: 'FACTURA', label: 'Facturas' },
                                { value: 'NOTA_ENTREGA', label: 'Notas' },
                                { value: 'GASTO', label: 'Gastos' },
                            ]}
                        />
                    </Group>
                    <Group gap="xs" wrap="wrap">
                        <Badge color="blue" variant="light" size="md">{lista.length} doc.</Badge>
                        <Badge color="teal" variant="light" size="md">Equiv. $ {fmt(totalListaUsd)}</Badge>
                        <Badge color="gray" variant="light" size="md">Equiv. Bs {fmt(totalListaBs)}</Badge>
                    </Group>
                </Group>
            )}
        </Paper>
    );
    const tablaCompras = (vacio) => (
        <Paper withBorder radius="md" bg="white">
            <Table.ScrollContainer minWidth={1040}>
                <Table striped highlightOnHover verticalSpacing="sm">
                    <Table.Thead bg="gray.0">
                        <Table.Tr>
                            {conCasillas && <Table.Th />}
                            <Table.Th>Fecha</Table.Th><Table.Th>Documento</Table.Th><Table.Th>Proveedor</Table.Th><Table.Th>Pago</Table.Th><Table.Th>Retención</Table.Th><Table.Th>Total</Table.Th><Table.Th />
                        </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                        {vista === 'periodo' && isLoading
                            ? <Table.Tr><Table.Td colSpan={8} align="center" py="xl">Cargando…</Table.Td></Table.Tr>
                            : lista.length === 0 ? <Table.Tr><Table.Td colSpan={8} align="center" py="xl">{vacio}</Table.Td></Table.Tr> : lista.map(filaCompra)}
                    </Table.Tbody>
                </Table>
            </Table.ScrollContainer>
        </Paper>
    );

    // Resumen del periodo (sin alarmas: cuántos hay y un botón para verlos)
    const facturasMes = delPeriodo.filter((c) => !c.esGasto && c.tipoDocumento === 'FACTURA').length;
    const notasMes = delPeriodo.filter((c) => !c.esGasto && c.tipoDocumento !== 'FACTURA').length;
    const gastosMes = delPeriodo.filter((c) => c.esGasto).length;
    const resumen = [
        { doc: 'Facturas de mercancía', valor: facturasMes, ver: () => abrir('periodo') },
        { doc: 'Notas de entrega', valor: notasMes, ver: () => abrir('periodo') },
        { doc: 'Gastos', valor: gastosMes, ver: () => abrir('periodo') },
        ...(esVendedor ? [] : [
            ...((esAgenteRet || comprobantes.length > 0) ? [{ doc: 'Comprobantes de retención de IVA', valor: comprobantes.length, ver: () => { abrir('retenciones'); setSubRet('emitidos'); } }] : []),
            ...(esAgenteRet ? [{ doc: 'Facturas por retener (todas)', valor: faltaRetener.length, ver: () => { abrir('retenciones'); setSubRet('pendientes'); } }] : []),
            { doc: 'Cuentas por pagar (todas)', valor: porPagar.length, extra: deudaTexto, ver: () => abrir('por_pagar') },
        ]),
    ];
    const ultimas = [...delPeriodo].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 5);

    return (
        <Box p="md" maw={1400} mx="auto" pb={seleccion.length ? 110 : 'md'}>
            <Group justify="space-between" mb="lg" wrap="wrap" gap="sm">
                <Group gap="sm">
                    {vista && <ActionIcon variant="subtle" color="gray" size="lg" onClick={() => abrir(null)} aria-label="Volver a Registro de compras"><IconArrowLeft size={20} /></ActionIcon>}
                    <Box>
                        <Title order={2} c="white">{vista ? VISTAS[vista].titulo : 'Registro de compras'}</Title>
                        <Text size="sm" c="gray.4">{vista ? VISTAS[vista].sub : 'Facturas de proveedores, gastos, retenciones de IVA y cuentas por pagar.'}</Text>
                    </Box>
                </Group>
                {/* Guías: se abren solas la primera vez y se pueden volver a ver; «No volver a mostrar» las oculta */}
                {!vista && !esVendedor && (
                    <GuiaTutorial clave="registro-compras-v1" titulo="Cómo es el proceso de compras" textoBoton="Cómo es el proceso"
                        intro="Primero la factura (el documento), después el registro. Aquí se registran las facturas de los proveedores y los gastos, sus retenciones de IVA, lo que falta pagar y los libros."
                        pasos={[
                            { icono: IconFilePlus, titulo: '1. Llega la factura del proveedor', texto: 'Toca «Registrar factura de proveedor» y súbele la foto o el PDF: la IA lee el número, el control, el RIF, los renglones y los totales, y propone los productos. Revisa que cuadre al céntimo y registra.\nEn la misma ventana eliges cuándo se retiene el IVA: ahora, al pagar o no se retiene.', accion: { texto: 'Registrar una factura', onClick: () => setCompraAbierta(true) } },
                            { icono: IconCoins, color: 'teal', titulo: '2. Los gastos van aparte', texto: 'Lo que no es mercancía (servicios, comida, equipos, Cashea…) se registra con «Registrar gasto»: no toca el inventario pero sí entra al libro de compras.', accion: { texto: 'Registrar un gasto', onClick: () => setGastoAbierto(true) } },
                            { icono: IconReceiptTax, color: 'orange', titulo: '3. Retenciones de IVA', texto: 'En «Retenciones de IVA» → «Por retener» están las que quedaron para después. «Retener» saca el comprobante con el siguiente número (para imprimir o mandar por WhatsApp). Si a una factura no se le hará retención, «No aplica retención».', accion: { texto: 'Ir a Retenciones de IVA', onClick: () => abrir('retenciones') } },
                            { icono: IconCash, color: 'red', titulo: '4. Cuentas por pagar', texto: 'Las facturas a crédito esperan aquí. «Pagar y retener» hace las dos cosas de una vez. Si pagó otra persona y no tienes el comprobante, marca «Ya se pagó, pero no tengo el comprobante».', accion: { texto: 'Ir a Cuentas por pagar', onClick: () => abrir('por_pagar') } },
                            { icono: IconBook2, color: 'indigo', titulo: '5. Cierre de la quincena', texto: 'En «Libros de compras y ventas» eliges la quincena y descargas los libros con el formato del contador.', accion: { texto: 'Ir a los libros', onClick: () => router.push('/superuser/finanzas?tab=cierre') } },
                        ]} />
                )}
                {vista === 'retenciones' && (
                    <GuiaTutorial clave="retenciones-iva-v1" titulo="Retenciones de IVA" intro="La retención de IVA que la empresa le hace a sus proveedores."
                        pasos={[
                            { icono: IconReceiptTax, color: 'orange', titulo: 'Por retener', texto: 'Las facturas que quedaron «para retener al pagar». «Retener» genera el comprobante con el siguiente número; marca varias de un proveedor para uno solo.' },
                            { icono: IconReceiptOff, color: 'gray', titulo: 'No aplica retención', texto: 'Si a una factura nunca se le hará retención (por ejemplo, se pagó con la tarjeta de la empresa), toca «No aplica retención» y deja de salir aquí.' },
                            { icono: IconPrinter, color: 'teal', titulo: 'Comprobantes emitidos', texto: 'Los comprobantes del periodo: «Ver, imprimir o enviar» abre el comprobante para imprimirlo, descargarlo o mandarlo al proveedor por WhatsApp.' },
                        ]} />
                )}
                {vista === 'por_pagar' && (
                    <GuiaTutorial clave="cuentas-por-pagar-v1" titulo="Cuentas por pagar" intro="Lo que se le debe a cada proveedor."
                        pasos={[
                            { icono: IconCash, color: 'red', titulo: 'Pagar (y retener)', texto: '«Pagar» en una factura, o marca varias de un mismo proveedor y «Pagar y retener»: sale el comprobante de retención y el pago del total menos lo retenido, de una vez.' },
                            { icono: IconListDetails, color: 'teal', titulo: 'Sin comprobante de pago', texto: 'Si pagó otra persona y no te pasó el capture, marca «Ya se pagó, pero no tengo el comprobante»: queda anotado y con tu nombre. Pon la fecha real del pago.' },
                        ]} />
                )}
                {vista === 'periodo' && (
                    <Group gap="xs">
                        <Button color="accent.6" leftSection={<IconFilePlus size={18} />} onClick={() => setCompraAbierta(true)} disabled={!tasaBcv}>Registrar factura</Button>
                        <Button color="teal" leftSection={<IconCoins size={18} />} onClick={() => setGastoAbierto(true)} disabled={!tasaBcv}>Registrar gasto</Button>
                    </Group>
                )}
            </Group>

            {/* ---------- Inicio: botones y resumen ---------- */}
            {!vista && (
                <>
                    <SimpleGrid cols={{ base: 2, sm: 4, md: 4 }} mb="xl">
                        <BotonModulo icono={IconFilePlus} titulo="Registrar factura de proveedor" sub="Foto o PDF: la IA la lee" onClick={() => setCompraAbierta(true)} disabled={!tasaBcv} />
                        <BotonModulo icono={IconCoins} titulo="Registrar gasto" sub="Servicios, comida, equipos" onClick={() => setGastoAbierto(true)} disabled={!tasaBcv} />
                        <BotonModulo icono={IconFileInvoice} titulo="Historial de compras y gastos" onClick={() => abrir('periodo')} />
                        {!esVendedor && <BotonModulo icono={IconReceiptTax} titulo="Retenciones de IVA" onClick={() => abrir('retenciones')} />}
                        {!esVendedor && <BotonModulo icono={IconCash} titulo="Cuentas por pagar" onClick={() => abrir('por_pagar')} />}
                        {!esVendedor && <BotonModulo icono={IconNotes} titulo="Notas de crédito y débito" href="/superuser/notas" />}
                        {!esVendedor && <BotonModulo icono={IconBook2} titulo="Libros de compras y ventas" href="/superuser/finanzas?tab=cierre" />}
                        <BotonModulo icono={IconBuildingWarehouse} titulo="Proveedores" sub="Datos, deuda y retención" href="/superuser/proveedores" />
                    </SimpleGrid>

                    <Text fw={800} c="white" mb="xs" tt="uppercase" size="sm">Resumen de documentos · {formatearFecha(fechaInicio)} al {formatearFecha(fechaFin)}</Text>
                    <Paper withBorder radius="lg" mb="xl" bg="white">
                        <Table verticalSpacing="sm">
                            <Table.Thead><Table.Tr><Table.Th>Documento</Table.Th><Table.Th ta="center">Cantidad</Table.Th><Table.Th /></Table.Tr></Table.Thead>
                            <Table.Tbody>
                                {resumen.map((r) => (
                                    <Table.Tr key={r.doc}>
                                        <Table.Td fw={600}>{r.doc}{r.extra ? <Text span size="xs" c="dimmed"> · {r.extra}</Text> : null}</Table.Td>
                                        <Table.Td ta="center" fw={700}>{r.valor}</Table.Td>
                                        <Table.Td ta="right"><Button size="xs" variant="light" onClick={r.ver}>Ver</Button></Table.Td>
                                    </Table.Tr>
                                ))}
                            </Table.Tbody>
                        </Table>
                    </Paper>

                    <Text fw={800} c="white" mb="xs" tt="uppercase" size="sm">Últimos documentos registrados</Text>
                    <Paper withBorder radius="lg" bg="white">
                        {ultimas.length === 0 ? <Text c="dimmed" p="md">Todavía no hay compras registradas en este periodo.</Text> : (
                            <Table verticalSpacing="xs" highlightOnHover>
                                <Table.Tbody>
                                    {ultimas.map((c) => (
                                        <Table.Tr key={c.id} style={{ cursor: 'pointer' }} onClick={() => router.push(`/superuser/compras/${c.id}`)}>
                                            <Table.Td><Text size="sm" fw={600}>{c.esGasto ? 'Gasto' : c.tipoDocumento === 'FACTURA' ? 'Factura' : 'Nota'} {c.numeroDocumento}</Text><Text size="xs" c="dimmed">{formatearFecha(c.fechaFactura)}</Text></Table.Td>
                                            <Table.Td><Text size="sm" lineClamp={1}>{c.proveedor?.nombre}</Text></Table.Td>
                                            <Table.Td ta="right">
                                                <Group gap={6} justify="flex-end" wrap="nowrap">
                                                    <Badge size="xs" color={c.moneda === 'BS' ? 'teal' : 'blue'} variant="light">{c.moneda === 'BS' ? 'Bs' : 'USD'}</Badge>
                                                    <PrecioVisual valor={c.totalFinal} simbolo={sim(c.moneda)} size="sm" fw={700} />
                                                </Group>
                                            </Table.Td>
                                        </Table.Tr>
                                    ))}
                                </Table.Tbody>
                            </Table>
                        )}
                    </Paper>
                </>
            )}

            {/* ---------- Historial ---------- */}
            {vista === 'periodo' && <>{buscador(true)}{tablaCompras('No hay compras registradas en este periodo.')}</>}

            {/* ---------- Retenciones de IVA ---------- */}
            {vista === 'retenciones' && (
                <>
                    <SegmentedControl mb="md" value={subRet} onChange={(v) => { setSubRet(v); setSeleccion([]); }} data={[
                        { value: 'pendientes', label: `Por retener (${faltaRetener.length})` },
                        { value: 'emitidos', label: `Comprobantes emitidos (${comprobantes.length})` },
                    ]} />
                    {buscador(subRet === 'emitidos')}
                    {subRet === 'pendientes' && faltaRetener.length > 0 && <Text size="sm" c="gray.3" mb="sm"><b>Retener</b> genera el comprobante con el siguiente número (marca varias de un proveedor para uno solo). Si a una factura nunca se le hará retención, toca <b>No aplica retención</b>.</Text>}
                    {subRet === 'pendientes' && tablaCompras('No hay facturas por retener.')}
                    {subRet === 'emitidos' && (
                        <Paper withBorder radius="md" bg="white">
                            <Table.ScrollContainer minWidth={760}>
                                <Table striped highlightOnHover verticalSpacing="sm">
                                    <Table.Thead bg="gray.0">
                                        <Table.Tr><Table.Th>Comprobante</Table.Th><Table.Th>Fecha</Table.Th><Table.Th>Proveedor</Table.Th><Table.Th>Factura(s)</Table.Th><Table.Th ta="right">Retenido</Table.Th><Table.Th /></Table.Tr>
                                    </Table.Thead>
                                    <Table.Tbody>
                                        {comprobantesFiltrados.length === 0 && <Table.Tr><Table.Td colSpan={6} align="center" py="xl">No hay comprobantes de retención en este periodo.</Table.Td></Table.Tr>}
                                        {comprobantesFiltrados.map((c) => (
                                            <Table.Tr key={c.comprobante}>
                                                <Table.Td fw={700}>{c.comprobante}</Table.Td>
                                                <Table.Td>{formatearFecha(c.fecha)}</Table.Td>
                                                <Table.Td><Text size="sm" fw={600}>{c.proveedor}</Text><Text size="xs" c="dimmed">{c.rif}</Text></Table.Td>
                                                <Table.Td>{c.facturas.join(', ')}</Table.Td>
                                                <Table.Td ta="right"><Text size="sm" fw={700}>Bs {fmt(c.retenidoBs)}</Text><Text size="xs" c="dimmed">{c.porcentaje}%</Text></Table.Td>
                                                <Table.Td ta="right">
                                                    {c.facturaIds[0] && <Button size="xs" color="green" variant="light" leftSection={<IconFileInvoice size={14} />} onClick={() => router.push(`/superuser/compras/${c.facturaIds[0]}/retencion`)}>Ver, imprimir o enviar</Button>}
                                                </Table.Td>
                                            </Table.Tr>
                                        ))}
                                    </Table.Tbody>
                                </Table>
                            </Table.ScrollContainer>
                        </Paper>
                    )}
                </>
            )}

            {/* ---------- Cuentas por pagar ---------- */}
            {vista === 'por_pagar' && (
                <>
                    {buscador(false)}
                    {porPagar.length > 0 && <Text size="sm" c="gray.3" mb="sm">Total por pagar: <b>{deudaTexto}</b>. Marca varias facturas de un proveedor para {esAgenteRet ? 'pagarlas y retenerlas' : 'pagarlas'} juntas. Si quien pagó no te pasó el comprobante, igual puedes marcarlo como pagado.</Text>}
                    {tablaCompras('No se le debe nada a ningún proveedor.')}
                </>
            )}

            {seleccion.length > 0 && (
                <Paper withBorder radius="lg" p="md" shadow="lg" bg="white" style={{ position: 'fixed', left: 16, right: 16, bottom: 16, zIndex: 150, maxWidth: 1100, margin: '0 auto', borderColor: 'var(--mantine-color-orange-6)', borderWidth: 2 }}>
                    <Group justify="space-between" wrap="wrap" gap="sm">
                        <div>
                            <Text fw={800}>{seleccion.length} factura(s) de {seleccion[0].proveedor?.nombre}</Text>
                            <Text size="sm" c="dimmed">{esAgenteRet ? `Un solo comprobante de retención${vista === 'por_pagar' ? ' y un solo pago' : ''}.` : 'Pago conjunto de facturas del mismo proveedor.'}</Text>
                        </div>
                        <Group gap="xs">
                            <Button variant="default" onClick={() => setSeleccion([])}>Quitar selección</Button>
                            {esAgenteRet && vista === 'retenciones' && selPorRetener && <Button color="orange" onClick={() => setAccion({ modo: 'retener', facturas: seleccion })}>Generar un solo comprobante</Button>}
                            {vista === 'por_pagar' && selConSaldo && <Button color="teal" leftSection={<IconCash size={16} />} onClick={() => setAccion({ modo: 'pagar', facturas: seleccion })}>{esAgenteRet && selPorRetener ? 'Pagar y retener' : 'Pagar'}</Button>}
                        </Group>
                    </Group>
                </Paper>
            )}

            {accion && <PagarRetenerModal facturas={accion.facturas} modo={accion.modo} onClose={() => setAccion(null)} onListo={() => setSeleccion([])} />}
            {gastoAbierto && <CompraModal opened={gastoAbierto} iniciarComoGasto onClose={() => { setGastoAbierto(false); alCerrar(); }} tasaBcv={tasaBcv || 0} />}
            {compraAbierta && <CompraModal opened={compraAbierta} onClose={() => { setCompraAbierta(false); alCerrar(); }} tasaBcv={tasaBcv || 0} />}
            {notaDe && <NotaCompraModal opened onClose={() => setNotaDe(null)} compra={notaDe} onRegistrada={alCerrar} />}
        </Box>
    );
}
