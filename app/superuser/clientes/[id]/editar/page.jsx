'use client';

import React, { useState, useEffect, use } from 'react';
import { useForm } from '@mantine/form';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { 
    Box, Button, Group, Title, TextInput, Textarea, 
    Switch, Select, Paper, Stack, Grid, Center, Loader, Text, NumberInput 
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useRouter } from 'next/navigation';
import { IconDeviceFloppy, IconArrowLeft } from '@tabler/icons-react';
import ImageDropzone from '@/app/components/ImageDropzone';
import { useAuth } from '@/hooks/useAuth';
import { useVolver } from '@/app/helpers/useVolver';
import { useBorradorMantineForm } from '@/app/helpers/useBorradorFormulario';
import BarraBorrador from '@/app/components/ui/BarraBorrador';

export default function EditarCliente({ params }) {
    const router = useRouter();
    const queryClient = useQueryClient();
    const resolvedParams = use(params);
    const { id } = resolvedParams;
    const volver = useVolver(`/superuser/clientes/${id}`);

    const [isSubmitting, setIsSubmitting] = useState(false);
    const { rolUsuario } = useAuth();
    const esAdmin = rolUsuario === 'admin'; // solo un administrador cambia el crédito del cliente

    // Vendedores a comisión para elegir el vendedor externo del cliente
    const { data: vendedores } = useQuery({
        queryKey: ['vendedores-comision'],
        queryFn: async () => {
            const res = await fetch('/api/comisiones/vendedores');
            return res.ok ? (await res.json()).vendedores : [];
        },
    });

    // Fetch del cliente a editar
    const { data: cliente, isLoading, isError } = useQuery({
        queryKey: ['cliente', id],
        queryFn: async () => {
            const res = await fetch(`/api/clientes/${id}`);
            if (!res.ok) throw new Error('Error al cargar cliente');
            return res.json();
        }
    });

    const form = useForm({
        initialValues: {
            identificacion: '',
            nombre: '',
            telefono: '',
            email: '',
            direccion: '',
            notas: '',
            diasCredito: 7,
            maxPedidosCredito: 5,
            tarifaPrecio: 'precio6',
            vendedorComisionId: '',
            imagen: null
        },
        validate: {
            identificacion: (value) => (value.trim().length < 4 ? 'Obligatorio' : null),
            email: (value) => (value && !/^\S+@\S+\.\S+$/.test(value) ? 'Correo inválido' : null),
        }
    });

    // Cargar datos en el formulario cuando el fetch termine
    useEffect(() => {
        if (cliente) {
            form.setValues({
                identificacion: cliente.identificacion || '',
                nombre: cliente.nombre || '',
                telefono: cliente.telefono || '',
                email: cliente.email || '',
                direccion: cliente.direccion || '',
                notas: cliente.notas || '',
                diasCredito: cliente.diasCredito ?? 7,
                maxPedidosCredito: cliente.maxPedidosCredito ?? 5,
                tarifaPrecio: cliente.tarifaPrecio || 'precio6',
                vendedorComisionId: cliente.vendedorComisionId ? String(cliente.vendedorComisionId) : '',
                imagen: cliente.imagen || null
            });
        }
    }, [cliente]);

    const { hayBorrador, recuperado, limpiarBorrador, empezarDeCero } = useBorradorMantineForm({
        clave: `cliente-editar-${id}`,
        form,
        habilitado: Boolean(cliente),
    });

    if (isLoading) return <Center h="50vh"><Loader /></Center>;
    if (isError) return <Center h="50vh"><Text c="red">Error al cargar datos.</Text></Center>;

    const handleSubmit = async (values) => {
        setIsSubmitting(true);
        try {
            let payload = {
                ...values,
                email: values.email.trim() === '' ? null : values.email.trim()
            };

            // Solo subimos imagen nueva si es un archivo Blob/File
            if (values.imagen && typeof values.imagen.arrayBuffer === 'function') {
                notifications.show({ id: 'uploading', message: 'Subiendo imagen...', loading: true });
                
                const fileExt = values.imagen.name.split('.').pop();
                const uniqueName = `cliente_${values.identificacion.replace(/[^a-z0-9]/gi, '_')}_${Date.now()}.${fileExt}`;

                const resUpload = await fetch(`/api/upload?filename=${encodeURIComponent(uniqueName)}`, {
                    method: 'POST', body: values.imagen,
                });

                if (resUpload.ok) {
                    payload.imagen = uniqueName;
                    notifications.update({ id: 'uploading', title: 'Éxito', message: 'Imagen actualizada.', color: 'green' });
                }
            }

            const res = await fetch(`/api/clientes/${id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Error al actualizar');

            limpiarBorrador();
            notifications.show({ title: 'Éxito', message: 'Cliente actualizado', color: 'green' });
            queryClient.invalidateQueries({ queryKey: ['cliente', id] }); 
            queryClient.invalidateQueries({ queryKey: ['clientes'] }); 
            router.push(`/superuser/clientes/${id}`);
            
        } catch (error) {
            notifications.show({ title: 'Error', message: error.message, color: 'red' });
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <Box p="md" maw={900} mx="auto">
            <Group mb="xl">
                <Button variant="subtle" color="gray.3" leftSection={<IconArrowLeft size={16} />} onClick={volver}>
                    Volver
                </Button>
                <Title order={2} c="white">Editar cliente</Title>
            </Group>

            <Paper withBorder shadow="sm" p="xl" radius="md" bg="white">
                <BarraBorrador hayBorrador={hayBorrador} recuperado={recuperado} onEmpezarDeCero={() => empezarDeCero()} />
                <form onSubmit={form.onSubmit(handleSubmit)}>
                    <Stack gap="lg">
                        {/* Mismos campos del form original */}
                        <Grid>
                            <Grid.Col span={{ base: 12, md: 4 }}>
                                <TextInput withAsterisk label="Identificación (RIF / Cédula)" {...form.getInputProps('identificacion')} />
                            </Grid.Col>
                            <Grid.Col span={{ base: 12, md: 8 }}>
                                <TextInput label="Razón Social / Nombre" {...form.getInputProps('nombre')} />
                            </Grid.Col>
                        </Grid>

                        <Grid>
                            <Grid.Col span={{ base: 12, md: 6 }}>
                                <TextInput label="Teléfono" {...form.getInputProps('telefono')} />
                            </Grid.Col>
                            <Grid.Col span={{ base: 12, md: 6 }}>
                                <TextInput label="Correo Electrónico" {...form.getInputProps('email')} />
                            </Grid.Col>
                        </Grid>

                        <Textarea label="Dirección Fiscal o de Entrega" minRows={2} autosize {...form.getInputProps('direccion')} />


                        <Paper withBorder p="md" radius="md" bg="gray.0">
                            <Title order={5} mb={4} c="gray.7">Crédito en el portal B2B</Title>
                            <Text size="xs" c="dimmed" mb="md">
                                Lo que el cliente puede pedir a crédito por su cuenta. Con 0 en cualquiera de los dos, no tiene crédito.
                                {cliente?.credito && <> Hoy usa <b>{cliente.credito.activos}</b> pedido(s) a crédito activo(s).</>}
                                {!esAdmin && ' Solo un administrador puede cambiarlo.'}
                            </Text>
                            <Grid>
                                <Grid.Col span={{ base: 12, md: 6 }}>
                                    <NumberInput label="Días de crédito aprobados" min={0} max={365} allowDecimal={false} allowNegative={false} disabled={!esAdmin} {...form.getInputProps('diasCredito')} />
                                </Grid.Col>
                                <Grid.Col span={{ base: 12, md: 6 }}>
                                    <NumberInput label="Máximo de pedidos a crédito activos" min={0} max={100} allowDecimal={false} allowNegative={false} disabled={!esAdmin} {...form.getInputProps('maxPedidosCredito')} />
                                </Grid.Col>
                            </Grid>
                        </Paper>

                        <Paper withBorder p="md" radius="md" bg="gray.0">
                            <Title order={5} mb={4} c="gray.7">Precios en el portal B2B</Title>
                            <Text size="xs" c="dimmed" mb="md">
                                Qué precio ve y paga este cliente cuando compra desde su usuario. {!esAdmin && 'Solo un administrador puede cambiarlo.'}
                            </Text>
                            <Select
                                label="Tarifa de precios" allowDeselect={false} disabled={!esAdmin}
                                data={[{ value: 'precio6', label: 'Precio 6 (mayor)' }, { value: 'precio7', label: 'Precio 7 (detal)' }]}
                                {...form.getInputProps('tarifaPrecio')}
                            />
                        </Paper>

                        <Paper withBorder p="md" radius="md" bg="gray.0">
                            <Title order={5} mb={4} c="gray.7">Vendedor externo</Title>
                            <Text size="xs" c="dimmed" mb="md">
                                Vendedor a comisión del cliente: sus facturas y notas de entrega toman solas la comisión de ese vendedor. {!esAdmin && 'Solo un administrador puede cambiarlo.'}
                            </Text>
                            <Select
                                label="Vendedor" allowDeselect={false} disabled={!esAdmin}
                                data={[{ value: '', label: 'Sin vendedor' }, ...(vendedores || []).filter((v) => v.activo || String(v.id) === form.values.vendedorComisionId).map((v) => ({ value: String(v.id), label: `${v.nombre} (${Number(v.porcentaje)} %)` }))]}
                                {...form.getInputProps('vendedorComisionId')}
                            />
                        </Paper>

                        <ImageDropzone label="Logo o Foto del Cliente" form={form} fieldPath="imagen" />
                        <Textarea label="Notas Adicionales (Opcional)" minRows={2} {...form.getInputProps('notas')} />

                        <Group justify="flex-end" mt="xl">
                            <Button variant="light" color="gray" onClick={volver} disabled={isSubmitting}>Cancelar</Button>
                            <Button type="submit" color="blue" leftSection={<IconDeviceFloppy size={16} />} loading={isSubmitting}>Guardar Cambios</Button>
                        </Group>
                    </Stack>
                </form>
            </Paper>
        </Box>
    );
}