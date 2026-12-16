'use client';

import React, { useState } from 'react';
import {
    ActionIcon, Badge, Box, Button, Group, Paper, Select, SimpleGrid, Stack, Switch, Text, TextInput, Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconBuildingBank, IconCheck, IconPencil, IconPlus, IconX } from '@tabler/icons-react';
import { Dialogo } from './Piezas';
import { enviar, pedir } from './utilidades';

const TIPOS_CUENTA = [
    { value: 'TRANSFERENCIA', label: 'Transferencia / Banco' },
    { value: 'PAGO_MOVIL', label: 'Pago Móvil' },
    { value: 'ZELLE', label: 'Zelle / Divisas digital' },
    { value: 'EFECTIVO', label: 'Efectivo / Caja' },
    { value: 'OTRO', label: 'Otro' },
];

const MONEDAS = [
    { value: 'BS', label: 'Bolívares (Bs)' },
    { value: 'USD', label: 'Dólares ($)' },
];

export function metodoSugeridoPorCuenta(cuenta) {
    if (!cuenta) return null;
    if (cuenta.tipo === 'ZELLE') return 'Zelle';
    if (cuenta.tipo === 'PAGO_MOVIL') return 'Pago Móvil';
    if (cuenta.tipo === 'EFECTIVO') return cuenta.moneda === 'BS' ? 'Efectivo (Bs)' : 'Efectivo ($)';
    return 'Transferencia';
}

export function useCuentasDestino({ todas = false } = {}) {
    return useQuery({
        queryKey: ['cxc-cuentas-destino', todas ? 'todas' : 'activas'],
        queryFn: () => pedir(`/api/finanzas/cxc/cuentas-destino${todas ? '?todas=1' : ''}`),
        staleTime: 60_000,
    });
}

export default function CuentasDestinoModal({ abierto, onCerrar, onCreada = null }) {
    const queryClient = useQueryClient();
    const { data, isLoading } = useCuentasDestino({ todas: true });
    const cuentas = data?.cuentas || [];

    const [nuevo, setNuevo] = useState({ nombre: '', banco: '', moneda: 'BS', tipo: 'TRANSFERENCIA', numeroCuenta: '', titular: '' });
    const [editandoId, setEditandoId] = useState(null);
    const [editCampos, setEditCampos] = useState({});

    const invalidar = () => {
        queryClient.invalidateQueries({ queryKey: ['cxc-cuentas-destino'] });
        queryClient.invalidateQueries({ queryKey: ['cxc-transferencias'] });
    };

    const crear = useMutation({
        mutationFn: () => enviar('/api/finanzas/cxc/cuentas-destino', 'POST', nuevo),
        onSuccess: (r) => {
            notifications.show({ color: 'teal', message: `Cuenta «${r.cuenta.nombre}» agregada` });
            setNuevo({ nombre: '', banco: '', moneda: 'BS', tipo: 'TRANSFERENCIA', numeroCuenta: '', titular: '' });
            invalidar();
            onCreada?.(r.cuenta);
        },
        onError: (e) => notifications.show({ color: 'red', title: 'No se pudo crear', message: e.message }),
    });

    const actualizar = useMutation({
        mutationFn: (payload) => enviar('/api/finanzas/cxc/cuentas-destino', 'PATCH', payload),
        onSuccess: () => {
            notifications.show({ color: 'teal', message: 'Cuenta actualizada' });
            setEditandoId(null);
            invalidar();
        },
        onError: (e) => notifications.show({ color: 'red', title: 'No se guardó', message: e.message }),
    });

    if (!abierto) return null;

    return (
        <Dialogo abierto={abierto} onCerrar={onCerrar} titulo="Cuentas destino donde caen los pagos" ancho="lg">
            <Stack gap="md">
                <Text size="sm" c="#5c6675">
                    Configura las cuentas bancarias y cajas de Mediquir (ej. Banco de Venezuela, Provincial, Banesco, Zelle, Efectivo) para registrar con exactitud a dónde cae cada transferencia.
                </Text>

                <Paper withBorder p="sm" radius="md" bg="#f8fafc">
                    <Text fz={12} fw={800} c="navy.9" mb={8} tt="uppercase">Agregar nueva cuenta</Text>
                    <Stack gap="xs">
                        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="xs">
                            <TextInput
                                size="xs"
                                label="Nombre visible"
                                placeholder="Ej: Banco de Venezuela (Jurídica)"
                                value={nuevo.nombre}
                                onChange={(e) => setNuevo((x) => ({ ...x, nombre: e.currentTarget.value }))}
                            />
                            <Select
                                size="xs"
                                label="Tipo"
                                data={TIPOS_CUENTA}
                                value={nuevo.tipo}
                                onChange={(v) => setNuevo((x) => ({ ...x, tipo: v || 'TRANSFERENCIA' }))}
                                allowDeselect={false}
                                comboboxProps={{ withinPortal: true }}
                            />
                            <Select
                                size="xs"
                                label="Moneda habitual"
                                data={MONEDAS}
                                value={nuevo.moneda}
                                onChange={(v) => setNuevo((x) => ({ ...x, moneda: v || 'BS' }))}
                                allowDeselect={false}
                                comboboxProps={{ withinPortal: true }}
                            />
                        </SimpleGrid>
                        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                            <TextInput
                                size="xs"
                                label="N° de cuenta / últimos dígitos (opcional)"
                                placeholder="Ej: 0102-...-4821"
                                value={nuevo.numeroCuenta}
                                onChange={(e) => setNuevo((x) => ({ ...x, numeroCuenta: e.currentTarget.value }))}
                            />
                            <TextInput
                                size="xs"
                                label="Titular (opcional)"
                                placeholder="Ej: Mediquir C.A."
                                value={nuevo.titular}
                                onChange={(e) => setNuevo((x) => ({ ...x, titular: e.currentTarget.value }))}
                            />
                        </SimpleGrid>
                        <Group justify="flex-end">
                            <Button
                                size="xs"
                                color="teal"
                                leftSection={<IconPlus size={14} />}
                                disabled={nuevo.nombre.trim().length < 2}
                                loading={crear.isPending}
                                onClick={() => crear.mutate()}
                            >
                                Agregar cuenta
                            </Button>
                        </Group>
                    </Stack>
                </Paper>

                <Stack gap={6}>
                    <Text fz={12} fw={800} c="#475569" tt="uppercase">
                        Cuentas registradas ({cuentas.length})
                    </Text>
                    {isLoading ? (
                        <Text size="xs" c="dimmed">Cargando cuentas…</Text>
                    ) : (
                        cuentas.map((c) => {
                            const editando = editandoId === c.id;
                            return (
                                <Paper key={c.id} withBorder p="xs" radius="sm" bg={c.activo ? 'white' : '#f8f9fa'}>
                                    {editando ? (
                                        <Stack gap="xs">
                                            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="xs">
                                                <TextInput
                                                    size="xs"
                                                    label="Nombre"
                                                    value={editCampos.nombre || ''}
                                                    onChange={(e) => setEditCampos((x) => ({ ...x, nombre: e.currentTarget.value }))}
                                                />
                                                <Select
                                                    size="xs"
                                                    label="Tipo"
                                                    data={TIPOS_CUENTA}
                                                    value={editCampos.tipo || 'TRANSFERENCIA'}
                                                    onChange={(v) => setEditCampos((x) => ({ ...x, tipo: v || 'TRANSFERENCIA' }))}
                                                    allowDeselect={false}
                                                    comboboxProps={{ withinPortal: true }}
                                                />
                                                <Select
                                                    size="xs"
                                                    label="Moneda"
                                                    data={MONEDAS}
                                                    value={editCampos.moneda || 'BS'}
                                                    onChange={(v) => setEditCampos((x) => ({ ...x, moneda: v || 'BS' }))}
                                                    allowDeselect={false}
                                                    comboboxProps={{ withinPortal: true }}
                                                />
                                            </SimpleGrid>
                                            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                                                <TextInput
                                                    size="xs"
                                                    label="N° cuenta / detalle"
                                                    value={editCampos.numeroCuenta || ''}
                                                    onChange={(e) => setEditCampos((x) => ({ ...x, numeroCuenta: e.currentTarget.value }))}
                                                />
                                                <TextInput
                                                    size="xs"
                                                    label="Titular"
                                                    value={editCampos.titular || ''}
                                                    onChange={(e) => setEditCampos((x) => ({ ...x, titular: e.currentTarget.value }))}
                                                />
                                            </SimpleGrid>
                                            <Group justify="flex-end" gap={6}>
                                                <Button size="compact-xs" variant="default" leftSection={<IconX size={13} />} onClick={() => setEditandoId(null)}>Cancelar</Button>
                                                <Button
                                                    size="compact-xs"
                                                    color="teal"
                                                    leftSection={<IconCheck size={13} />}
                                                    loading={actualizar.isPending}
                                                    onClick={() => actualizar.mutate({ id: c.id, ...editCampos })}
                                                >
                                                    Guardar
                                                </Button>
                                            </Group>
                                        </Stack>
                                    ) : (
                                        <Group justify="space-between" wrap="nowrap" gap="xs">
                                            <Group gap={8} wrap="nowrap" style={{ minWidth: 0 }}>
                                                <IconBuildingBank size={16} color={c.activo ? '#1c4f8f' : '#adb5bd'} style={{ flexShrink: 0 }} />
                                                <Box style={{ minWidth: 0 }}>
                                                    <Group gap={6} wrap="wrap">
                                                        <Text fz={13} fw={700} c={c.activo ? 'navy.9' : 'dimmed'} truncate="end">{c.nombre}</Text>
                                                        <Badge size="xs" variant="light" color={c.moneda === 'USD' ? 'teal' : 'indigo'}>{c.moneda}</Badge>
                                                        {!c.activo && <Badge size="xs" variant="light" color="gray">Inactiva</Badge>}
                                                    </Group>
                                                    {(c.numeroCuenta || c.titular) && (
                                                        <Text fz={11} c="dimmed" truncate="end">
                                                            {[c.numeroCuenta, c.titular].filter(Boolean).join(' · ')}
                                                        </Text>
                                                    )}
                                                </Box>
                                            </Group>
                                            <Group gap={6} wrap="nowrap" style={{ flexShrink: 0 }}>
                                                <Tooltip label="Editar cuenta">
                                                    <ActionIcon
                                                        variant="subtle"
                                                        color="gray"
                                                        size="sm"
                                                        onClick={() => {
                                                            setEditandoId(c.id);
                                                            setEditCampos({
                                                                nombre: c.nombre,
                                                                tipo: c.tipo,
                                                                moneda: c.moneda,
                                                                numeroCuenta: c.numeroCuenta || '',
                                                                titular: c.titular || '',
                                                            });
                                                        }}
                                                    >
                                                        <IconPencil size={14} />
                                                    </ActionIcon>
                                                </Tooltip>
                                                <Switch
                                                    size="xs"
                                                    checked={Boolean(c.activo)}
                                                    onChange={(e) => actualizar.mutate({ id: c.id, activo: e.currentTarget.checked })}
                                                    aria-label={`Activar o desactivar ${c.nombre}`}
                                                />
                                            </Group>
                                        </Group>
                                    )}
                                </Paper>
                            );
                        })
                    )}
                </Stack>

                <Group justify="flex-end">
                    <Button variant="default" size="sm" onClick={onCerrar}>Listo</Button>
                </Group>
            </Stack>
        </Dialogo>
    );
}
