'use client';

// «Pedir los comprobantes de retención» de un cliente: arma el PDF con todas sus facturas pendientes de comprobante
// y lo comparte por WhatsApp (con un mensaje ya escrito) o solo lo descarga.
// Se abre desde «Retenciones y seguimiento» (cuentas por cobrar), en el encabezado de cada cliente.
import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Anchor, Badge, Button, Group, Modal, Paper, ScrollArea, Stack, Text, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconBrandWhatsapp, IconFileTypePdf, IconInfoCircle } from '@tabler/icons-react';
import { PANTALLA_COMPLETA_MOVIL } from '@/app/components/ui/modalMovil';
import { bolivares, fmtFecha, hoy } from './utilidades';
import { compartirSolicitud, descargarSolicitud, mensajeSugerido, telefonoWhatsApp } from './retencionesPdf';

export default function SolicitudRetencionesModal({ opened, onClose, cliente, items = [] }) {
    const [telefono, setTelefono] = useState('');
    const [mensaje, setMensaje] = useState('');
    const [enviando, setEnviando] = useState(null); // 'whatsapp' | 'pdf'

    const datos = useMemo(() => ({
        cliente: { nombre: cliente?.nombre || '', rif: cliente?.rif || '', telefono },
        items: items.map((r) => ({
            documento: r.documento,
            numeroControl: r.numeroControl || r.numeroControlFactura || '',
            fecha: r.fecha,
            baseImponible: r.baseImponible,
            montoIva: r.montoIva,
            pct: r.pct,
            ivaRetenidoBs: r.ivaRetenidoBs,
        })),
        hoy: hoy(),
    }), [cliente, items, telefono]);

    const total = items.reduce((a, r) => a + (Number(r.ivaRetenidoBs) || 0), 0);

    // Al abrir (o si cambia el cliente) se propone el mensaje y el teléfono que tiene fichado el cliente
    useEffect(() => {
        if (!opened) return;
        setTelefono(cliente?.telefono || '');
        setMensaje(mensajeSugerido({
            cliente: cliente?.nombre || 'cliente',
            items: items.map((r) => ({ documento: r.documento, ivaRetenidoBs: r.ivaRetenidoBs })),
            hoy: hoy(),
        }));
        // Solo al abrir: quien lo usa arma `items`/`cliente` en cada render y no debe borrar lo que se escribe
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [opened, cliente?.nombre]);

    const enviarPorWhatsApp = async () => {
        setEnviando('whatsapp');
        try {
            const { modo, url, archivo } = await compartirSolicitud({ datos, mensaje, telefono });
            if (modo === 'compartido') {
                notifications.show({ title: 'Solicitud lista', message: `Se compartió el PDF de ${cliente?.nombre || 'el cliente'} por WhatsApp.`, color: 'teal' });
                onClose?.();
            } else if (modo === 'descargado') {
                // En la computadora el navegador puede bloquear la pestaña de WhatsApp: además se deja el enlace a mano
                notifications.show({
                    title: 'PDF descargado — falta adjuntarlo',
                    color: 'blue',
                    autoClose: 15000,
                    message: (
                        <Stack gap={6}>
                            <Text fz={12}>
                                Se descargó <b>{archivo}</b>. En WhatsApp, adjúntalo con el clip 📎 y envía el mensaje que ya va escrito.
                            </Text>
                            <Anchor href={url} target="_blank" rel="noopener noreferrer" fz={12} fw={700}>Abrir WhatsApp si no se abrió solo</Anchor>
                        </Stack>
                    ),
                });
                onClose?.();
            }
        } catch (error) {
            notifications.show({ title: 'No se pudo enviar', message: error?.message || 'Inténtalo otra vez', color: 'red' });
        } finally {
            setEnviando(null);
        }
    };

    const soloPdf = async () => {
        setEnviando('pdf');
        try {
            const archivo = await descargarSolicitud(datos);
            notifications.show({ title: 'PDF descargado', message: archivo, color: 'teal' });
        } catch (error) {
            notifications.show({ title: 'No se pudo generar el PDF', message: error?.message || 'Inténtalo otra vez', color: 'red' });
        } finally {
            setEnviando(null);
        }
    };

    const destino = telefonoWhatsApp(telefono);

    return (
        <Modal
            {...PANTALLA_COMPLETA_MOVIL}
            opened={opened}
            onClose={onClose}
            size="lg"
            centered
            title={<Text fw={800}>Pedir comprobantes de retención · {cliente?.nombre || ''}</Text>}
        >
            <Stack gap="sm">
                <Alert color="grape" variant="light" icon={<IconInfoCircle size={18} />} py={8}>
                    <Text fz={12.5}>
                        Se solicita el comprobante de retención de IVA de {items.length === 1 ? 'la factura pendiente' : `las ${items.length} facturas pendientes`}:
                        {' '}<b>{bolivares(total)}</b> de IVA retenido.
                    </Text>
                </Alert>

                <Paper withBorder radius="md" p="xs" bg="white">
                    <ScrollArea.Autosize mah={150} type="auto">
                        <Stack gap={3}>
                            {items.map((r) => (
                                <Group key={r.id} justify="space-between" wrap="nowrap" gap={8}>
                                    <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
                                        <Text fz={12} fw={700} truncate="end">{r.documento}</Text>
                                        <Text fz={11} c="dimmed" style={{ whiteSpace: 'nowrap' }}>{fmtFecha(r.fecha)}</Text>
                                        {r.estado === 'POR_REVISAR' && <Badge size="xs" color="yellow" variant="filled">Por revisar</Badge>}
                                    </Group>
                                    <Text fz={12} fw={700} c="grape.9" style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                                        {bolivares(r.ivaRetenidoBs)}
                                    </Text>
                                </Group>
                            ))}
                        </Stack>
                    </ScrollArea.Autosize>
                </Paper>

                <TextInput
                    label="Teléfono del cliente"
                    description="Con código de país (0414-1234567 o 584141234567). Se usa para abrir el chat en WhatsApp."
                    placeholder="0414-1234567"
                    value={telefono}
                    onChange={(e) => setTelefono(e.currentTarget.value)}
                    leftSection={<IconBrandWhatsapp size={16} />}
                />

                <TextInput
                    label="Mensaje que se envía con el PDF"
                    description="Puedes editarlo; el texto se pega en WhatsApp junto al archivo."
                    value={mensaje}
                    onChange={(e) => setMensaje(e.currentTarget.value)}
                    multiline
                    minRows={3}
                    autosize
                />

                <Paper withBorder radius="md" p="xs" bg="#f8fafc">
                    <Text fz={11} c="dimmed">
                        En el teléfono se comparte el PDF y el mensaje de una vez (elige WhatsApp en el menú que aparece).
                        En la computadora el PDF se descarga y se abre WhatsApp con el mensaje escrito: solo hay que adjuntar el archivo.
                    </Text>
                </Paper>

                <Group justify="space-between" gap="xs" wrap="wrap">
                    <Text fz={11} c="dimmed">{destino ? `WhatsApp: +${destino}` : 'Escribe el teléfono para abrir el chat'}</Text>
                    <Group gap="xs">
                        <Button variant="light" leftSection={<IconFileTypePdf size={16} />} onClick={soloPdf} loading={enviando === 'pdf'} disabled={!items.length}>
                            Solo el PDF
                        </Button>
                        <Button
                            color="teal"
                            leftSection={<IconBrandWhatsapp size={17} />}
                            onClick={enviarPorWhatsApp}
                            loading={enviando === 'whatsapp'}
                            disabled={!items.length}
                        >
                            Enviar por WhatsApp
                        </Button>
                    </Group>
                </Group>
            </Stack>
        </Modal>
    );
}
