'use client';

import React, { useMemo, useState } from 'react';
import {
    ActionIcon,
    Avatar,
    Badge,
    Box,
    Button,
    Checkbox,
    Collapse,
    Group,
    Loader,
    Modal,
    Stack,
    Text,
    TextInput,
    Tooltip,
} from '@mantine/core';
import {
    IconBuildingStore,
    IconMessagePlus,
    IconSearch,
    IconUsersGroup,
    IconUsersPlus,
    IconX,
} from '@tabler/icons-react';
import { ZONA_CARACAS, fechaCaracas } from '@/app/constants/hora';
import classes from './chat.module.css';

function horaCorta(fecha) {
    if (!fecha) return '';
    try {
        if (fechaCaracas(fecha) === fechaCaracas()) {
            return new Date(fecha).toLocaleTimeString('es-VE', {
                timeZone: ZONA_CARACAS,
                hour: '2-digit',
                minute: '2-digit',
                hour12: true,
            });
        }
        return new Date(fecha).toLocaleDateString('es-VE', {
            timeZone: ZONA_CARACAS,
            day: '2-digit',
            month: '2-digit',
        });
    } catch {
        return '';
    }
}

export default function ChatSidebar({
    salas = [],
    salaActivaId,
    onSeleccionarSala,
    contactosInternos = [],
    clientesB2B = [],
    puedeAtenderClientes = false,
    onlineUserIds = new Set(),
    onlineUsuarios = [],
    miUsuarioId,
    onAbrirDirecto,
    onAbrirClienteB2B,
    onCrearGrupo,
    creandoSala = false,
    onCerrar,
    ocultarEnMovil = false,
}) {
    const [busqueda, setBusqueda] = useState('');
    const [verNuevoDirecto, setVerNuevoDirecto] = useState(false);
    const [verNuevoCliente, setVerNuevoCliente] = useState(false);
    const [modalGrupo, setModalGrupo] = useState(false);
    const [nombreGrupo, setNombreGrupo] = useState('');
    const [miembrosGrupo, setMiembrosGrupo] = useState([]);

    const q = busqueda.trim().toLowerCase();

    const salasFiltradas = useMemo(() => {
        if (!q) return salas;
        return salas.filter((s) =>
            String(s.nombre || '').toLowerCase().includes(q)
            || String(s.subtitulo || '').toLowerCase().includes(q)
            || String(s.ultimoMensajeTexto || '').toLowerCase().includes(q)
        );
    }, [salas, q]);

    const salaGeneral = salasFiltradas.find((s) => s.tipo === 'GENERAL');
    const salasGrupos = salasFiltradas.filter((s) => s.tipo === 'GRUPO');
    const salasClientes = salasFiltradas.filter((s) => s.tipo === 'CLIENTE_B2B');
    const salasDirectas = salasFiltradas.filter((s) => s.tipo === 'DIRECTO');

    const otrosCompaneros = useMemo(
        () => contactosInternos.filter((c) => Number(c.id) !== Number(miUsuarioId)),
        [contactosInternos, miUsuarioId]
    );

    const clientesSinSala = useMemo(
        () => clientesB2B.filter((c) => !c.salaId),
        [clientesB2B]
    );

    const alternarMiembroGrupo = (uid) => {
        const idNum = Number(uid);
        setMiembrosGrupo((prev) => (prev.includes(idNum) ? prev.filter((x) => x !== idNum) : [...prev, idNum]));
    };

    const enviarNuevoGrupo = async () => {
        const limpio = nombreGrupo.replace(/\s+/g, ' ').trim();
        if (limpio.length < 2 || miembrosGrupo.length < 1 || !onCrearGrupo) return;
        const ok = await onCrearGrupo({ nombre: limpio, participantes: miembrosGrupo });
        if (ok) {
            setModalGrupo(false);
            setNombreGrupo('');
            setMiembrosGrupo([]);
        }
    };

    const renderSala = (sala) => {
        const activa = Number(sala.id) === Number(salaActivaId);
        const estaOnline = sala.tipo === 'DIRECTO' && sala.otroUsuarioId && onlineUserIds.has(Number(sala.otroUsuarioId));
        return (
            <button
                key={sala.id}
                type="button"
                className={`${classes.salaItem} ${activa ? classes.salaItemActiva : ''}`}
                onClick={() => onSeleccionarSala(sala.id)}
            >
                <Box pos="relative" style={{ flexShrink: 0 }}>
                    <Avatar
                        src={sala.imagen || undefined}
                        radius="xl"
                        size={38}
                        color={sala.tipo === 'GENERAL' ? 'teal' : sala.tipo === 'GRUPO' ? 'grape' : sala.tipo === 'CLIENTE_B2B' ? 'indigo' : 'cyan'}
                    >
                        {(sala.tipo === 'GENERAL' || sala.tipo === 'GRUPO') ? <IconUsersGroup size={20} /> : String(sala.nombre || '?').slice(0, 2).toUpperCase()}
                    </Avatar>
                    {estaOnline && (
                        <Box pos="absolute" bottom={0} right={0} className={classes.puntoOnline} />
                    )}
                </Box>

                <Box style={{ flex: 1, minWidth: 0 }}>
                    <Group justify="space-between" wrap="nowrap" gap={4}>
                        <Text size="sm" fw={700} truncate c="dark.8">
                            {sala.nombre}
                        </Text>
                        <Text size="10px" c="dimmed" style={{ flexShrink: 0 }}>
                            {horaCorta(sala.ultimoMensajeAt)}
                        </Text>
                    </Group>

                    <Group justify="space-between" wrap="nowrap" gap={4} mt={2}>
                        <Text size="xs" c="dimmed" truncate>
                            {sala.ultimoMensajeTexto
                                ? `${sala.ultimoMensajeAutor ? `${sala.ultimoMensajeAutor}: ` : ''}${sala.ultimoMensajeTexto}`
                                : (sala.subtitulo || 'Sin mensajes aún')}
                        </Text>
                        {sala.noLeidos > 0 && (
                            <Badge size="xs" circle color="teal" variant="filled" style={{ flexShrink: 0 }}>
                                {sala.noLeidos > 99 ? '99+' : sala.noLeidos}
                            </Badge>
                        )}
                    </Group>
                </Box>
            </button>
        );
    };

    return (
        <Box className={`${classes.sidebar} ${ocultarEnMovil ? classes.sidebarOcultaMovil : ''}`}>
            <Box className={classes.sidebarHeader}>
                <Group gap={8} wrap="nowrap">
                    <IconUsersGroup size={18} />
                    <Text fw={700} size="sm">Chats Mediquir</Text>
                </Group>
                {onCerrar && (
                    <ActionIcon
                        variant="subtle"
                        color="gray.0"
                        size="sm"
                        radius="xl"
                        hiddenFrom="sm"
                        onClick={onCerrar}
                        aria-label="Cerrar chat"
                    >
                        <IconX size={16} />
                    </ActionIcon>
                )}
            </Box>

            <Box p={8} style={{ borderBottom: '1px solid #f1f5f9' }}>
                <TextInput
                    size="xs"
                    radius="md"
                    placeholder="Buscar sala o compañero..."
                    leftSection={<IconSearch size={14} />}
                    value={busqueda}
                    onChange={(e) => setBusqueda(e.currentTarget.value)}
                />
            </Box>

            <Box className={classes.sidebarLista}>
                {/* Equipo interno */}
                {salaGeneral && (
                    <>
                        <Box className={classes.seccionTitulo}>
                            <span>Grupo Interno</span>
                            <Text size="10px" c="teal.7" fw={700}>
                                {onlineUsuarios.length || onlineUserIds.size} en línea
                            </Text>
                        </Box>
                        {onlineUsuarios.length > 0 && (
                            <Group gap={6} px={12} py={5} bg="teal.0" wrap="nowrap" style={{ borderBottom: '1px solid #f1f5f9' }}>
                                <span className={classes.puntoOnline} style={{ flexShrink: 0 }} />
                                <Text size="11px" c="teal.9" fw={600} truncate>
                                    {onlineUsuarios.map((u) => u.primerNombre).join(', ')}
                                </Text>
                            </Group>
                        )}
                        {renderSala(salaGeneral)}
                    </>
                )}

                {/* Grupos Privados */}
                <Box className={classes.seccionTitulo}>
                    <span>Grupos Privados ({salasGrupos.length})</span>
                    {onCrearGrupo && (
                        <Tooltip label="Crear chat grupal privado" withArrow>
                            <ActionIcon
                                size="xs"
                                variant="subtle"
                                color="grape"
                                onClick={() => setModalGrupo(true)}
                            >
                                <IconUsersPlus size={14} />
                            </ActionIcon>
                        </Tooltip>
                    )}
                </Box>
                {salasGrupos.map(renderSala)}
                {salasGrupos.length === 0 && (
                    <Text size="xs" c="dimmed" px={12} py={8}>
                        Pulsa + para crear un grupo con integrantes específicos
                    </Text>
                )}

                {/* Clientes B2B (solo admins / administración) */}
                {puedeAtenderClientes && (
                    <>
                        <Box className={classes.seccionTitulo}>
                            <span>Clientes B2B ({salasClientes.length})</span>
                            {clientesSinSala.length > 0 && (
                                <Tooltip label="Iniciar chat con cliente B2B" withArrow>
                                    <ActionIcon
                                        size="xs"
                                        variant="subtle"
                                        color="indigo"
                                        onClick={() => setVerNuevoCliente((v) => !v)}
                                    >
                                        <IconBuildingStore size={14} />
                                    </ActionIcon>
                                </Tooltip>
                            )}
                        </Box>

                        <Collapse in={verNuevoCliente}>
                            <Box p={6} bg="indigo.0" style={{ borderBottom: '1px solid #e2e8f0' }}>
                                <Text size="11px" fw={700} c="indigo.9" mb={4}>
                                    Abrir chat con cliente B2B:
                                </Text>
                                {clientesSinSala.map((cli) => (
                                    <Button
                                        key={cli.clienteId}
                                        size="xs"
                                        variant="subtle"
                                        color="indigo"
                                        fullWidth
                                        justify="flex-start"
                                        disabled={creandoSala}
                                        onClick={() => {
                                            setVerNuevoCliente(false);
                                            onAbrirClienteB2B(cli.clienteId);
                                        }}
                                    >
                                        {cli.nombre}
                                    </Button>
                                ))}
                            </Box>
                        </Collapse>

                        {salasClientes.map(renderSala)}
                        {salasClientes.length === 0 && clientesB2B.length === 0 && (
                            <Text size="xs" c="dimmed" px={12} py={8}>
                                Sin clientes B2B registrados aún
                            </Text>
                        )}
                    </>
                )}

                {/* Mensajes Directos 1-a-1 */}
                <Box className={classes.seccionTitulo}>
                    <span>Mensajes Directos</span>
                    <Tooltip label="Nuevo mensaje directo" withArrow>
                        <ActionIcon
                            size="xs"
                            variant="subtle"
                            color="teal"
                            onClick={() => setVerNuevoDirecto((v) => !v)}
                        >
                            <IconMessagePlus size={14} />
                        </ActionIcon>
                    </Tooltip>
                </Box>

                <Collapse in={verNuevoDirecto}>
                    <Box p={6} bg="teal.0" style={{ borderBottom: '1px solid #e2e8f0' }}>
                        <Group justify="space-between" mb={4}>
                            <Text size="11px" fw={700} c="teal.9">Elegir compañero:</Text>
                            {creandoSala && <Loader size={12} color="teal" />}
                        </Group>
                        {otrosCompaneros.map((comp) => (
                            <Button
                                key={comp.id}
                                size="xs"
                                variant="subtle"
                                color="teal"
                                fullWidth
                                justify="space-between"
                                disabled={creandoSala}
                                rightSection={onlineUserIds.has(Number(comp.id)) ? <span className={classes.puntoOnline} /> : null}
                                onClick={() => {
                                    setVerNuevoDirecto(false);
                                    onAbrirDirecto(comp.id);
                                }}
                            >
                                {comp.nombre}
                            </Button>
                        ))}
                    </Box>
                </Collapse>

                {salasDirectas.map(renderSala)}
                {salasDirectas.length === 0 && !verNuevoDirecto && (
                    <Text size="xs" c="dimmed" px={12} py={8}>
                        Pulsa + para escribirle a un compañero
                    </Text>
                )}
            </Box>

            <Modal
                opened={modalGrupo}
                onClose={() => setModalGrupo(false)}
                title={<Text fw={800}>Nuevo chat grupal privado</Text>}
                centered
                zIndex={480}
            >
                <Stack gap="sm">
                    <TextInput
                        label="Nombre del grupo"
                        placeholder="Ej: Ventas y Administración"
                        maxLength={80}
                        withAsterisk
                        value={nombreGrupo}
                        onChange={(e) => setNombreGrupo(e.currentTarget.value)}
                    />
                    <Box>
                        <Text size="xs" fw={700} c="dimmed" mb={6}>
                            Selecciona los integrantes (tú quedas incluido):
                        </Text>
                        <Stack gap={6} mah={240} style={{ overflowY: 'auto' }}>
                            {otrosCompaneros.map((comp) => (
                                <Checkbox
                                    key={comp.id}
                                    color="teal"
                                    checked={miembrosGrupo.includes(Number(comp.id))}
                                    onChange={() => alternarMiembroGrupo(comp.id)}
                                    label={
                                        <Group gap={8} wrap="nowrap">
                                            <Avatar src={comp.imagen || undefined} size={22} radius="xl" />
                                            <Box>
                                                <Text size="sm" fw={600} lh={1.2}>{comp.nombre}</Text>
                                                <Text size="11px" c="dimmed">{comp.puesto}</Text>
                                            </Box>
                                        </Group>
                                    }
                                />
                            ))}
                        </Stack>
                    </Box>
                    <Button
                        color="teal"
                        loading={creandoSala}
                        disabled={nombreGrupo.trim().length < 2 || miembrosGrupo.length < 1}
                        onClick={enviarNuevoGrupo}
                    >
                        Crear grupo ({miembrosGrupo.length + 1} integrantes)
                    </Button>
                </Stack>
            </Modal>
        </Box>
    );
}
