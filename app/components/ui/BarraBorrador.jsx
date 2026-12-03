'use client';

import React from 'react';
import { Button, Group, Paper, Text, ThemeIcon } from '@mantine/core';
import { IconDeviceFloppy, IconHistory, IconRotateClockwise } from '@tabler/icons-react';

export default function BarraBorrador({
    hayBorrador,
    recuperado,
    onEmpezarDeCero,
    compacto = false,
    textoRecuperado = 'Borrador recuperado: seguías llenando este formulario.',
    textoGuardado = 'Borrador guardado automáticamente',
}) {
    if (!hayBorrador && !recuperado) return null;

    return (
        <Paper
            withBorder
            radius="md"
            p={compacto ? 'xs' : 'sm'}
            mb={compacto ? 'xs' : 'md'}
            bg={recuperado ? 'blue.0' : 'gray.0'}
            style={{ borderColor: recuperado ? 'var(--mantine-color-blue-3)' : 'var(--mantine-color-gray-3)' }}
        >
            <Group justify="space-between" align="center" gap="xs" wrap="wrap">
                <Group gap="xs" wrap="nowrap" style={{ minWidth: 0, flex: '1 1 200px' }}>
                    <ThemeIcon size={compacto ? 'sm' : 'md'} radius="xl" variant="light" color={recuperado ? 'blue' : 'teal'}>
                        {recuperado ? <IconHistory size={14} /> : <IconDeviceFloppy size={14} />}
                    </ThemeIcon>
                    <Text size="xs" fw={600} c={recuperado ? 'blue.9' : 'navy.9'} lh={1.3}>
                        {recuperado ? textoRecuperado : textoGuardado}
                    </Text>
                </Group>
                <Button
                    type="button"
                    size="compact-xs"
                    variant="light"
                    color="red"
                    tt="none"
                    leftSection={<IconRotateClockwise size={13} />}
                    onClick={onEmpezarDeCero}
                >
                    Empezar de cero
                </Button>
            </Group>
        </Paper>
    );
}
