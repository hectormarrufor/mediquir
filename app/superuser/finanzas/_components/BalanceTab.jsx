'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Alert, Anchor, Badge, Box, Card, Center, Divider, Grid, Group, Paper, ScrollArea, SegmentedControl, Select, SimpleGrid, Skeleton, Stack, Table, Text, ThemeIcon, Title, Tooltip, UnstyledButton } from '@mantine/core';
import { LineChart, BarChart, DonutChart } from '@mantine/charts';
import { DatePickerInput } from '@mantine/dates';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import dayjs from 'dayjs';
import { IconInfoCircle, IconAlertTriangle, IconArrowDownRight, IconArrowUpRight, IconBuildingWarehouse, IconChevronRight, IconPercentage, IconReceiptTax, IconScale, IconUsers, IconWallet } from '@tabler/icons-react';
import { aBolivares } from '@/app/constants/facturacion';
import { formatearFecha } from '@/app/constants/hora';
import { useTasaBcv } from '@/hooks/useTasaBcv';

const usd = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtUsd = (v) => `${Number(v) < 0 ? '-' : ''}$${usd.format(Math.abs(Number(v) || 0))}`;
const fmtBs = (v) => `Bs ${new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v) || 0)}`;
const COLORES = ['brand.6', 'accent.6', 'teal.6', 'grape.6', 'yellow.6', 'cyan.6', 'orange.6', 'pink.6'];
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

function rangoDe(p) {
    const hoy = dayjs();
    if (p === 'MES') return [hoy.startOf('month').toDate(), hoy.endOf('month').toDate()];
    if (p === 'MES_ANT') { const m = hoy.subtract(1, 'month'); return [m.startOf('month').toDate(), m.endOf('month').toDate()]; }
    return [hoy.startOf('year').toDate(), hoy.endOf('year').toDate()];
}

async function pedirJson(url) {
    const res = await fetch(url);
    const cuerpo = await res.json().catch(() => null);
    if (!res.ok) throw new Error(cuerpo?.error || 'No se pudo cargar');
    return cuerpo;
}

// Con `href`, tocar el indicador lleva al módulo donde está el detalle de ese número (flecha a la derecha)
function Indicador({ icono: Icono, color, titulo, valor, detalle, colorValor, cargando, href, verEn }) {
    const tarjeta = (
        <Card withBorder radius="lg" p="md" h="100%" style={{ boxShadow: 'var(--mm-shadow-card)', transition: 'transform .15s ease' }}
            onMouseEnter={href ? (e) => { e.currentTarget.style.transform = 'translateY(-2px)'; } : undefined} onMouseLeave={href ? (e) => { e.currentTarget.style.transform = 'none'; } : undefined}>
            <Group wrap="nowrap" align="flex-start">
                <ThemeIcon size={44} radius="md" variant="light" color={color}><Icono size={24} /></ThemeIcon>
                <Box style={{ minWidth: 0 }}>
                    <Text size="xs" c="dimmed" fw={700} tt="uppercase">{titulo}</Text>
                    {cargando ? <Skeleton h={28} w={110} mt={4} /> : <Text fz={24} fw={800} lh={1.2} c={colorValor || 'navy.9'}>{valor}</Text>}
                    {detalle && !cargando && <Text size="xs" c="dimmed">{detalle}</Text>}
                    {href && verEn && <Text size="xs" c="blue.7" fw={700} mt={2}>Ver en {verEn}</Text>}
                </Box>
                {href && <IconChevronRight size={18} color="var(--mantine-color-gray-5)" style={{ marginLeft: 'auto', flexShrink: 0, alignSelf: 'center' }} />}
            </Group>
        </Card>
    );
    return href ? <UnstyledButton component={Link} href={href} style={{ display: 'block', height: '100%' }}>{tarjeta}</UnstyledButton> : tarjeta;
}

function Tarjeta({ titulo, children, cargando, vacio }) {
    return (
        <Paper withBorder radius="lg" p="md" h="100%" style={{ boxShadow: 'var(--mm-shadow-card)' }}>
            <Title order={5} c="navy.9" mb="sm">{titulo}</Title>
            {cargando ? <Skeleton h={230} /> : vacio ? <Center h={230}><Text size="sm" c="dimmed">Sin datos en este periodo.</Text></Center> : children}
        </Paper>
    );
}

function Dona({ filas }) {
    const datos = filas.slice(0, 8).map((f, i) => ({ name: f.nombre || f.metodo, value: Number(f.monto.toFixed(2)), color: COLORES[i % COLORES.length] }));
    const total = datos.reduce((a, d) => a + d.value, 0);
    return (
        <Group justify="center" wrap="wrap" gap="lg">
            <DonutChart data={datos} size={160} thickness={24} withTooltip tooltipDataSource="segment" chartLabel={fmtUsd(total)} valueFormatter={(v) => fmtUsd(v)} />
            <Stack gap={5} style={{ flex: 1, minWidth: 140 }}>
                {datos.map((d) => (
                    <Group key={d.name} gap={8} wrap="nowrap" justify="space-between">
                        <Group gap={8} wrap="nowrap" style={{ minWidth: 0 }}><Box w={11} h={11} bg={d.color} style={{ borderRadius: 3, flexShrink: 0 }} /><Text size="xs" lineClamp={1}>{d.name}</Text></Group>
                        <Text size="xs" fw={700} style={{ flexShrink: 0 }}>{fmtUsd(d.value)}</Text>
                    </Group>
                ))}
            </Stack>
        </Group>
    );
}

// Balance del periodo: resultado (ingresos - gastos), posición actual, IVA y gráficos
export default function BalanceTab() {
    const { tasa } = useTasaBcv();
    const queryClient = useQueryClient();
    const [periodo, setPeriodo] = useState('MES');
    const [rango, setRango] = useState(rangoDe('MES'));
    const [filtroCategoria, setFiltroCategoria] = useState(null);
    const [guardandoCategoria, setGuardandoCategoria] = useState(null);
    useEffect(() => { if (periodo !== 'RANGO') setRango(rangoDe(periodo)); }, [periodo]);

    const [d1, d2] = rango;
    const listo = Boolean(d1 && d2);
    const desde = listo ? dayjs(d1).format('YYYY-MM-DD') : null;
    const hasta = listo ? dayjs(d2).format('YYYY-MM-DD') : null;
    useEffect(() => { setFiltroCategoria(null); }, [desde, hasta]);
    const { data, isLoading, error } = useQuery({ queryKey: ['balance', desde, hasta], enabled: listo, queryFn: () => pedirJson(`/api/finanzas/balance?desde=${desde}&hasta=${hasta}`) });
    const { data: categorias = [] } = useQuery({ queryKey: ['categoriasFinancieras'], queryFn: () => pedirJson('/api/finanzas/categorias'), staleTime: 60_000 });
    const categoriasGasto = useMemo(() => (categorias || []).filter((c) => c.tipo === 'GASTO'), [categorias]);

    // Cambiar la categoría de un gasto ya registrado, desde el mismo Balance.
    const cambiarCategoria = async (gasto, categoriaId) => {
        if (!categoriaId || Number(categoriaId) === Number(gasto.categoriaId)) return;
        setGuardandoCategoria(gasto.id);
        try {
            const res = await fetch(`/api/finanzas/movimientos/${gasto.id}`, {
                method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ categoriaId }),
            });
            const cuerpo = await res.json().catch(() => null);
            if (!res.ok) throw new Error(cuerpo?.error || 'No se pudo cambiar la categoría');
            notifications.show({ color: 'teal', message: `Categoría: ${cuerpo.categoria || 'actualizada'}`, autoClose: 2200 });
            queryClient.invalidateQueries({ queryKey: ['balance'] });
            queryClient.invalidateQueries({ queryKey: ['movimientos'] });
        } catch (e) {
            notifications.show({ color: 'red', title: 'No se pudo categorizar', message: e.message });
        } finally {
            setGuardandoCategoria(null);
        }
    };

    // Hasta ~2 meses se grafica día por día; un rango más largo (p. ej. "Este año") se agrupa por mes.
    // Antes se cortaba en 92 días y "Este año" solo mostraba enero a marzo.
    const totalDias = listo ? dayjs(d2).diff(dayjs(d1), 'day') + 1 : 0;
    const porMesEnGrafico = totalDias > 62;
    const serieDia = useMemo(() => {
        if (!listo) return [];
        const filas = data?.porDia || [];
        if (porMesEnGrafico) {
            const porMes = new Map();
            for (const f of filas) {
                const m = f.dia.slice(0, 7);
                const a = porMes.get(m) || { ingresos: 0, gastos: 0 };
                a.ingresos += f.ingresos; a.gastos += f.gastos;
                porMes.set(m, a);
            }
            const meses = [];
            for (let m = dayjs(d1).startOf('month'); !m.isAfter(dayjs(d2), 'month'); m = m.add(1, 'month')) {
                const a = porMes.get(m.format('YYYY-MM'));
                meses.push({ dia: `${MESES[m.month()]} ${m.format('YY')}`, Ingresos: Number((a?.ingresos || 0).toFixed(2)), Gastos: Number((a?.gastos || 0).toFixed(2)) });
            }
            return meses;
        }
        const porDia = new Map(filas.map((d) => [d.dia, d]));
        return Array.from({ length: totalDias }, (_, i) => {
            const dia = dayjs(d1).add(i, 'day'); const d = porDia.get(dia.format('YYYY-MM-DD'));
            return { dia: dia.format('DD/MM'), Ingresos: Number((d?.ingresos || 0).toFixed(2)), Gastos: Number((d?.gastos || 0).toFixed(2)) };
        });
    }, [data, d1, d2, listo, totalDias, porMesEnGrafico]);
    const serieMes = (data?.mensual || []).map((m) => ({ mes: `${MESES[Number(m.mes.slice(5, 7)) - 1]} ${m.mes.slice(2, 4)}`, Ingresos: Number(m.ingresos.toFixed(2)), Gastos: Number(m.gastos.toFixed(2)) }));

    const k = data?.kpi; const p = data?.posicion; const iva = data?.iva;
    const positivo = (k?.utilidad || 0) >= 0;
    const gastosTotal = Number(k?.gastos) || 0;
    const totalMovsGasto = (data?.gastosPorCategoria || []).reduce((a, c) => a + (Number(c.movs) || 0), 0);
    const gastosDetalle = data?.detalleGastos || [];
    const gastosFiltrados = filtroCategoria ? gastosDetalle.filter((g) => g.categoria === filtroCategoria) : gastosDetalle;
    const totalFiltrado = gastosFiltrados.reduce((a, g) => a + (Number(g.montoUsd) || 0), 0);

    return (
        <Stack gap="lg">
            <Group gap="sm" wrap="wrap">
                <SegmentedControl color="navy.9" value={periodo} onChange={setPeriodo} data={[{ value: 'MES', label: 'Este mes' }, { value: 'MES_ANT', label: 'Mes pasado' }, { value: 'ANIO', label: 'Este año' }, { value: 'RANGO', label: 'Rango' }]} />
                {periodo === 'RANGO' && <DatePickerInput type="range" valueFormat="DD/MM/YYYY" value={rango} onChange={setRango} placeholder="Elige el rango" minDate={new Date(2026, 10, 1)} maxDate={new Date()} clearable w={{ base: '100%', sm: 280 }} />}
            </Group>

            <Alert color="blue" variant="light" icon={<IconInfoCircle size={18} />} title="El balance se toma desde el 1 de noviembre de 2026">
                Los ingresos y gastos (y el IVA del periodo) se cuentan a partir del 1 de noviembre de 2026; lo anterior no se muestra. Las cuentas por cobrar y por pagar figuran completas.
                {data?.recortado ? ' El periodo elegido empieza antes: se muestra solo desde el 1 de noviembre.' : ''}
            </Alert>

            {error && <Alert color="red" icon={<IconAlertTriangle size={18} />}>{error.message}</Alert>}

            {data?.antesDelInicio && <Center py={50}><Text c="dimmed" ta="center">No hay ingresos ni gastos antes del 1 de noviembre de 2026. Elige un periodo desde esa fecha.</Text></Center>}

            {!data?.antesDelInicio && (
            <SimpleGrid cols={{ base: 1, xs: 2, lg: 4 }} spacing="md">
                <Indicador icono={IconArrowUpRight} color="teal" titulo="Ingresos" href="/superuser/finanzas?tab=movimientos" verEn="Movimientos de caja" cargando={isLoading} valor={fmtUsd(k?.ingresos)} detalle={tasa ? fmtBs(aBolivares(k?.ingresos || 0, tasa)) : 'Cobros del periodo, sin IVA'} />
                <Indicador icono={IconArrowDownRight} color="red" titulo="Gastos" href="/superuser/finanzas?tab=movimientos" verEn="Movimientos de caja" cargando={isLoading} valor={fmtUsd(k?.gastos)} detalle={tasa ? fmtBs(aBolivares(k?.gastos || 0, tasa)) : undefined} />
                <Indicador icono={IconScale} color={positivo ? 'teal' : 'red'} titulo="Utilidad del periodo" href="/superuser/finanzas?tab=movimientos" verEn="Movimientos de caja" cargando={isLoading} valor={fmtUsd(k?.utilidad)} colorValor={positivo ? 'teal.7' : 'red.7'} detalle="Ingresos - gastos" />
                <Indicador icono={IconPercentage} color="grape" titulo="Margen" href="/superuser/finanzas?tab=movimientos" verEn="Movimientos de caja" cargando={isLoading} valor={`${k?.margen ?? 0}%`} detalle={`${k?.movimientos ?? 0} movimientos`} />
            </SimpleGrid>
            )}

            <SimpleGrid cols={{ base: 1, xs: 2, lg: 4 }} spacing="md">
                <Indicador icono={IconBuildingWarehouse} color="blue" titulo="Inventario a costo" href="/superuser/inventario/productos" verEn="Inventario" cargando={isLoading} valor={fmtUsd(p?.inventario)} detalle="Existencia x costo" />
                <Indicador icono={IconUsers} color="orange" titulo="Por cobrar" href="/superuser/cxc" verEn="Cuentas por cobrar" cargando={isLoading} valor={fmtUsd(p?.porCobrar)} detalle="Lo que te deben hoy" />
                <Indicador icono={IconWallet} color="red" titulo="Por pagar" href="/superuser/compras?vista=por_pagar" verEn="Compras · Cuentas por pagar" cargando={isLoading} valor={fmtUsd(p?.porPagar)} detalle="Lo que debes hoy" />
                <Indicador icono={IconReceiptTax} color="cyan" titulo="IVA del periodo" href="/superuser/finanzas?tab=cierre" verEn="Libros y retenciones" cargando={isLoading} valor={fmtUsd(Math.abs(iva?.aPagar || 0))} detalle={`${(iva?.aPagar || 0) >= 0 ? 'Por pagar' : 'A favor'} · débito ${fmtUsd(iva?.debito)} − crédito ${fmtUsd(iva?.credito)}${iva?.retenidoClientes > 0 ? ` − retenido ${fmtUsd(iva.retenidoClientes)}` : ''}`} />
            </SimpleGrid>

            {!data?.antesDelInicio && (
            <Grid gutter="lg">
                <Grid.Col span={{ base: 12, lg: 7 }}>
                    <Tarjeta titulo={`Ingresos y gastos por ${porMesEnGrafico ? 'mes' : 'día'} (USD)`} cargando={isLoading}>
                        <LineChart h={240} data={serieDia} dataKey="dia" series={[{ name: 'Ingresos', color: 'teal.6' }, { name: 'Gastos', color: 'red.6' }]} curveType="monotone" withLegend valueFormatter={(v) => fmtUsd(v)} tickLine="none" />
                    </Tarjeta>
                </Grid.Col>
                <Grid.Col span={{ base: 12, lg: 5 }}>
                    <Tarjeta titulo="Últimos 12 meses (USD)" cargando={isLoading} vacio={!serieMes.length}>
                        <BarChart h={240} data={serieMes} dataKey="mes" series={[{ name: 'Ingresos', color: 'teal.6' }, { name: 'Gastos', color: 'red.6' }]} withLegend valueFormatter={(v) => fmtUsd(v)} tickLine="none" />
                    </Tarjeta>
                </Grid.Col>
                <Grid.Col span={12}>
                    <Paper withBorder radius="lg" p="md" style={{ boxShadow: 'var(--mm-shadow-card)' }}>
                        <Group justify="space-between" mb="xs" wrap="wrap" gap="xs">
                            <Box>
                                <Title order={5} c="navy.9">Gastos por categoría</Title>
                                <Text size="xs" c="dimmed">Toca una categoría para filtrar el detalle de abajo. El porcentaje es sobre el total de gastos del periodo.</Text>
                            </Box>
                            {!isLoading && <Badge color="red" variant="light">{(data?.gastosPorCategoria || []).length} categorías · {fmtUsd(gastosTotal)}</Badge>}
                        </Group>
                        {isLoading ? <Skeleton h={180} /> : !data?.gastosPorCategoria?.length ? (
                            <Center h={140}><Text size="sm" c="dimmed">Sin gastos en este periodo.</Text></Center>
                        ) : (
                            <Table.ScrollContainer minWidth={680}>
                                <Table verticalSpacing="xs" horizontalSpacing="sm" fz="sm">
                                    <Table.Thead>
                                        <Table.Tr>
                                            <Table.Th>Categoría</Table.Th>
                                            <Table.Th ta="right">Movs.</Table.Th>
                                            <Table.Th ta="right">Monto (USD)</Table.Th>
                                            <Table.Th ta="right">% del gasto</Table.Th>
                                            <Table.Th w="30%"> </Table.Th>
                                        </Table.Tr>
                                    </Table.Thead>
                                    <Table.Tbody>
                                        {(data?.gastosPorCategoria || []).map((c, i) => {
                                            const pct = gastosTotal > 0 ? (Number(c.monto) / gastosTotal) * 100 : 0;
                                            const activa = filtroCategoria === c.nombre;
                                            return (
                                                <Table.Tr key={c.nombre} onClick={() => setFiltroCategoria(activa ? null : c.nombre)}
                                                    style={{ cursor: 'pointer', background: activa ? 'var(--mantine-color-blue-0)' : undefined }}>
                                                    <Table.Td>
                                                        <Group gap={8} wrap="nowrap">
                                                            <Box w={10} h={10} bg={COLORES[i % COLORES.length]} style={{ borderRadius: 3, flexShrink: 0 }} />
                                                            <Text fw={activa ? 800 : 600} c={activa ? 'blue.8' : undefined}>{c.nombre}</Text>
                                                            {activa && <Badge size="xs" variant="light" color="blue">filtrando</Badge>}
                                                        </Group>
                                                    </Table.Td>
                                                    <Table.Td ta="right">{Number(c.movs || 0)}</Table.Td>
                                                    <Table.Td ta="right"><Text fw={700} c="red.7">{fmtUsd(c.monto)}</Text></Table.Td>
                                                    <Table.Td ta="right">{pct.toFixed(1)}%</Table.Td>
                                                    <Table.Td>
                                                        <Box h={8} bg="gray.2" style={{ borderRadius: 999 }}>
                                                            <Box h={8} bg={COLORES[i % COLORES.length]} style={{ borderRadius: 999, width: `${Math.max(1, Math.min(100, pct))}%` }} />
                                                        </Box>
                                                    </Table.Td>
                                                </Table.Tr>
                                            );
                                        })}
                                        <Table.Tr>
                                            <Table.Td><Text fw={800}>Total</Text></Table.Td>
                                            <Table.Td ta="right"><Text fw={700}>{totalMovsGasto}</Text></Table.Td>
                                            <Table.Td ta="right"><Text fw={800} c="red.7">{fmtUsd(gastosTotal)}</Text></Table.Td>
                                            <Table.Td ta="right"><Text fw={700}>100%</Text></Table.Td>
                                            <Table.Td />
                                        </Table.Tr>
                                    </Table.Tbody>
                                </Table>
                            </Table.ScrollContainer>
                        )}
                    </Paper>
                </Grid.Col>
                <Grid.Col span={12}>
                    <Paper withBorder radius="lg" p="md" style={{ boxShadow: 'var(--mm-shadow-card)' }}>
                        <Group justify="space-between" mb="xs" wrap="wrap" gap="xs">
                            <Box>
                                <Group gap="xs" wrap="wrap">
                                    <Title order={5} c="navy.9">Gastos del periodo</Title>
                                    {filtroCategoria && <Badge color="blue" variant="light" rightSection={<Text component="span" onClick={() => setFiltroCategoria(null)} style={{ cursor: 'pointer', paddingInline: 6 }} aria-label="Quitar filtro de categoría">×</Text>}>{filtroCategoria}</Badge>}
                                </Group>
                                <Text size="xs" c="dimmed">Cambia la categoría de un gasto o de una compra con el selector. Si una compra entró como mercancía pero fue un flete o un servicio, reclasifícala aquí: el inventario no se toca.</Text>
                            </Box>
                            {!isLoading && <Badge color="red" variant="light">{gastosFiltrados.length} · {fmtUsd(totalFiltrado)}</Badge>}
                        </Group>
                        {isLoading ? <Skeleton h={240} /> : !gastosFiltrados.length ? (
                            <Center h={120}><Text size="sm" c="dimmed">{filtroCategoria ? 'Esa categoría no tiene gastos en el periodo.' : 'Sin gastos en este periodo.'}</Text></Center>
                        ) : (
                            <ScrollArea.Autosize mah={460} offsetScrollbars>
                                <Table verticalSpacing="xs" horizontalSpacing="sm" fz="sm">
                                    <Table.Thead>
                                        <Table.Tr>
                                            <Table.Th>Fecha</Table.Th>
                                            <Table.Th>Proveedor / descripción</Table.Th>
                                            <Table.Th>Categoría</Table.Th>
                                            <Table.Th ta="right">Monto (USD)</Table.Th>
                                            <Table.Th ta="right">Monto (Bs)</Table.Th>
                                        </Table.Tr>
                                    </Table.Thead>
                                    <Table.Tbody>
                                        {gastosFiltrados.map((g) => (
                                            <Table.Tr key={g.id}>
                                                <Table.Td style={{ whiteSpace: 'nowrap' }}>{formatearFecha(g.fecha)}</Table.Td>
                                                <Table.Td>
                                                    {g.facturaCompraId ? (
                                                        <Anchor component={Link} href={`/superuser/compras/${g.facturaCompraId}`} size="sm" fw={700} c="navy.9" display="block" lineClamp={1}>{g.proveedor}</Anchor>
                                                    ) : (
                                                        <Text size="sm" fw={700} c="navy.9" lineClamp={1}>{g.proveedor}</Text>
                                                    )}
                                                    <Text size="xs" c="dimmed" lineClamp={1}>{g.descripcion}{g.numeroDocumento ? ` · ${g.numeroDocumento}` : ''}</Text>
                                                </Table.Td>
                                                <Table.Td>
                                                    <Tooltip label="Esta compra entró como mercancía. Si en realidad fue un flete o un servicio, cambia su categoría aquí; el inventario y el costo no se modifican." withArrow disabled={g.esGastoEditable !== false}>
                                                        <Select
                                                            size="xs" w={210} allowDeselect={false} searchable={false}
                                                            data={(categoriasGasto || []).map((c) => ({ value: String(c.id), label: c.nombre }))}
                                                            value={g.categoriaId ? String(g.categoriaId) : null}
                                                            onChange={(v) => v && cambiarCategoria(g, v)}
                                                            disabled={guardandoCategoria === g.id}
                                                            placeholder="Sin categoría"
                                                        />
                                                    </Tooltip>
                                                </Table.Td>
                                                <Table.Td ta="right"><Text fw={700} c="red.7">−{fmtUsd(g.montoUsd)}</Text></Table.Td>
                                                <Table.Td ta="right"><Text size="xs" c="dimmed">{fmtBs(g.montoVes)}</Text></Table.Td>
                                            </Table.Tr>
                                        ))}
                                    </Table.Tbody>
                                </Table>
                            </ScrollArea.Autosize>
                        )}
                    </Paper>
                </Grid.Col>
                <Grid.Col span={{ base: 12, md: 6 }}>
                    <Tarjeta titulo="Ingresos por método de pago" cargando={isLoading} vacio={!data?.porMetodo?.length}><Dona filas={data?.porMetodo || []} /></Tarjeta>
                </Grid.Col>
                <Grid.Col span={{ base: 12, md: 6 }}>
                    <Paper withBorder radius="lg" p="md" h="100%" style={{ boxShadow: 'var(--mm-shadow-card)' }}>
                        <Group justify="space-between" mb="sm" wrap="nowrap">
                            <Title order={5} c="navy.9">Ventas y cobros del periodo</Title>
                            {!isLoading && (
                                <Badge color="teal" variant="light">
                                    {(data?.detalleVentas || []).length} · {fmtUsd((data?.detalleVentas || []).reduce((a, x) => a + (Number(x.montoUsd) || 0), 0))}
                                </Badge>
                            )}
                        </Group>
                        {isLoading ? <Skeleton h={220} /> : !(data?.detalleVentas || []).length ? (
                            <Center h={160}><Text size="sm" c="dimmed">Sin cobros de ventas en este periodo.</Text></Center>
                        ) : (
                            <ScrollArea.Autosize mah={360} offsetScrollbars>
                                <Stack gap={0}>
                                    {(data?.detalleVentas || []).map((v, idx) => (
                                        <React.Fragment key={v.id}>
                                            {idx > 0 && <Divider color="gray.2" />}
                                            <UnstyledButton
                                                component={Link}
                                                href={`/superuser/ventas/${v.ventaId}`}
                                                py={8}
                                                px={6}
                                                style={{ display: 'block', borderRadius: 8 }}
                                                onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--mantine-color-gray-0)'; }}
                                                onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
                                            >
                                                <Group justify="space-between" wrap="nowrap" gap="sm">
                                                    <Box style={{ minWidth: 0 }}>
                                                        <Text size="sm" fw={700} c="navy.9" lineClamp={1}>{v.cliente}</Text>
                                                        <Text size="xs" c="dimmed" lineClamp={1}>
                                                            {formatearFecha(v.fecha)} · {v.numeroDocumento} · {v.metodoPago}
                                                        </Text>
                                                    </Box>
                                                    <Group gap={6} wrap="nowrap" style={{ flexShrink: 0 }}>
                                                        <Box ta="right">
                                                            <Text size="sm" fw={800} c="teal.7">+{fmtUsd(v.montoUsd)}</Text>
                                                            <Text size="xs" c="dimmed">{fmtBs(v.montoVes)}</Text>
                                                        </Box>
                                                        <IconChevronRight size={16} color="var(--mantine-color-gray-5)" />
                                                    </Group>
                                                </Group>
                                            </UnstyledButton>
                                        </React.Fragment>
                                    ))}
                                </Stack>
                            </ScrollArea.Autosize>
                        )}
                    </Paper>
                </Grid.Col>
            </Grid>
            )}

            <Text size="xs" c="gray.5">Ingresos = cobros registrados en caja sin el IVA recaudado (que no es de la empresa). Los gastos incluyen el IVA pagado en las compras. Puedes cambiar la categoría de un gasto o de una compra en «Gastos del periodo»; si una compra entró como mercancía pero fue un flete o servicio, reclasifícala ahí sin tocar el inventario. La posición actual no depende del periodo elegido: lo por cobrar y por pagar figuran completos y el inventario se valora al costo registrado (es la existencia de hoy).</Text>
        </Stack>
    );
}
