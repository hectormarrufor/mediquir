'use client';

import React, { use } from 'react';
import EstadoCuentaAcciones from '../_components/EstadoCuentaAcciones';
import { useQuery } from '@tanstack/react-query';
import { 
    Box, Paper, Title, Text, Avatar, Group, Badge, Grid, 
    Tabs, Table, Stack, Center, Loader, ActionIcon, Card, Button
} from '@mantine/core';
import { useRouter } from 'next/navigation';
import { IconArrowLeft, IconArrowsExchange, IconEdit, IconReceipt2, IconAlertCircle, IconMapPin, IconPhone, IconMail, IconCash, IconBrandWhatsapp } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { formatearFecha } from '@/app/constants/hora';
import { telefonoWhatsapp } from '../_components/AccesoModal';
import TransferenciasCliente from '../../cxc/_components/TransferenciasCliente';
import { useVolver } from '@/app/helpers/useVolver';

const fmtUsd = (v) => `$${new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v) || 0)}`;
const COLOR_COBRO = { vencido: 'red', pendiente: 'orange', pagado: 'teal', anulado: 'gray' };

// Estado de cuenta del cliente: lo que debe documento por documento y sus últimos pagos
function EstadoCuenta({ cliente, router }) {
    const ec = cliente.estadoCuenta || { pendientes: [], pagos: [], total: 0 };
    const vencido = ec.pendientes.filter((p) => p.estado === 'vencido').reduce((a, p) => a + p.saldo, 0);
    const wa = telefonoWhatsapp(cliente.telefono);
    const textoWa = `Hola ${cliente.nombre || ''}, te escribimos de Mediquir. Tu saldo pendiente es de ${fmtUsd(ec.total)}: ${ec.pendientes.map((p) => `${p.numero} (${fmtUsd(p.saldo)}${p.vence ? `, vence ${formatearFecha(p.vence)}` : ''})`).join('; ')}. ¡Gracias!`;
    return (
        <Grid gutter="md">
            <Grid.Col span={{ base: 12, md: 7 }}>
                <Paper withBorder radius="md" p="md" bg="white">
                    <Group justify="space-between" mb="sm" wrap="wrap">
                        <Box>
                            <Text fw={800} c="navy.9">Documentos con saldo</Text>
                            <Text size="sm" c="dimmed">Total pendiente <b>{fmtUsd(ec.total)}</b>{vencido > 0 ? ` · vencido ${fmtUsd(vencido)}` : ''}</Text>
                        </Box>
                        <Group gap="xs">
                            <EstadoCuentaAcciones clienteId={cliente.id} />
                            {wa && ec.pendientes.length > 0 && (
                                <Button size="xs" color="green" variant="light" leftSection={<IconBrandWhatsapp size={16} />} component="a" href={`https://wa.me/${wa}?text=${encodeURIComponent(textoWa)}`} target="_blank">Enviar estado de cuenta</Button>
                            )}
                        </Group>
                    </Group>
                    {!ec.pendientes.length ? <Text c="dimmed" size="sm" py="md">Este cliente no debe nada.</Text> : (
                        <Table.ScrollContainer minWidth={520}>
                            <Table highlightOnHover verticalSpacing="xs">
                                <Table.Thead><Table.Tr><Table.Th>Documento</Table.Th><Table.Th>Emisión</Table.Th><Table.Th>Vence</Table.Th><Table.Th ta="right">Total</Table.Th><Table.Th ta="right">Saldo</Table.Th></Table.Tr></Table.Thead>
                                <Table.Tbody>
                                    {ec.pendientes.map((p) => (
                                        <Table.Tr key={p.id} style={{ cursor: 'pointer' }} onClick={() => router.push(p.manual ? '/superuser/cxc' : `/superuser/ventas/${p.id}`)}>
                                            <Table.Td fw={700}>
                                                {p.numero}
                                                {p.notasCredito?.length > 0 && (
                                                    <Stack gap={2} mt={2}>
                                                        {p.notasCredito.map((nc, idx) => (
                                                            <Text key={idx} size="xs" fw={500} c="teal.8">
                                                                {nc.numero} (-{fmtUsd(nc.montoUsd)})
                                                            </Text>
                                                        ))}
                                                    </Stack>
                                                )}
                                            </Table.Td>
                                            <Table.Td>{formatearFecha(p.fecha)}</Table.Td>
                                            <Table.Td><Text size="sm">{formatearFecha(p.vence) || '—'}</Text><Badge size="xs" variant="light" color={COLOR_COBRO[p.estado] || 'gray'}>{p.etiqueta}</Badge></Table.Td>
                                            <Table.Td ta="right">{fmtUsd(p.total)}</Table.Td>
                                            <Table.Td ta="right" fw={800} c={p.estado === 'vencido' ? 'red.7' : undefined}>{fmtUsd(p.saldo)}</Table.Td>
                                        </Table.Tr>
                                    ))}
                                </Table.Tbody>
                            </Table>
                        </Table.ScrollContainer>
                    )}
                </Paper>
            </Grid.Col>
            <Grid.Col span={{ base: 12, md: 5 }}>
                <Paper withBorder radius="md" p="md" bg="white">
                    <Text fw={800} c="navy.9" mb="sm">Últimos pagos</Text>
                    {!ec.pagos.length ? <Text c="dimmed" size="sm">Sin pagos registrados.</Text> : (
                        <Stack gap={8}>
                            {ec.pagos.map((p) => (
                                <Group key={p.id} justify="space-between" wrap="nowrap" align="flex-start">
                                    <Box style={{ minWidth: 0 }}>
                                        <Text size="sm" fw={600}>{formatearFecha(p.fecha)} · {p.metodo}</Text>
                                        <Text size="xs" c="dimmed" lineClamp={1}>{p.documento}{p.referencia ? ` · Ref ${p.referencia}` : ''}</Text>
                                    </Box>
                                    <Box ta="right" style={{ flexShrink: 0 }}>
                                        <Text size="sm" fw={700} c="green.8">{fmtUsd(p.montoUsd)}</Text>
                                        <Text size="xs" c="dimmed">Bs {Number(p.montoVes || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</Text>
                                    </Box>
                                </Group>
                            ))}
                        </Stack>
                    )}
                </Paper>
            </Grid.Col>
        </Grid>
    );
}

export default function ClienteDashboard({ params }) {
    const router = useRouter();
    const volver = useVolver('/superuser/clientes');
    const resolvedParams = use(params);
    const { id } = resolvedParams;

    const { data: cliente, isLoading, isError } = useQuery({
        queryKey: ['cliente', id],
        queryFn: async () => {
            const res = await fetch(`/api/clientes/${id}`);
            if (!res.ok) throw new Error('Error al cargar');
            return res.json();
        }
    });

    if (isLoading) return <Center h="70vh"><Loader size="xl" /></Center>;
    if (isError || !cliente) return <Center h="70vh"><Text c="red">Error cargando el perfil del cliente.</Text></Center>;

    // Cálculos Financieros
    const pedidos = cliente.pedidos || [];
    const ultimoPedido = pedidos[0]; // Como vienen ordenados DESC, el índice 0 es el último

    // Totales de TODAS sus compras (los calcula el servidor; la lista de abajo solo trae las últimas)
    const totalGastado = Number(cliente.resumen?.totalGastado) || 0;
    const deudaPendiente = Number(cliente.resumen?.deudaPendiente) || 0;

    return (
        <Box p="md" maw={1200} mx="auto">
            {/* ENCABEZADO TIPO FACEBOOK */}
            <Paper radius="md" withBorder shadow="sm" mb="xl" style={{ overflow: 'hidden' }}>
                {/* Portada (Cover) */}
                <Box h={{ base: 120, md: 200 }} bg="blue.9" pos="relative">
                    <ActionIcon 
                        pos="absolute" top={15} left={15} 
                        variant="white" color="dark" size="lg" radius="xl"
                        onClick={volver}
                    >
                        <IconArrowLeft size={20} />
                    </ActionIcon>
                    
                    {/* Avatar superpuesto (Estilo Facebook) */}
                    <Avatar 
                        src={cliente.imagen ? `${process.env.NEXT_PUBLIC_IMG_BASE}/${cliente.imagen}` : null}
                        size={140}
                        radius={140}
                        color="blue"
                        style={{ 
                            position: 'absolute', 
                            bottom: -70, 
                            left: 40, 
                            border: '5px solid white',
                            backgroundColor: 'white',
                            boxShadow: '0 4px 10px rgba(0,0,0,0.1)'
                        }}
                    >
                        {!cliente.imagen && (cliente.nombre ? cliente.nombre.charAt(0) : cliente.identificacion.charAt(0))}
                    </Avatar>
                </Box>

                {/* Info debajo de la portada */}
                <Box pt={80} pb="md" px={40}>
                    <Group justify="space-between" align="flex-start">
                        <Box>
                            <Title order={2} c="gray.9">{cliente.nombre || 'Sin Razón Social'}</Title>
                            <Group gap="xs" mt={4}>
                                <Text c="dimmed" fw={500}>{cliente.identificacion}</Text>
                            </Group>
                        </Box>
                        <ActionIcon 
                            variant="light" color="blue" size="xl" radius="md" title="Editar Cliente"
                            onClick={() => router.push(`/superuser/clientes/${cliente.id}/editar`)}
                        >
                            <IconEdit size={24} />
                        </ActionIcon>
                    </Group>
                </Box>
            </Paper>

            {/* PESTAÑAS (TABS) */}
            <Tabs defaultValue="resumen" variant="outline" radius="md">
                <Tabs.List bg="white" style={{ borderRadius: 8 }}>
                    <Tabs.Tab value="resumen" leftSection={<IconReceipt2 size={16} />}>Resumen</Tabs.Tab>
                    <Tabs.Tab value="cuenta" leftSection={<IconCash size={16} />}>Estado de cuenta</Tabs.Tab>
                    <Tabs.Tab value="transferencias" leftSection={<IconArrowsExchange size={16} />}>Transferencias</Tabs.Tab>
                    <Tabs.Tab value="historial" leftSection={<IconAlertCircle size={16} />}>Últimos pedidos</Tabs.Tab>
                </Tabs.List>

                <Tabs.Panel value="cuenta" pt="xl">
                    <EstadoCuenta cliente={cliente} router={router} />
                </Tabs.Panel>

                <Tabs.Panel value="transferencias" pt="xl">
                    <TransferenciasCliente clienteId={Number(id)} compacto />
                </Tabs.Panel>

                {/* TAB 1: RESUMEN */}
                <Tabs.Panel value="resumen" pt="xl">
                    <Grid gutter="md">
                        {/* Tarjetas Financieras */}
                        <Grid.Col span={{ base: 12, md: 8 }}>
                            <Grid gutter="md">
                                <Grid.Col span={{ base: 12, sm: 6 }}>
                                    <Card withBorder radius="md" p="xl" bg="gray.0">
                                        <Text size="sm" tt="uppercase" fw={700} c="dimmed">Total Histórico Comprado</Text>
                                        <Text fz={30} fw={900} c="blue.9">${totalGastado.toFixed(2)}</Text>
                                    </Card>
                                </Grid.Col>
                                <Grid.Col span={{ base: 12, sm: 6 }}>
                                    <Card withBorder radius="md" p="xl" bg={deudaPendiente > 0 ? 'red.0' : 'green.0'}>
                                        <Text size="sm" tt="uppercase" fw={700} c={deudaPendiente > 0 ? 'red.9' : 'green.9'}>
                                            Deuda Pendiente (Créditos)
                                        </Text>
                                        <Text fz={30} fw={900} c={deudaPendiente > 0 ? 'red.9' : 'green.9'}>
                                            ${deudaPendiente.toFixed(2)}
                                        </Text>
                                        {cliente.credito && (
                                            <Text size="xs" c="dimmed" mt={4}>
                                                Crédito B2B: {cliente.credito.diasCredito} días · {cliente.credito.activos} de {cliente.credito.maxPedidos} pedidos a crédito activos
                                            </Text>
                                        )}
                                    </Card>
                                </Grid.Col>
                                <Grid.Col span={12}>
                                    <Card withBorder radius="md" p="xl" bg="white">
                                        <Title order={5} mb="sm" c="gray.7">Último Pedido Realizado</Title>
                                        {ultimoPedido ? (
                                            <Group justify="space-between">
                                                <Box>
                                                    <Text fw={700}>Pedido {ultimoPedido.numero}</Text>
                                                    <Text size="sm" c="dimmed">{dayjs(ultimoPedido.createdAt).format('DD MMM YYYY')}</Text>
                                                </Box>
                                                <Badge color="blue">{ultimoPedido.statusDespacho}</Badge>
                                                <Text fw={800} size="lg">${Number(ultimoPedido.total).toFixed(2)}</Text>
                                                <ActionIcon variant="light" onClick={() => router.push(`/superuser/ventas/${ultimoPedido.id}`)}>
                                                    <IconArrowLeft size={16} style={{ transform: 'rotate(180deg)' }} />
                                                </ActionIcon>
                                            </Group>
                                        ) : (
                                            <Text c="dimmed">Este cliente aún no ha realizado pedidos.</Text>
                                        )}
                                    </Card>
                                </Grid.Col>
                            </Grid>
                        </Grid.Col>

                        {/* Tarjeta de Contacto */}
                        <Grid.Col span={{ base: 12, md: 4 }}>
                            <Card withBorder radius="md" p="xl" bg="white" h="100%">
                                <Title order={5} mb="lg" c="gray.7">Información de Contacto</Title>
                                <Stack gap="md">
                                    <Group wrap="nowrap">
                                        <IconMapPin size={20} color="gray" />
                                        <Text size="sm">{cliente.direccion || 'Sin dirección registrada'}</Text>
                                    </Group>
                                    <Group wrap="nowrap">
                                        <IconPhone size={20} color="gray" />
                                        <Text size="sm">{cliente.telefono || 'N/A'}</Text>
                                    </Group>
                                    <Group wrap="nowrap">
                                        <IconMail size={20} color="gray" />
                                        <Text size="sm">{cliente.email || 'N/A'}</Text>
                                    </Group>
                                </Stack>
                            </Card>
                        </Grid.Col>
                    </Grid>
                </Tabs.Panel>

                {/* TAB 2: HISTORIAL DE PEDIDOS */}
                <Tabs.Panel value="historial" pt="xl">
                    <Paper withBorder radius="md" bg="white">
                        <Table.ScrollContainer minWidth={760}><Table striped highlightOnHover bg="white">
                            <Table.Thead bg="gray.0">
                                <Table.Tr>
                                    <Table.Th>Nro Pedido</Table.Th>
                                    <Table.Th>Fecha</Table.Th>
                                    <Table.Th>Condición</Table.Th>
                                    <Table.Th>Status Pago</Table.Th>
                                    <Table.Th>Despacho</Table.Th>
                                    <Table.Th>Total</Table.Th>
                                </Table.Tr>
                            </Table.Thead>
                            <Table.Tbody>
                                {pedidos.length === 0 ? (
                                    <Table.Tr>
                                        <Table.Td colSpan={6} ta="center" py="xl">
                                            <Text c="dimmed">No hay pedidos registrados.</Text>
                                        </Table.Td>
                                    </Table.Tr>
                                ) : (
                                    pedidos.map((p) => {
                                        // Validar si tiene 15 días de vencido
                                        const vencido = p.condicionPago === 'Credito' && p.statusPago !== 'Pagado' && dayjs().isAfter(dayjs(p.fechaVencimiento));
                                        
                                        return (
                                            <Table.Tr 
                                                key={p.id} 
                                                style={{ cursor: 'pointer' }}
                                                onClick={() => router.push(`/superuser/ventas/${p.id}`)}
                                            >
                                                <Table.Td fw={700}>{p.numero}</Table.Td>
                                                <Table.Td>{dayjs(p.createdAt).format('DD/MM/YYYY')}</Table.Td>
                                                <Table.Td>
                                                    <Badge color={p.condicionPago === 'Credito' ? 'violet' : 'gray'} variant="light">
                                                        {p.condicionPago}
                                                    </Badge>
                                                </Table.Td>
                                                <Table.Td>
                                                    <Badge color={p.statusPago === 'Pagado' ? 'green' : vencido ? 'red' : 'yellow'} variant="filled">
                                                        {vencido ? 'Vencido' : p.statusPago}
                                                    </Badge>
                                                </Table.Td>
                                                <Table.Td>{p.statusDespacho}</Table.Td>
                                                <Table.Td fw={700}>${Number(p.total).toFixed(2)}</Table.Td>
                                            </Table.Tr>
                                        );
                                    })
                                )}
                            </Table.Tbody>
                        </Table></Table.ScrollContainer>
                    </Paper>
                </Tabs.Panel>
            </Tabs>
        </Box>
    );
}