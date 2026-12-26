'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
    Alert, Badge, Box, Button, Collapse, Divider, Group, Loader, Modal, NumberInput, Paper, Stack, Text, TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconCalculator, IconCheck, IconChecks } from '@tabler/icons-react';
import { COLOR_AUDITORIA, ETIQUETA_AUDITORIA, estadoAuditoriaProducto } from '@/app/constants/estadoInventario';

// Mini calculadora Bultos / Cajas / Sueltas -> unidades base
function CalculadoraEmpaque({ prod, onAplicar }) {
    const undCaja = Number(prod.unidadesPorCaja) || 0;
    const undBulto = Number(prod.unidadesPorBulto) > 1 ? Number(prod.unidadesPorBulto) : 0;
    const [bultos, setBultos] = useState('');
    const [cajas, setCajas] = useState('');
    const [sueltas, setSueltas] = useState('');
    if (!undCaja && !undBulto) return null;

    const total = (Number(bultos) || 0) * undBulto + (Number(cajas) || 0) * undCaja + (Number(sueltas) || 0);
    return (
        <Paper withBorder p="xs" radius="sm" bg="gray.0" mt={6}>
            <Group gap="xs" wrap="wrap" align="flex-end">
                {undBulto > 0 && (
                    <NumberInput size="xs" w={92} label={`Bultos (×${undBulto})`} min={0} allowDecimal={false} hideControls value={bultos} onChange={setBultos} />
                )}
                {undCaja > 0 && (
                    <NumberInput size="xs" w={92} label={`Cajas (×${undCaja})`} min={0} allowDecimal={false} hideControls value={cajas} onChange={setCajas} />
                )}
                <NumberInput size="xs" w={92} label="Sueltas" min={0} allowDecimal={false} hideControls value={sueltas} onChange={setSueltas} />
                <Button size="xs" variant="light" color="teal" onClick={() => onAplicar(total)}>
                    Usar {total}
                </Button>
            </Group>
        </Paper>
    );
}

// Modal para auditar un producto individual o un grupo completo (carga TODOS los hermanos desde la API).
export default function AuditarModal({ objetivo, onCerrar, onListo }) {
    const esGrupo = objetivo?.tipo === 'grupo';
    const [cargando, setCargando] = useState(false);
    const [hermanos, setHermanos] = useState([]);
    const [infoGrupo, setInfoGrupo] = useState(null);
    const [conteos, setConteos] = useState({}); // id -> valor
    const [calcAbierta, setCalcAbierta] = useState({}); // id -> bool
    const [nota, setNota] = useState('');
    const [guardando, setGuardando] = useState(false);
    const [conflicto, setConflicto] = useState(null); // { cambios: [...] }
    const inputRefs = useRef({});

    const enfocarInput = (id) => {
        const el = inputRefs.current[id];
        if (el) {
            el.focus();
            if (typeof el.select === 'function') el.select();
        }
    };

    useEffect(() => {
        if (!objetivo) return;
        setConteos({});
        setCalcAbierta({});
        setNota('');
        setConflicto(null);
        if (objetivo.tipo === 'grupo') {
            setCargando(true);
            setInfoGrupo(objetivo.grupo);
            fetch(`/api/inventario/auditoria-stock?grupoId=${objetivo.grupo.id}`)
                .then((r) => r.json().then((j) => ({ ok: r.ok, j })))
                .then(({ ok, j }) => {
                    if (!ok) throw new Error(j.error || 'No se pudo cargar el grupo');
                    setInfoGrupo(j.grupo);
                    setHermanos(j.productos || []);
                })
                .catch((e) => {
                    notifications.show({ color: 'red', title: 'Error', message: e.message });
                    onCerrar();
                })
                .finally(() => setCargando(false));
        } else {
            const f = objetivo.fila;
            setInfoGrupo(null);
            setHermanos([{
                id: f.id,
                codigo: f.codigo,
                nombre: f.nombre,
                marca: f.marca?.nombre || null,
                stock: Number(f.stockAlmacen) || 0,
                auditado: Boolean(f.inventarioAuditado),
                enFalla: Boolean(f.enFalla),
                estadoAuditoria: f.estadoAuditoria || estadoAuditoriaProducto(f),
                unidadesPorCaja: f.unidadesPorCaja,
                unidadesPorBulto: f.unidadesPorBulto,
            }]);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [objetivo]);

    if (!objetivo) return null;

    const sumaNueva = hermanos.reduce((acc, p) => {
        const v = conteos[p.id];
        if (v !== '' && v != null && Number.isFinite(Number(v))) return acc + Number(v);
        return acc + (Number(p.stock) || 0);
    }, 0);

    const llenados = hermanos.filter((p) => conteos[p.id] !== '' && conteos[p.id] != null);

    const guardar = async (forzar = false) => {
        if (!llenados.length) return notifications.show({ color: 'orange', message: 'Escribe al menos una cantidad contada.' });
        setGuardando(true);
        try {
            const payload = esGrupo
                ? {
                    accion: 'AUDITAR_GRUPO',
                    grupoId: infoGrupo.id,
                    nota: nota.trim() || null,
                    forzar,
                    conteos: llenados.map((p) => ({ productoId: p.id, stockReal: Number(conteos[p.id]), esperado: p.stock })),
                }
                : {
                    accion: 'AUDITAR_PRODUCTO',
                    productoId: hermanos[0].id,
                    stockReal: Number(conteos[hermanos[0].id]),
                    esperado: hermanos[0].stock,
                    nota: nota.trim() || null,
                    forzar,
                };
            const res = await fetch('/api/inventario/auditoria-stock', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            });
            const j = await res.json().catch(() => ({}));
            if (res.status === 409 && j.cambio) {
                setConflicto(j);
                notifications.show({ color: 'orange', title: 'El stock cambió mientras contabas', message: j.error, autoClose: 10000 });
                return;
            }
            if (!res.ok) throw new Error(j.error || 'No se pudo guardar la auditoría');
            notifications.show({
                color: 'teal',
                title: esGrupo ? 'Grupo auditado' : 'Producto auditado',
                message: esGrupo ? `${infoGrupo.nombre}: ${llenados.length} marca(s) actualizada(s).` : `${hermanos[0].nombre}: stock fijado en ${conteos[hermanos[0].id]}.`,
            });
            onListo?.();
            onCerrar();
        } catch (e) {
            notifications.show({ color: 'red', title: 'Error', message: e.message });
        } finally {
            setGuardando(false);
        }
    };

    const restoEnCeroYGuardar = async () => {
        if (!esGrupo) return guardar(false);
        const vacios = hermanos.filter((p) => conteos[p.id] === '' || conteos[p.id] == null);
        if (!vacios.length) return guardar(false);
        const nombresVacios = vacios.slice(0, 4).map((p) => p.marca || p.nombre).join(', ');
        const extra = vacios.length > 4 ? ` y ${vacios.length - 4} más` : '';
        if (!window.confirm(`Se pondrán en 0 (en falla / rojo) las ${vacios.length} marca(s) sin número (${nombresVacios}${extra}) y se guardará todo el grupo "${infoGrupo.nombre}".\n\n¿Continuar?`)) return;
        setGuardando(true);
        try {
            const res = await fetch('/api/inventario/auditoria-stock', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    accion: 'AUDITAR_GRUPO',
                    grupoId: infoGrupo.id,
                    nota: nota.trim() || null,
                    conteos: hermanos.map((p) => ({
                        productoId: p.id,
                        stockReal: (conteos[p.id] !== '' && conteos[p.id] != null) ? Number(conteos[p.id]) : 0,
                        esperado: p.stock,
                    })),
                }),
            });
            const j = await res.json().catch(() => ({}));
            if (res.status === 409 && j.cambio) {
                setConflicto(j);
                notifications.show({ color: 'orange', title: 'El stock cambió mientras contabas', message: j.error, autoClose: 10000 });
                return;
            }
            if (!res.ok) throw new Error(j.error || 'No se pudo guardar la auditoría');
            notifications.show({
                color: 'teal',
                title: 'Grupo auditado',
                message: `${infoGrupo.nombre}: ${hermanos.length} marca(s) confirmada(s) (resto en 0).`,
            });
            onListo?.();
            onCerrar();
        } catch (e) {
            notifications.show({ color: 'red', title: 'Error', message: e.message });
        } finally {
            setGuardando(false);
        }
    };

    const marcarGrupoFalla = async () => {
        if (!window.confirm(`¿Confirmas que NO queda existencia de "${infoGrupo.nombre}" en NINGUNA marca? Todas las ${hermanos.length} marca(s) pasarán a 0 (rojo) y quedarán bloqueadas para facturar.`)) return;
        setGuardando(true);
        try {
            const res = await fetch('/api/inventario/auditoria-stock', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ accion: 'REPORTAR_FALLA', grupoId: infoGrupo.id, nota: nota.trim() || null }),
            });
            const j = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(j.error || 'No se pudo marcar en falla');
            notifications.show({ color: 'red', title: 'Falla registrada', message: `${infoGrupo.nombre} quedó en 0 (rojo).` });
            onListo?.();
            onCerrar();
        } catch (e) {
            notifications.show({ color: 'red', title: 'Error', message: e.message });
        } finally {
            setGuardando(false);
        }
    };

    return (
        <Modal
            opened={Boolean(objetivo)}
            onClose={onCerrar}
            centered
            size={esGrupo ? 'lg' : 'md'}
            title={<Text fw={800}>{esGrupo ? `Auditar grupo · ${infoGrupo?.nombre || ''}` : `Auditar stock · ${hermanos[0]?.nombre || ''}`}</Text>}
        >
            {cargando ? (
                <Group justify="center" py="xl"><Loader size="sm" /><Text size="sm" c="dimmed">Cargando marcas del grupo…</Text></Group>
            ) : (
                <Stack gap="sm">
                    <Alert color="blue" variant="light" py="xs">
                        <Text size="xs">
                            Escribe la cantidad física real de cada {esGrupo ? 'marca' : 'producto'}. Si no queda nada, pon <b>0</b> (pasa a <b>rojo / en falla</b>). Si hay existencia (&gt; 0), pasa a <b>verde (auditado)</b>.
                        </Text>
                    </Alert>

                    {conflicto && (
                        <Alert color="orange" icon={<IconAlertTriangle size={16} />} title="Stock modificado mientras contabas">
                            <Text size="xs">
                                {conflicto.cambios?.map((c) => `${c.nombre}: era ${c.stockAnterior}, ahora ${c.stockActual}`).join(' · ')}
                            </Text>
                            <Button mt="xs" size="xs" color="orange" loading={guardando} onClick={() => guardar(true)}>
                                Mi conteo ya lo considera: guardar de todos modos
                            </Button>
                        </Alert>
                    )}

                    <Stack gap={8}>
                        {hermanos.map((p, idx) => {
                            const tieneEmpaque = (Number(p.unidadesPorCaja) || 0) > 0 || (Number(p.unidadesPorBulto) || 0) > 1;
                            const est = p.estadoAuditoria || 'pendiente';
                            const siguiente = hermanos[idx + 1];
                            return (
                                <Paper key={p.id} withBorder radius="sm" p="xs" bg={est === 'falla' ? 'red.0' : est === 'auditado' ? 'teal.0' : 'orange.0'}>
                                    <Group justify="space-between" wrap="wrap" gap="xs" align="center">
                                        <Box style={{ flex: '1 1 200px', minWidth: 0 }}>
                                            <Group gap={6} wrap="nowrap">
                                                <Text size="sm" fw={700} lineClamp={1}>{p.marca || p.nombre}</Text>
                                                <Badge size="xs" color={COLOR_AUDITORIA[est]} variant={est === 'pendiente' ? 'light' : 'filled'}>
                                                    {ETIQUETA_AUDITORIA[est]}
                                                </Badge>
                                            </Group>
                                            <Text size="xs" c="dimmed" lineClamp={1}>
                                                {p.codigo} · {p.nombre} · En sistema: <b>{p.stock}</b>
                                            </Text>
                                        </Box>
                                        <Group gap={4} wrap="nowrap">
                                            <NumberInput
                                                ref={(el) => { inputRefs.current[p.id] = el; }}
                                                size="xs" w={110} min={0} allowNegative={false} decimalScale={2} hideControls
                                                placeholder="Contado"
                                                value={conteos[p.id] ?? ''}
                                                onChange={(v) => setConteos((c) => ({ ...c, [p.id]: v }))}
                                                onKeyDown={(e) => {
                                                    if (e.key !== 'Enter') return;
                                                    e.preventDefault();
                                                    if (siguiente) {
                                                        enfocarInput(siguiente.id);
                                                    } else if (llenados.length > 0) {
                                                        guardar(false);
                                                    }
                                                }}
                                                aria-label={`Cantidad contada de ${p.nombre}`}
                                            />
                                            <Button size="xs" color="red" variant="light" px={8} title="Poner en 0 (falla)" onClick={() => setConteos((c) => ({ ...c, [p.id]: 0 }))}>
                                                0
                                            </Button>
                                            {tieneEmpaque && (
                                                <Button size="xs" variant="default" px={8} title="Calcular desde bultos / cajas" onClick={() => setCalcAbierta((s) => ({ ...s, [p.id]: !s[p.id] }))}>
                                                    <IconCalculator size={14} />
                                                </Button>
                                            )}
                                        </Group>
                                    </Group>
                                    {tieneEmpaque && (
                                        <Collapse in={Boolean(calcAbierta[p.id])}>
                                            <CalculadoraEmpaque
                                                prod={p}
                                                onAplicar={(total) => {
                                                    setConteos((c) => ({ ...c, [p.id]: total }));
                                                    setCalcAbierta((s) => ({ ...s, [p.id]: false }));
                                                }}
                                            />
                                        </Collapse>
                                    )}
                                </Paper>
                            );
                        })}
                    </Stack>

                    {esGrupo && (
                        <Group justify="space-between" px={4}>
                            <Text size="xs" c="dimmed">Marcas con conteo escrito: <b>{llenados.length}</b> de {hermanos.length}</Text>
                            <Text size="sm" fw={800} c="navy.9">Total proyectado del grupo: {sumaNueva.toLocaleString('es-VE')}</Text>
                        </Group>
                    )}

                    <TextInput size="xs" label="Nota (opcional)" placeholder="Ej: conteo estante B, llegó mercancía nueva…" value={nota} onChange={(e) => setNota(e.currentTarget.value)} />

                    <Divider />
                    <Group justify="space-between" wrap="wrap" gap="xs">
                        {esGrupo ? (
                            <Button size="xs" color="red" variant="light" loading={guardando} onClick={marcarGrupoFalla}>
                                Marcar todo el grupo en falla (0)
                            </Button>
                        ) : <Box />}
                        <Group gap="xs" wrap="wrap">
                            <Button variant="default" size="sm" onClick={onCerrar} disabled={guardando}>Cancelar</Button>
                            {esGrupo && llenados.length > 0 && llenados.length < hermanos.length && (
                                <Button color="teal" variant="light" size="sm" leftSection={<IconChecks size={15} />} loading={guardando} onClick={restoEnCeroYGuardar}>
                                    Resto en 0 y guardar todo
                                </Button>
                            )}
                            <Button color="teal" size="sm" leftSection={<IconCheck size={16} />} loading={guardando} disabled={!llenados.length} onClick={() => guardar(false)}>
                                {esGrupo ? `Guardar auditoría (${llenados.length})` : 'Confirmar stock'}
                            </Button>
                        </Group>
                    </Group>
                </Stack>
            )}
        </Modal>
    );
}
