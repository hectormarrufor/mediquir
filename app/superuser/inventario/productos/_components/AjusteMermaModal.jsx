'use client';

import React, { useEffect, useState } from 'react';
import { Alert, Badge, Button, Group, Modal, NumberInput, Paper, SegmentedControl, Select, Stack, Text, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAdjustments, IconAlertTriangle, IconCheck } from '@tabler/icons-react';

const OPCIONES_MOTIVO = [
    { value: 'VENCIDO', label: 'Producto vencido' },
    { value: 'DANADO', label: 'Dañado / roto' },
    { value: 'MERMA', label: 'Merma / extravío' },
    { value: 'CONSUMO_INTERNO', label: 'Consumo interno' },
    { value: 'CORRECCION', label: 'Corrección de conteo' },
    { value: 'OTRO', label: 'Otro motivo' },
];

/**
 * Modal para registrar merma, vencimiento, rotura o ajuste positivo en un producto YA auditado (verde/rojo),
 * sin necesidad de volver a contar todo ni perder el estado auditado.
 */
export default function AjusteMermaModal({ producto, onClose, onListo }) {
    const [tipo, setTipo] = useState('restar'); // restar | sumar
    const [cantidad, setCantidad] = useState('');
    const [motivo, setMotivo] = useState('VENCIDO');
    const [nota, setNota] = useState('');
    const [enviando, setEnviando] = useState(false);

    useEffect(() => {
        if (!producto) return;
        setTipo('restar');
        setCantidad('');
        setMotivo('VENCIDO');
        setNota('');
    }, [producto]);

    if (!producto) return null;

    const stockActual = Number(producto.stockAlmacen ?? producto.stock) || 0;
    const cantNum = Math.round((Number(cantidad) || 0) * 100) / 100;
    const delta = tipo === 'restar' ? -Math.abs(cantNum) : Math.abs(cantNum);
    const stockNuevo = cantNum > 0 ? Math.max(0, Math.round((stockActual + delta) * 100) / 100) : stockActual;
    const pasaAFalla = cantNum > 0 && stockNuevo <= 0;
    const faltaNota = motivo === 'OTRO' && nota.trim().length < 3;
    const listo = cantNum > 0 && Boolean(motivo) && !faltaNota;

    const guardar = async () => {
        if (!listo) return;
        setEnviando(true);
        try {
            const res = await fetch('/api/inventario/auditoria-stock', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    accion: 'AJUSTAR_STOCK',
                    productoId: Number(producto.id),
                    delta,
                    motivo,
                    nota: nota.trim() || null,
                }),
            });
            const j = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(j.error || 'No se pudo registrar el ajuste');
            notifications.show({
                color: j.enFalla ? 'red' : 'teal',
                title: j.enFalla ? 'Ajustado (pasó a falla / 0)' : 'Ajuste registrado',
                message: `${producto.nombre}: ${j.stockAnterior} → ${j.stockNuevo} uds.`,
            });
            onListo?.(j);
            onClose?.();
        } catch (e) {
            notifications.show({ color: 'red', title: 'Error', message: e.message });
        } finally {
            setEnviando(false);
        }
    };

    return (
        <Modal
            opened={Boolean(producto)}
            onClose={enviando ? () => {} : onClose}
            centered
            size="md"
            zIndex={3500}
            title={
                <Group gap={6}>
                    <IconAdjustments size={18} color="var(--mantine-color-grape-7)" />
                    <Text fw={800}>Ajustar stock (merma / corrección)</Text>
                </Group>
            }
        >
            <Stack gap="sm">
                <div>
                    <Text fw={700} size="sm">{producto.nombre}</Text>
                    <Text size="xs" c="dimmed">
                        {[producto.codigo, typeof producto.marca === 'string' ? producto.marca : producto.marca?.nombre].filter(Boolean).join(' · ')}
                    </Text>
                </div>

                <SegmentedControl
                    fullWidth
                    size="xs"
                    color={tipo === 'restar' ? 'red' : 'teal'}
                    value={tipo}
                    onChange={(v) => {
                        setTipo(v);
                        if (v === 'sumar' && ['VENCIDO', 'DANADO', 'MERMA', 'CONSUMO_INTERNO'].includes(motivo)) {
                            setMotivo('CORRECCION');
                        } else if (v === 'restar' && motivo === 'CORRECCION') {
                            setMotivo('VENCIDO');
                        }
                    }}
                    data={[
                        { value: 'restar', label: 'Restar (merma / daño / vencido)' },
                        { value: 'sumar', label: 'Sumar (ajuste positivo)' },
                    ]}
                />

                <NumberInput
                    size="sm"
                    label={tipo === 'restar' ? 'Unidades a restar' : 'Unidades a sumar'}
                    placeholder="Ej: 2"
                    min={0.01}
                    decimalScale={2}
                    allowNegative={false}
                    hideControls
                    data-autofocus
                    value={cantidad}
                    onChange={setCantidad}
                />

                <Select
                    size="sm"
                    label="Motivo"
                    data={OPCIONES_MOTIVO}
                    value={motivo}
                    onChange={(v) => v && setMotivo(v)}
                />

                <TextInput
                    size="sm"
                    label={motivo === 'OTRO' ? 'Describe el motivo (obligatorio)' : 'Nota (opcional)'}
                    placeholder="Ej: empaque roto en almacén"
                    withAsterisk={motivo === 'OTRO'}
                    value={nota}
                    onChange={(e) => setNota(e.currentTarget.value)}
                />

                <Paper withBorder radius="sm" p="xs" bg="gray.0">
                    <Group justify="space-between" align="center">
                        <Text size="xs" c="dimmed">Stock actual: <b>{stockActual.toLocaleString('es-VE')}</b></Text>
                        <Badge size="md" color={pasaAFalla ? 'red' : 'teal'} variant={pasaAFalla ? 'filled' : 'light'}>
                            Nuevo: {stockNuevo.toLocaleString('es-VE')}
                        </Badge>
                    </Group>
                </Paper>

                {pasaAFalla && (
                    <Alert color="red" variant="light" icon={<IconAlertTriangle size={16} />} py="xs">
                        <Text size="xs">
                            Al quedar en <b>0</b>, este producto pasará automáticamente a <b>En falla (rojo)</b> y se bloqueará para facturar.
                        </Text>
                    </Alert>
                )}

                <Group justify="flex-end" mt={4}>
                    <Button variant="default" size="sm" onClick={onClose} disabled={enviando}>Cancelar</Button>
                    <Button
                        color={pasaAFalla ? 'red' : (tipo === 'restar' ? 'grape' : 'teal')}
                        size="sm"
                        loading={enviando}
                        disabled={!listo}
                        leftSection={<IconCheck size={15} />}
                        onClick={guardar}
                    >
                        Guardar ajuste
                    </Button>
                </Group>
            </Stack>
        </Modal>
    );
}
