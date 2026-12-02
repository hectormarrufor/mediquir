'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
    ActionIcon, Badge, Box, Button, Group, Loader, Paper, ScrollArea, SegmentedControl, Stack, Text, ThemeIcon, Tooltip,
} from '@mantine/core';
import { IconBell, IconBellOff, IconBellRinging, IconCheck, IconChecks, IconChevronRight } from '@tabler/icons-react';
import { useMarcarLeidas, useUltimasNotificaciones } from '@/hooks/useNotificaciones';
import { getTipoMeta, tiempoRelativo } from '@/app/components/nav/notificacionesUi';

// Ventanita compacta y scrolleable en /superuser con notificaciones recientes y pendientes en tiempo real.
export default function UltimasNotificacionesCard() {
    const router = useRouter();
    const [vista, setVista] = useState('todas');
    const { data, isLoading } = useUltimasNotificaciones(50, { filtro: vista, priorizarNoLeidas: true });
    const marcar = useMarcarLeidas();

    const listaCruda = data?.data || [];
    const lista = vista === 'no-leidas' ? listaCruda.filter((n) => !n.leida) : listaCruda;
    const unreadCount = data?.unreadCount ?? 0;
    const haySinLeer = unreadCount > 0 || listaCruda.some((n) => !n.leida);

    const [esReciente, setEsReciente] = useState(false);
    const ultimoIdRef = useRef(null);

    // Detecta si llegó una notificación nueva mientras la pantalla estaba abierta
    useEffect(() => {
        const topNoLeida = listaCruda.find((n) => !n.leida) || listaCruda[0];
        const topId = topNoLeida?.id ?? null;
        if (!topId) return;
        if (ultimoIdRef.current !== null && topId > ultimoIdRef.current && !topNoLeida?.leida) {
            setEsReciente(true);
        }
        ultimoIdRef.current = topId;
    }, [listaCruda]);

    useEffect(() => {
        if (!haySinLeer && esReciente) setEsReciente(false);
    }, [haySinLeer, esReciente]);

    const marcarUna = (notif, e) => {
        if (e) e.stopPropagation();
        if (!notif || notif.leida) return;
        marcar.mutate({ ids: [notif.id] });
    };

    const abrir = (notif) => {
        if (!notif.leida) {
            marcar.mutate({ ids: [notif.id] });
        }
        if (!notif.url) return;

        try {
            const urlObj = new URL(notif.url, window.location.origin);
            const chatParam = Number(urlObj.searchParams.get('chat'));
            if (Number.isInteger(chatParam) && chatParam > 0 && urlObj.pathname === window.location.pathname) {
                window.dispatchEvent(new CustomEvent('mediquir:abrir-chat', { detail: { salaId: chatParam } }));
                return;
            }
        } catch {
            // Navegar normalmente con router.push
        }
        router.push(notif.url);
    };

    return (
        <Paper
            radius="lg"
            withBorder
            p={{ base: 'xs', sm: 'sm' }}
            bg="white"
            className={haySinLeer ? 'notif-card-pulso-rojo' : undefined}
        >
            <Group justify="space-between" align="center" gap="xs" wrap="wrap" mb={8}>
                <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
                    <ThemeIcon
                        size={34}
                        radius="md"
                        variant="light"
                        color={haySinLeer ? 'red' : 'brand'}
                        style={{ flexShrink: 0 }}
                    >
                        {haySinLeer ? <IconBellRinging size={18} /> : <IconBell size={18} />}
                    </ThemeIcon>
                    <Box style={{ minWidth: 0 }}>
                        <Group gap={6} wrap="wrap" align="center">
                            <Text fw={800} size="sm" c="navy.9" lh={1.2}>
                                Últimas notificaciones
                            </Text>
                            {haySinLeer ? (
                                <Badge size="xs" radius="xl" color="red" variant="filled">
                                    {unreadCount > 0 ? `${unreadCount} sin leer` : 'Sin leer'}
                                </Badge>
                            ) : (
                                <Badge size="xs" radius="xl" color="teal" variant="light">
                                    Al día
                                </Badge>
                            )}
                            {esReciente && haySinLeer && (
                                <Badge size="xs" radius="xl" color="red.8" variant="dot">
                                    Nueva
                                </Badge>
                            )}
                        </Group>
                        {haySinLeer && (
                            <Text fz={11} c="dimmed" visibleFrom="sm" lh={1.2}>
                                Las pendientes aparecen primero · haz clic para abrir o marca con ✓
                            </Text>
                        )}
                    </Box>
                </Group>

                <Group gap={6} wrap="wrap">
                    <SegmentedControl
                        size="xs"
                        radius="md"
                        value={vista}
                        onChange={setVista}
                        data={[
                            { label: 'Todas', value: 'todas' },
                            { label: unreadCount > 0 ? `Pendientes (${unreadCount})` : 'Pendientes', value: 'no-leidas' },
                        ]}
                    />
                    {haySinLeer && (
                        <Button
                            size="compact-xs"
                            variant="light"
                            color="red"
                            tt="none"
                            leftSection={<IconChecks size={14} />}
                            loading={marcar.isPending}
                            onClick={() => marcar.mutate({ todas: true })}
                        >
                            Marcar todas
                        </Button>
                    )}
                    <Button
                        component={Link}
                        href="/superuser/notificaciones"
                        size="compact-xs"
                        variant="subtle"
                        color="brand.7"
                        tt="none"
                        rightSection={<IconChevronRight size={14} />}
                    >
                        Ver todas
                    </Button>
                </Group>
            </Group>

            {isLoading && lista.length === 0 ? (
                <Group justify="center" py="xs" gap="xs">
                    <Loader size="xs" />
                    <Text size="xs" c="dimmed">Cargando notificaciones…</Text>
                </Group>
            ) : lista.length === 0 ? (
                <Group gap="xs" py={6} px={4}>
                    <ThemeIcon size={26} radius="xl" variant="light" color="gray">
                        <IconBellOff size={14} />
                    </ThemeIcon>
                    <Text size="xs" c="dimmed">
                        {vista === 'no-leidas' ? 'No tienes notificaciones pendientes.' : 'No tienes notificaciones recientes.'}
                    </Text>
                </Group>
            ) : (
                <ScrollArea.Autosize mah={290} type="auto" offsetScrollbars>
                    <Stack gap={6}>
                        {lista.map((notif) => {
                            const { color, icon } = getTipoMeta(notif.tipo, 15, notif.url);
                            const noLeida = !notif.leida;
                            return (
                                <Box
                                    key={notif.id}
                                    role="button"
                                    tabIndex={0}
                                    onClick={() => abrir(notif)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' || e.key === ' ') {
                                            e.preventDefault();
                                            abrir(notif);
                                        }
                                    }}
                                    px="xs"
                                    py={7}
                                    style={{
                                        borderRadius: 10,
                                        cursor: notif.url ? 'pointer' : 'default',
                                        backgroundColor: noLeida ? 'rgba(255, 245, 245, 0.92)' : 'var(--mantine-color-gray-0)',
                                        border: `1px solid ${noLeida ? 'rgba(224, 49, 49, 0.35)' : 'var(--mantine-color-gray-2)'}`,
                                        borderLeft: noLeida ? '4px solid #e03131' : '1px solid var(--mantine-color-gray-2)',
                                        transition: 'background-color 180ms ease, border-color 180ms ease',
                                    }}
                                >
                                    <Group wrap="nowrap" align="flex-start" gap="xs">
                                        <ThemeIcon size={28} radius="xl" variant="light" color={noLeida ? 'red' : color} style={{ flexShrink: 0, marginTop: 1 }}>
                                            {icon}
                                        </ThemeIcon>
                                        <Box style={{ flex: 1, minWidth: 0 }}>
                                            <Group justify="space-between" align="center" wrap="nowrap" gap={6}>
                                                <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
                                                    {noLeida && <span className="notif-punto-nuevo" aria-hidden="true" />}
                                                    <Text size="xs" fw={noLeida ? 800 : 600} c="navy.9" truncate="end">
                                                        {notif.titulo}
                                                    </Text>
                                                </Group>
                                                <Group gap={4} wrap="nowrap" style={{ flexShrink: 0 }}>
                                                    <Text fz={11} c={noLeida ? 'red.7' : 'dimmed'} fw={noLeida ? 700 : 500} style={{ whiteSpace: 'nowrap' }}>
                                                        {tiempoRelativo(notif)}
                                                    </Text>
                                                    {noLeida && (
                                                        <Tooltip label="Marcar como leída" withArrow>
                                                            <ActionIcon
                                                                size="xs"
                                                                variant="subtle"
                                                                color="red"
                                                                radius="xl"
                                                                aria-label="Marcar como leída"
                                                                onClick={(e) => marcarUna(notif, e)}
                                                            >
                                                                <IconCheck size={13} />
                                                            </ActionIcon>
                                                        </Tooltip>
                                                    )}
                                                </Group>
                                            </Group>
                                            <Text size="xs" c="dimmed" lineClamp={1} lh={1.3} mt={1}>
                                                {notif.mensaje}
                                            </Text>
                                        </Box>
                                    </Group>
                                </Box>
                            );
                        })}
                    </Stack>
                </ScrollArea.Autosize>
            )}
        </Paper>
    );
}
