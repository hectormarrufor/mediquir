'use client';

import React from 'react';
import { Button, Group, Text } from '@mantine/core';
import { IconPrinter, IconReceipt } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { abrirReciboNota } from './emitirReciboNota';

// Aviso de una nota de crédito o de débito recién emitida, con el botón para imprimirla de una vez (una por nota).
// Va en un aviso con botón (y no se abre sola) porque el navegador bloquea las ventanas que no vienen de un toque.
// `notas`: [{ id, numero }]
export function avisarNotaEmitida({ titulo, mensaje, notas, color = 'teal', autoClose = 20000, porAprobar = false, mostrarRecibo = false }) {
    const id = `nota-${notas.map((n) => n.id).join('-')}`;
    notifications.show({
        id, color, autoClose, withCloseButton: true, title: titulo,
        message: (
            <>
                {mensaje}
                {porAprobar && <Text size="sm" mt={4}>Quedó por aprobar: administración la revisa, la aprueba y la imprime.</Text>}
                {!porAprobar && <Group gap="xs" mt={6} wrap="wrap">
                    {notas.filter((n) => n.id).map((n) => (
                        <React.Fragment key={n.id}>
                            <Button size="xs" color="blue.8" leftSection={<IconPrinter size={14} />}
                                onClick={() => { window.open(`/superuser/notas/${n.id}/imprimir`, '_blank'); notifications.hide(id); }}>
                                Imprimir {notas.length > 1 ? n.numero : 'ahora'}
                            </Button>
                            {mostrarRecibo && (
                                <Button size="xs" color="teal" leftSection={<IconReceipt size={14} />}
                                    onClick={() => { abrirReciboNota(n.id); notifications.hide(id); }}>
                                    Recibo de pago{notas.length > 1 ? ` ${n.numero}` : ''}
                                </Button>
                            )}
                        </React.Fragment>
                    ))}
                </Group>}
            </>
        ),
    });
}
