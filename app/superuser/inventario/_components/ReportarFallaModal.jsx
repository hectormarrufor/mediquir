'use client';

import React, { useEffect, useState } from 'react';
import { Alert, Button, Group, Modal, SegmentedControl, Stack, Text, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconPackageOff } from '@tabler/icons-react';

/**
 * Modal reutilizable para reportar una falla (stock 0 / rojo) desde POS, Consulta de existencias u otras vistas.
 * Si el producto pertenece a un grupo de equivalencia, permite elegir entre marcar todo el grupo o solo esa marca.
 */
export default function ReportarFallaModal({ producto, onClose, onListo }) {
    const tieneGrupo = Boolean(producto?.grupoEquivalenciaId);
    const [alcance, setAlcance] = useState('grupo');
    const [nota, setNota] = useState('');
    const [enviando, setEnviando] = useState(false);

    useEffect(() => {
        if (!producto) return;
        setAlcance(producto.grupoEquivalenciaId ? 'grupo' : 'producto');
        setNota('');
    }, [producto]);

    if (!producto) return null;

    const esGrupo = tieneGrupo && alcance === 'grupo';
    const nombreObjetivo = esGrupo ? (producto.grupoNombre || `Grupo #${producto.grupoEquivalenciaId}`) : producto.nombre;

    const confirmar = async () => {
        setEnviando(true);
        try {
            const payload = {
                accion: 'REPORTAR_FALLA',
                ...(esGrupo ? { grupoId: Number(producto.grupoEquivalenciaId) } : { productoId: Number(producto.id) }),
                nota: nota.trim() || null,
            };
            const res = await fetch('/api/inventario/auditoria-stock', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            });
            const j = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(j.error || 'No se pudo reportar la falla');
            notifications.show({
                color: 'red',
                title: 'Falla registrada (en 0)',
                message: esGrupo
                    ? `Todo el grupo "${nombreObjetivo}" quedó en falla (rojo).`
                    : `"${producto.nombre}" quedó en falla (rojo).`,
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
                    <IconPackageOff size={18} color="var(--mantine-color-red-7)" />
                    <Text fw={800} c="red.8">Reportar falla (stock 0)</Text>
                </Group>
            }
        >
            <Stack gap="sm">
                <div>
                    <Text fw={700} size="sm">{producto.nombre}</Text>
                    {producto.marca && <Text size="xs" c="dimmed">Marca: {producto.marca}</Text>}
                    {tieneGrupo && (
                        <Text size="xs" c="dimmed">Grupo equivalente: <b>{producto.grupoNombre || `#${producto.grupoEquivalenciaId}`}</b></Text>
                    )}
                </div>

                {tieneGrupo && (
                    <div>
                        <Text size="xs" fw={700} mb={4}>¿Qué se agotó?</Text>
                        <SegmentedControl
                            fullWidth
                            size="xs"
                            color="red"
                            value={alcance}
                            onChange={setAlcance}
                            data={[
                                { value: 'grupo', label: 'Todo el grupo (recomendado)' },
                                { value: 'producto', label: 'Solo esta marca' },
                            ]}
                        />
                    </div>
                )}

                <Alert color="red" variant="light" icon={<IconAlertTriangle size={18} />}>
                    {esGrupo ? (
                        <Text size="xs">
                            Todas las marcas de <b>{nombreObjetivo}</b> pasarán a <b>stock 0 (rojo)</b>, quedarán bloqueadas para facturar y ocultas en la tienda y B2B hasta que entre mercancía o se corrija.
                        </Text>
                    ) : (
                        <Text size="xs">
                            <b>{producto.nombre}</b> pasará a <b>stock 0 (rojo)</b>, quedará bloqueado para facturar y oculto en la tienda y B2B hasta que entre mercancía o se corrija.
                        </Text>
                    )}
                </Alert>

                <TextInput
                    size="sm"
                    label="Nota (opcional)"
                    placeholder="Ej: verificado en estante, no queda existencia"
                    value={nota}
                    onChange={(e) => setNota(e.currentTarget.value)}
                />

                <Group justify="flex-end" mt={4}>
                    <Button variant="default" size="sm" onClick={onClose} disabled={enviando}>Cancelar</Button>
                    <Button color="red" size="sm" loading={enviando} leftSection={<IconPackageOff size={15} />} onClick={confirmar}>
                        Sí, marcar en 0 (falla)
                    </Button>
                </Group>
            </Stack>
        </Modal>
    );
}
