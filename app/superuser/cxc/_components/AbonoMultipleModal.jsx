'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
    ActionIcon, Alert, Badge, Box, Button, Checkbox, Divider, Group, NumberInput, Paper,
    Radio, ScrollArea, SegmentedControl, Select, SimpleGrid, Stack, Switch, Table, Text, TextInput, Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
    IconAlertTriangle, IconArrowDown, IconArrowUp, IconArrowsExchange, IconBuildingBank,
    IconCheck, IconCircleCheck, IconDiscount, IconInfoCircle, IconPlus, IconPrinter, IconSparkles,
} from '@tabler/icons-react';
import { fechaCaracas } from '@/app/constants/hora';
import { useTasaBcvPorFecha } from '@/hooks/useTasaBcv';
import { Dialogo } from './Piezas';
import CuentasDestinoModal, { metodoSugeridoPorCuenta, useCuentasDestino } from './CuentasDestinoModal';
import { bolivares, dolares, enviar, fmtFecha, r2, usd, useEsTelefono } from './utilidades';
import classes from './cxc.module.css';

const METODOS_PAGO = ['Transferencia', 'Pago Móvil', 'Zelle', 'Efectivo ($)', 'Efectivo (Bs)', 'Otro'];

const puedeRetenerFactura = (f) => !f.manual && f.tipoDoc === 'FACTURA' && Number(f.retEsperada) > 0 && !f.retEstado;

export default function AbonoMultipleModal({ grupo, onCerrar, onVerTransferencias = null }) {
    const queryClient = useQueryClient();
    const telefono = useEsTelefono();
    const { data: dataCuentas } = useCuentasDestino();
    const cuentasDestino = useMemo(() => dataCuentas?.cuentas || [], [dataCuentas]);

    // Solo cuentas por cobrar reales con saldo pendiente del cliente (ordenadas de la más antigua a la más reciente)
    const facturasPendientes = useMemo(() => (
        (grupo?.filas || [])
            .filter((f) => !f.manual && !f.pagada && Number(f.saldo) > 0.005)
            .sort((a, b) => String(a.vence || a.emision || '').localeCompare(String(b.vence || b.emision || '')) || String(a.documento || '').localeCompare(String(b.documento || '')))
    ), [grupo]);
    const manualesPendientes = useMemo(() => (grupo?.filas || []).filter((f) => f.manual && !f.pagada && Number(f.saldo) > 0.005).length, [grupo]);

    // Paso 1: Datos de la transferencia
    const [moneda, setMoneda] = useState('USD');
    const [montoOriginal, setMontoOriginal] = useState('');
    const [fecha, setFecha] = useState(fechaCaracas());
    const [tasaCambio, setTasaCambio] = useState('');
    const [aTasaFactura, setATasaFactura] = useState(false);
    const [cuentaDestinoId, setCuentaDestinoId] = useState(null);
    const [metodoPago, setMetodoPago] = useState('Transferencia');
    const [referencia, setReferencia] = useState('');
    const [notas, setNotas] = useState('');

    // Paso 2: Selección ordenada de facturas y retención de IVA
    const [seleccionadasIds, setSeleccionadasIds] = useState([]); // orden de aplicación (primero la más antigua)
    const [retencionesMap, setRetencionesMap] = useState({}); // { [cuentaId]: boolean }

    // Paso 3: Qué hacer si la transferencia no cubre todas las facturas seleccionadas
    const [modoFaltante, setModoFaltante] = useState('PARCIAL'); // 'PARCIAL' | 'DESCUENTO'
    const [modoDescuento, setModoDescuento] = useState('ULTIMAS'); // 'ULTIMAS' | 'PROPORCIONAL' | 'MANUAL'
    const [descuentosManuales, setDescuentosManuales] = useState({}); // { [cuentaId]: number }
    const [motivoDescuento, setMotivoDescuento] = useState('Descuento por pago conjunto de varias facturas');

    // Modales auxiliares y pantalla de éxito
    const [cuentasModalAbierto, setCuentasModalAbierto] = useState(false);
    const [resultadoGuardado, setResultadoGuardado] = useState(null);
    const [imprimiendoRecibo, setImprimiendoRecibo] = useState(false);

    const { tasa: tasaDeFecha, fechaTasa, cargando: cargandoTasaFecha, esFechaPasada } = useTasaBcvPorFecha(fecha, {
        enabled: Boolean(grupo),
    });

    const facturaPorId = useMemo(() => new Map(facturasPendientes.map((f) => [f.id, f])), [facturasPendientes]);

    const tasaFacturaComun = useMemo(() => {
        if (!seleccionadasIds.length) return null;
        const tasas = seleccionadasIds
            .map((id) => Number(facturaPorId.get(id)?.tasaVenta) || 0)
            .filter((t) => t > 0);
        if (tasas.length !== seleccionadasIds.length) return null;
        const primera = tasas[0];
        return tasas.every((t) => Math.abs(t - primera) < 0.005) ? primera : null;
    }, [seleccionadasIds, facturaPorId]);

    useEffect(() => {
        if (!grupo) return;
        setMoneda('USD');
        setMontoOriginal('');
        setFecha(fechaCaracas());
        setATasaFactura(false);
        setTasaCambio(tasaDeFecha > 0 ? tasaDeFecha : '');
        setCuentaDestinoId(null);
        setMetodoPago('Transferencia');
        setReferencia('');
        setNotas('');
        setSeleccionadasIds([]);
        setRetencionesMap({});
        setModoFaltante('PARCIAL');
        setModoDescuento('ULTIMAS');
        setDescuentosManuales({});
        setMotivoDescuento('Descuento por pago conjunto de varias facturas');
        setResultadoGuardado(null);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [grupo?.id]);

    useEffect(() => {
        if (aTasaFactura && !tasaFacturaComun) {
            setATasaFactura(false);
            return;
        }
        if (aTasaFactura && tasaFacturaComun > 0) {
            setTasaCambio(tasaFacturaComun);
        } else if (tasaDeFecha > 0) {
            setTasaCambio(tasaDeFecha);
        } else if (!cargandoTasaFecha && esFechaPasada) {
            setTasaCambio('');
        }
    }, [fecha, tasaDeFecha, cargandoTasaFecha, esFechaPasada, aTasaFactura, tasaFacturaComun]);

    const tasaNum = aTasaFactura && tasaFacturaComun > 0
        ? tasaFacturaComun
        : (Number(tasaCambio) > 0 ? Number(tasaCambio) : (Number(tasaDeFecha) > 0 ? Number(tasaDeFecha) : 0));
    const montoOrigNum = Number(montoOriginal) > 0 ? r2(montoOriginal) : 0;
    const montoTransferenciaUsd = moneda === 'USD'
        ? montoOrigNum
        : (tasaNum > 0 ? r2(montoOrigNum / tasaNum) : 0);
    const montoTransferenciaBs = moneda === 'BS'
        ? montoOrigNum
        : (tasaNum > 0 ? r2(montoOrigNum * tasaNum) : 0);

    const seleccionarCuentaDestino = (val) => {
        setCuentaDestinoId(val);
        const cta = cuentasDestino.find((c) => String(c.id) === String(val));
        if (!cta) return;
        const sugerido = metodoSugeridoPorCuenta(cta);
        if (sugerido) setMetodoPago(sugerido);
        if (!montoOrigNum && (cta.moneda === 'BS' || cta.moneda === 'USD')) {
            setMoneda(cta.moneda);
        }
    };

    const alternarFactura = (id) => {
        setSeleccionadasIds((prev) => {
            if (prev.includes(id)) return prev.filter((x) => x !== id);
            return [...prev, id];
        });
    };

    const moverFactura = (id, delta) => {
        setSeleccionadasIds((prev) => {
            const idx = prev.indexOf(id);
            const destino = idx + delta;
            if (idx < 0 || destino < 0 || destino >= prev.length) return prev;
            const copia = [...prev];
            [copia[idx], copia[destino]] = [copia[destino], copia[idx]];
            return copia;
        });
    };

    const elegiblesRetencionSeleccionadas = useMemo(
        () => seleccionadasIds.map((id) => facturaPorId.get(id)).filter((f) => f && puedeRetenerFactura(f)),
        [seleccionadasIds, facturaPorId],
    );
    const todasElegiblesConRet = elegiblesRetencionSeleccionadas.length > 0
        && elegiblesRetencionSeleccionadas.every((f) => Boolean(retencionesMap[f.id]));

    const alternarRetencionGlobal = (checked) => {
        setRetencionesMap((prev) => {
            const next = { ...prev };
            const objetivo = seleccionadasIds.length > 0
                ? seleccionadasIds.map((id) => facturaPorId.get(id)).filter(Boolean)
                : facturasPendientes;
            for (const f of objetivo) {
                if (puedeRetenerFactura(f)) next[f.id] = checked;
            }
            return next;
        });
    };

    const seleccionarTodas = () => setSeleccionadasIds(facturasPendientes.map((f) => f.id));
    const limpiarSeleccion = () => setSeleccionadasIds([]);
    const seleccionarHastaCubrir = () => {
        if (!(montoTransferenciaUsd > 0)) return;
        let acum = 0;
        const ids = [];
        for (const f of facturasPendientes) {
            const ret = puedeRetenerFactura(f) && retencionesMap[f.id] ? Math.min(Number(f.retEsperada), Number(f.saldo)) : 0;
            const neto = r2(Math.max(0, Number(f.saldo) - ret));
            if (acum >= montoTransferenciaUsd - 0.01) break;
            ids.push(f.id);
            acum = r2(acum + neto);
        }
        setSeleccionadasIds(ids);
    };

    // Cálculo en vivo de cada factura seleccionada + distribución exacta (espejo de abonoMultiple.js)
    const simulacion = useMemo(() => {
        const items = seleccionadasIds
            .map((id) => facturaPorId.get(id))
            .filter(Boolean)
            .map((f) => {
                const retActiva = puedeRetenerFactura(f) && Boolean(retencionesMap[f.id]);
                const retUsd = retActiva ? r2(Math.min(Number(f.retEsperada), Number(f.saldo))) : 0;
                const saldoNetoUsd = r2(Math.max(0, Number(f.saldo) - retUsd));
                return { ...f, retActiva, retUsd, saldoNetoUsd };
            });

        const totalSaldoOriginalUsd = r2(items.reduce((s, it) => s + Number(it.saldo), 0));
        const totalRetencionUsd = r2(items.reduce((s, it) => s + it.retUsd, 0));
        const totalNetoUsd = r2(items.reduce((s, it) => s + it.saldoNetoUsd, 0));
        const diferencia = r2(montoTransferenciaUsd - totalNetoUsd);

        const estadoMonto = !items.length || !(montoTransferenciaUsd > 0)
            ? 'INCOMPLETO'
            : diferencia > 0.01
                ? 'EXCEDE'
                : diferencia < -0.01
                    ? 'FALTA'
                    : 'EXACTO';

        const faltanteUsd = estadoMonto === 'FALTA' ? r2(-diferencia) : 0;
        const sobranteUsd = estadoMonto === 'EXCEDE' ? r2(diferencia) : 0;

        let plan = [];
        let errorManual = null;

        if (estadoMonto === 'EXACTO') {
            let restante = montoTransferenciaUsd;
            plan = items.map((it, idx) => {
                const esUltima = idx === items.length - 1;
                const pago = esUltima ? r2(Math.min(it.saldoNetoUsd, Math.max(0, restante))) : r2(Math.min(it.saldoNetoUsd, restante));
                restante = r2(Math.max(0, restante - pago));
                const pagoFinal = esUltima && Math.abs(it.saldoNetoUsd - pago) <= 0.01 ? it.saldoNetoUsd : pago;
                return { ...it, pagoUsd: pagoFinal, descuentoUsd: 0, saldoFinalUsd: r2(Math.max(0, it.saldoNetoUsd - pagoFinal)), estado: 'SALDADA' };
            });
        } else if (estadoMonto === 'FALTA' && modoFaltante === 'PARCIAL') {
            let restante = montoTransferenciaUsd;
            plan = items.map((it) => {
                const pago = r2(Math.min(it.saldoNetoUsd, Math.max(0, restante)));
                restante = r2(Math.max(0, restante - pago));
                const saldoFinalUsd = r2(Math.max(0, it.saldoNetoUsd - pago));
                const estado = pago <= 0.005 ? 'SIN_COBERTURA' : (saldoFinalUsd <= 0.005 ? 'SALDADA' : 'PARCIAL');
                return { ...it, pagoUsd: pago, descuentoUsd: 0, saldoFinalUsd, estado };
            });
        } else if (estadoMonto === 'FALTA' && modoFaltante === 'DESCUENTO') {
            if (modoDescuento === 'PROPORCIONAL') {
                let pagoRest = montoTransferenciaUsd;
                let descRest = faltanteUsd;
                plan = items.map((it, idx) => {
                    const esUltima = idx === items.length - 1;
                    const desc = esUltima
                        ? r2(Math.min(it.saldoNetoUsd, Math.max(0, descRest)))
                        : r2(Math.min(it.saldoNetoUsd, (it.saldoNetoUsd / totalNetoUsd) * faltanteUsd));
                    const pago = esUltima
                        ? r2(Math.max(0, it.saldoNetoUsd - desc))
                        : r2(Math.min(pagoRest, Math.max(0, it.saldoNetoUsd - desc)));
                    const descFinal = r2(Math.max(0, it.saldoNetoUsd - pago));
                    pagoRest = r2(Math.max(0, pagoRest - pago));
                    descRest = r2(Math.max(0, descRest - descFinal));
                    return { ...it, pagoUsd: pago, descuentoUsd: descFinal, saldoFinalUsd: 0, estado: descFinal > 0.005 ? 'CON_DESCUENTO' : 'SALDADA' };
                });
            } else if (modoDescuento === 'MANUAL') {
                let sumaDesc = 0;
                plan = items.map((it) => {
                    const desc = r2(Math.max(0, Number(descuentosManuales[it.id] || 0)));
                    sumaDesc = r2(sumaDesc + desc);
                    if (desc > it.saldoNetoUsd + 0.005) errorManual = `El descuento en ${it.documento} supera su saldo neto (${dolares(it.saldoNetoUsd)}).`;
                    const pago = r2(Math.max(0, it.saldoNetoUsd - desc));
                    return { ...it, pagoUsd: pago, descuentoUsd: desc, saldoFinalUsd: 0, estado: desc > 0.005 ? 'CON_DESCUENTO' : 'SALDADA' };
                });
                if (!errorManual && Math.abs(sumaDesc - faltanteUsd) > 0.02) {
                    const difDesc = r2(faltanteUsd - sumaDesc);
                    errorManual = difDesc > 0
                        ? `Faltan ${dolares(difDesc)} de descuento por asignar (total requerido: ${dolares(faltanteUsd)}).`
                        : `Te pasaste por ${dolares(-difDesc)} en los descuentos asignados (total requerido: ${dolares(faltanteUsd)}).`;
                }
            } else {
                // ULTIMAS (por defecto): dinero cubre en orden y descuento liquida las restantes
                let restante = montoTransferenciaUsd;
                plan = items.map((it) => {
                    const pago = r2(Math.min(it.saldoNetoUsd, Math.max(0, restante)));
                    restante = r2(Math.max(0, restante - pago));
                    const desc = r2(Math.max(0, it.saldoNetoUsd - pago));
                    return { ...it, pagoUsd: pago, descuentoUsd: desc, saldoFinalUsd: 0, estado: desc > 0.005 ? 'CON_DESCUENTO' : 'SALDADA' };
                });
            }
        } else {
            plan = items.map((it) => ({ ...it, pagoUsd: 0, descuentoUsd: 0, saldoFinalUsd: it.saldoNetoUsd, estado: 'PENDIENTE' }));
        }

        const porIdPlan = new Map(plan.map((p) => [p.id, p]));
        const sinCobertura = plan.filter((p) => p.estado === 'SIN_COBERTURA');
        const totalDescuentoPlan = r2(plan.reduce((s, p) => s + p.descuentoUsd, 0));

        return {
            items,
            plan,
            porIdPlan,
            totalSaldoOriginalUsd,
            totalRetencionUsd,
            totalNetoUsd,
            diferencia,
            estadoMonto,
            faltanteUsd,
            sobranteUsd,
            sinCobertura,
            totalDescuentoPlan,
            errorManual,
        };
    }, [seleccionadasIds, facturaPorId, retencionesMap, montoTransferenciaUsd, modoFaltante, modoDescuento, descuentosManuales]);

    // Al cambiar a modo MANUAL de descuento, precargar los montos con la distribución en últimas facturas para facilitar ajustes
    const cambiarModoDescuento = (nuevoModo) => {
        setModoDescuento(nuevoModo);
        if (nuevoModo === 'MANUAL' && simulacion.estadoMonto === 'FALTA') {
            let restante = montoTransferenciaUsd;
            const inicial = {};
            for (const it of simulacion.items) {
                const pago = r2(Math.min(it.saldoNetoUsd, Math.max(0, restante)));
                restante = r2(Math.max(0, restante - pago));
                inicial[it.id] = r2(Math.max(0, it.saldoNetoUsd - pago));
            }
            setDescuentosManuales(inicial);
        }
    };

    const guardar = useMutation({
        mutationFn: async () => {
            const payload = {
                clienteId: grupo.id,
                fecha,
                moneda,
                montoOriginal: montoOrigNum,
                tasaCambio: tasaNum || null,
                metodoPago,
                cuentaDestinoId: cuentaDestinoId ? Number(cuentaDestinoId) : null,
                referencia: referencia.trim() || null,
                notas: notas.trim() || null,
                modoFaltante: simulacion.estadoMonto === 'FALTA' ? modoFaltante : 'EXACTO',
                modoDescuento: simulacion.estadoMonto === 'FALTA' && modoFaltante === 'DESCUENTO' ? modoDescuento : 'ULTIMAS',
                motivoDescuento: simulacion.estadoMonto === 'FALTA' && modoFaltante === 'DESCUENTO' ? motivoDescuento.trim() : null,
                facturas: simulacion.plan.map((p) => ({
                    cuentaId: p.id,
                    retencion: Boolean(p.retActiva),
                    ...(modoFaltante === 'DESCUENTO' && modoDescuento === 'MANUAL' ? { montoDescuentoUsd: p.descuentoUsd } : {}),
                })),
            };
            return enviar('/api/finanzas/cxc/abonos-multiples', 'POST', payload);
        },
        onSuccess: (r) => {
            notifications.show({
                color: 'teal',
                title: 'Abono múltiple registrado',
                message: `${r.resumen.facturasAfectadas} factura(s) procesada(s) · ${r.resumen.facturasSaldadas} saldada(s) · ${r.resumen.cuentaDestinoNombre}`,
            });
            queryClient.invalidateQueries({ queryKey: ['cxc-libro'] });
            queryClient.invalidateQueries({ queryKey: ['cxc-transferencias'] });
            queryClient.invalidateQueries({ queryKey: ['cuentas'] });
            queryClient.invalidateQueries({ queryKey: ['comisiones'] });
            queryClient.invalidateQueries({ queryKey: ['cxc-seguimiento'] });
            setResultadoGuardado(r);
        },
        onError: (e) => notifications.show({ color: 'red', title: 'No se pudo registrar', message: e.message }),
    });

    const imprimirRecibo = async () => {
        if (!resultadoGuardado?.abonoIdsDinero?.length) return;
        const ventana = window.open('', '_blank');
        setImprimiendoRecibo(true);
        try {
            const r = await enviar('/api/finanzas/cxc/recibo', 'POST', { abonoIds: resultadoGuardado.abonoIdsDinero });
            const url = `/superuser/recibos/${r.id}`;
            if (ventana) ventana.location.href = url; else window.open(url, '_blank');
            notifications.show({ color: 'teal', message: r.yaExistia ? `Recibo N.º ${r.numero} (ya existía)` : `Recibo N.º ${r.numero} generado` });
            onCerrar(true);
        } catch (e) {
            if (ventana) ventana.close();
            notifications.show({ color: 'red', title: 'No se generó el recibo', message: e.message });
            setImprimiendoRecibo(false);
        }
    };

    if (!grupo) return null;

    // Pantalla de confirmación tras guardar con éxito
    if (resultadoGuardado) {
        const res = resultadoGuardado.resumen;
        return (
            <Dialogo abierto onCerrar={() => onCerrar(true)} titulo="Transferencia registrada" ancho="lg">
                <Stack gap="sm">
                    <Alert color="teal" variant="light" icon={<IconCircleCheck size={20} />}>
                        <Text size="sm" fw={700}>
                            Se aplicó {dolares(res.totalPagadoUsd)} ({bolivares(res.totalPagadoBs)}) en <b>{res.cuentaDestinoNombre}</b> a {res.facturasAfectadas} factura(s) de <b>{grupo.nombre}</b>.
                        </Text>
                        <Text size="xs" mt={4}>
                            {res.facturasSaldadas} factura(s) saldada(s)
                            {res.facturasParciales > 0 ? ` · ${res.facturasParciales} con abono parcial` : ''}
                            {res.retencionTotalUsd > 0 ? ` · Retención IVA: ${dolares(res.retencionTotalUsd)}` : ''}
                            {res.descuentoTotalUsd > 0 ? ` · Descuento otorgado: ${dolares(res.descuentoTotalUsd)}` : ''}
                        </Text>
                    </Alert>

                    <ScrollArea.Autosize mah="40dvh" type="auto">
                        <Table withTableBorder withColumnBorders fz="xs" verticalSpacing={6}>
                            <Table.Thead bg="#f1f5f9">
                                <Table.Tr>
                                    <Table.Th>Factura</Table.Th>
                                    <Table.Th ta="right">Retención</Table.Th>
                                    <Table.Th ta="right">Pagado</Table.Th>
                                    <Table.Th ta="right">Descuento</Table.Th>
                                    <Table.Th ta="right">Saldo final</Table.Th>
                                </Table.Tr>
                            </Table.Thead>
                            <Table.Tbody>
                                {(resultadoGuardado.resultados || []).map((f) => (
                                    <Table.Tr key={f.cuentaId}>
                                        <Table.Td fw={700}>{f.documento}</Table.Td>
                                        <Table.Td ta="right" c="grape.8">{f.retencionUsd > 0 ? dolares(f.retencionUsd) : '—'}</Table.Td>
                                        <Table.Td ta="right" fw={700} c="navy.9">{dolares(f.montoPagoUsd)}</Table.Td>
                                        <Table.Td ta="right" c="violet.8">{f.montoDescuentoUsd > 0 ? dolares(f.montoDescuentoUsd) : '—'}</Table.Td>
                                        <Table.Td ta="right">
                                            <Badge size="xs" variant="light" color={f.saldada ? 'teal' : 'orange'}>
                                                {f.saldada ? 'Saldada ($0.00)' : dolares(f.saldoRestanteUsd)}
                                            </Badge>
                                        </Table.Td>
                                    </Table.Tr>
                                ))}
                            </Table.Tbody>
                        </Table>
                    </ScrollArea.Autosize>

                    <Group justify="space-between" wrap="wrap" gap="xs" mt="xs">
                        {onVerTransferencias ? (
                            <Button
                                variant="subtle"
                                size="sm"
                                leftSection={<IconArrowsExchange size={16} />}
                                onClick={() => { onCerrar(true); onVerTransferencias(grupo.id); }}
                            >
                                Ver historial de transferencias
                            </Button>
                        ) : <Box />}
                        <Group gap="xs">
                            <Button variant="default" size="sm" onClick={() => onCerrar(true)}>Cerrar</Button>
                            {resultadoGuardado.abonoIdsDinero?.length > 0 && (
                                <Button
                                    size="sm"
                                    color="teal"
                                    leftSection={<IconPrinter size={16} />}
                                    loading={imprimiendoRecibo}
                                    onClick={imprimirRecibo}
                                    data-autofocus
                                >
                                    Imprimir recibo de cobro
                                </Button>
                            )}
                        </Group>
                    </Group>
                </Stack>
            </Dialogo>
        );
    }

    const cuentasOpciones = cuentasDestino.map((c) => ({
        value: String(c.id),
        label: `${c.nombre} (${c.moneda})${c.numeroCuenta ? ` · ${c.numeroCuenta}` : ''}`,
    }));

    const puedeGuardar = montoTransferenciaUsd > 0
        && Boolean(cuentaDestinoId)
        && Boolean(fecha)
        && !(cargandoTasaFecha && !aTasaFactura)
        && (moneda === 'USD' || tasaNum > 0)
        && simulacion.items.length > 0
        && simulacion.estadoMonto !== 'EXCEDE'
        && simulacion.estadoMonto !== 'INCOMPLETO'
        && !(simulacion.estadoMonto === 'FALTA' && modoFaltante === 'DESCUENTO' && simulacion.errorManual)
        && !(simulacion.estadoMonto === 'FALTA' && modoFaltante === 'PARCIAL' && simulacion.plan.every((p) => p.pagoUsd <= 0.005));

    const totalDeudaFacturas = r2(facturasPendientes.reduce((s, f) => s + Number(f.saldo), 0));

    return (
        <>
            <Dialogo abierto onCerrar={() => onCerrar(false)} titulo={`Registrar abono para varias facturas · ${grupo.nombre}`} ancho="xl">
                <Stack gap="sm">
                    {/* Resumen del cliente */}
                    <Group justify="space-between" wrap="wrap" p="xs" style={{ background: '#f4f7fc', borderRadius: 8, border: '1px solid #d5dbe5' }}>
                        <Box style={{ minWidth: 0 }}>
                            <Text fz={11} c="#5c6675" fw={700} tt="uppercase">Cliente</Text>
                            <Text fw={800} size="sm" c="navy.9" truncate="end">
                                {grupo.nombre} {grupo.rif ? `· ${grupo.rif}` : ''}
                            </Text>
                        </Box>
                        <Box ta="right">
                            <Text fz={11} c="#5c6675" fw={700} tt="uppercase">Deuda en facturas ({facturasPendientes.length})</Text>
                            <Text fw={900} fz={18} c="navy.9" style={{ fontVariantNumeric: 'tabular-nums' }}>{dolares(totalDeudaFacturas)}</Text>
                        </Box>
                    </Group>

                    {manualesPendientes > 0 && (
                        <Alert color="grape" variant="light" p="xs" icon={<IconInfoCircle size={16} />}>
                            Este cliente tiene también {manualesPendientes} cuenta(s) manual(es) pendiente(s); las cuentas manuales se abonan desde su propia fila.
                        </Alert>
                    )}

                    {/* PASO 1: Datos de la transferencia */}
                    <Paper withBorder p="sm" radius="md" bg="white">
                        <Text fz={12} fw={800} c="navy.9" tt="uppercase" mb={8}>
                            1. Datos de la transferencia / pago
                        </Text>
                        <Stack gap="xs">
                            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="xs">
                                <Box>
                                    <Text size="xs" fw={600} mb={4}>Moneda del monto recibido</Text>
                                    <SegmentedControl
                                        fullWidth
                                        size="xs"
                                        color="navy.9"
                                        classNames={{ root: classes.segRaiz, label: classes.segEtiqueta }}
                                        value={moneda}
                                        onChange={setMoneda}
                                        data={[
                                            { value: 'USD', label: 'Dólares ($)' },
                                            { value: 'BS', label: 'Bolívares (Bs)' },
                                        ]}
                                    />
                                </Box>
                                <NumberInput
                                    size="xs"
                                    label={`Monto de transferencia (${moneda === 'USD' ? 'USD' : 'Bs'})`}
                                    withAsterisk
                                    min={0}
                                    decimalScale={2}
                                    value={montoOriginal}
                                    onChange={setMontoOriginal}
                                    placeholder="0.00"
                                    inputMode="decimal"
                                    data-autofocus
                                />
                                <NumberInput
                                    size="xs"
                                    label="Tasa BCV (Bs/$)"
                                    description={aTasaFactura && tasaFacturaComun
                                        ? 'Tasa de la(s) factura(s)'
                                        : cargandoTasaFecha
                                            ? 'Consultando tasa BCV…'
                                            : tasaDeFecha > 0
                                                ? (esFechaPasada && fechaTasa ? `Vigente al ${fmtFecha(fechaTasa)}` : 'Vigente hoy')
                                                : (esFechaPasada ? `Sin tasa para ${fmtFecha(fecha)}` : 'Sin tasa BCV')}
                                    withAsterisk={moneda === 'BS'}
                                    min={0}
                                    decimalScale={4}
                                    value={tasaCambio}
                                    onChange={setTasaCambio}
                                    disabled={aTasaFactura && Boolean(tasaFacturaComun)}
                                    placeholder={cargandoTasaFecha ? 'Consultando…' : (tasaDeFecha ? String(tasaDeFecha) : 'Tasa BCV')}
                                    inputMode="decimal"
                                />
                            </SimpleGrid>

                            {tasaFacturaComun > 0 && (
                                <Box
                                    p="xs"
                                    style={{
                                        border: `1px solid ${aTasaFactura ? '#1971c2' : '#d5dbe5'}`,
                                        borderRadius: 8,
                                        background: aTasaFactura ? '#e7f5ff' : '#f8f9fa',
                                    }}
                                >
                                    <Switch
                                        size="xs"
                                        color="blue"
                                        fw={700}
                                        checked={aTasaFactura}
                                        onChange={(e) => setATasaFactura(e.currentTarget.checked)}
                                        label={`¿Este pago es a la tasa de la(s) factura(s)? (Bs ${tasaFacturaComun.toFixed(2)})`}
                                        description={aTasaFactura
                                            ? 'Se aplicará la tasa original de emisión de las facturas seleccionadas.'
                                            : (tasaDeFecha > 0
                                                ? `Actualmente usando tasa BCV del ${fmtFecha(fechaTasa || fecha)} (Bs ${tasaDeFecha.toFixed(2)}).`
                                                : 'Actívalo para mantener la tasa de emisión de las facturas.')}
                                    />
                                </Box>
                            )}

                            {montoOrigNum > 0 && tasaNum > 0 && (
                                <Group gap="xs" px={8} py={5} style={{ background: '#f8fafc', borderRadius: 6, border: '1px solid #e2e8f0' }}>
                                    <Text fz={12} c="#475569">Equivalente:</Text>
                                    <Badge size="sm" variant="filled" color="navy">
                                        {dolares(montoTransferenciaUsd)}
                                    </Badge>
                                    <Text fz={12} c="#475569">·</Text>
                                    <Badge size="sm" variant="light" color="indigo">
                                        {bolivares(montoTransferenciaBs)}
                                    </Badge>
                                    <Text fz={11} c="dimmed">(tasa {tasaNum.toFixed(2)})</Text>
                                </Group>
                            )}

                            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                                <Group gap={6} align="flex-end" wrap="nowrap">
                                    <Select
                                        size="xs"
                                        flex={1}
                                        label="¿A qué cuenta cayó el pago?"
                                        placeholder="Ej: Banco de Venezuela, Provincial, Zelle…"
                                        withAsterisk
                                        searchable
                                        data={cuentasOpciones}
                                        value={cuentaDestinoId}
                                        onChange={seleccionarCuentaDestino}
                                        leftSection={<IconBuildingBank size={14} />}
                                        nothingFoundMessage="No existe esa cuenta — agrégala con +"
                                        comboboxProps={{ withinPortal: true }}
                                    />
                                    <Tooltip label="Agregar o gestionar cuentas destino">
                                        <ActionIcon
                                            size={30}
                                            variant="light"
                                            color="indigo"
                                            onClick={() => setCuentasModalAbierto(true)}
                                            aria-label="Gestionar cuentas destino"
                                        >
                                            <IconPlus size={16} />
                                        </ActionIcon>
                                    </Tooltip>
                                </Group>
                                <SimpleGrid cols={2} spacing="xs">
                                    <Select
                                        size="xs"
                                        label="Método de pago"
                                        data={METODOS_PAGO}
                                        value={metodoPago}
                                        onChange={(v) => setMetodoPago(v || 'Transferencia')}
                                        allowDeselect={false}
                                        comboboxProps={{ withinPortal: true }}
                                    />
                                    <TextInput
                                        size="xs"
                                        type="date"
                                        label="Fecha del pago"
                                        max={fechaCaracas()}
                                        value={fecha}
                                        onChange={(e) => setFecha(e.currentTarget.value)}
                                    />
                                </SimpleGrid>
                            </SimpleGrid>

                            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                                <TextInput
                                    size="xs"
                                    label="Referencia"
                                    placeholder="N° de transferencia o pago móvil"
                                    value={referencia}
                                    onChange={(e) => setReferencia(e.currentTarget.value)}
                                    maxLength={100}
                                />
                                <TextInput
                                    size="xs"
                                    label="Notas (opcional)"
                                    placeholder="Ej: Pago quincenal, transferencia de socio…"
                                    value={notas}
                                    onChange={(e) => setNotas(e.currentTarget.value)}
                                    maxLength={250}
                                />
                            </SimpleGrid>
                        </Stack>
                    </Paper>

                    {/* PASO 2: Selección de facturas y retención de IVA */}
                    <Paper withBorder p="sm" radius="md" bg="white">
                        <Group justify="space-between" align="center" wrap="wrap" gap="xs" mb={8}>
                            <Text fz={12} fw={800} c="navy.9" tt="uppercase">
                                2. Selecciona las facturas que cubre esta transferencia ({seleccionadasIds.length} de {facturasPendientes.length})
                            </Text>
                            <Group gap={6} wrap="wrap">
                                <Button
                                    size="compact-xs"
                                    variant="light"
                                    color="indigo"
                                    leftSection={<IconSparkles size={13} />}
                                    disabled={!(montoTransferenciaUsd > 0)}
                                    onClick={seleccionarHastaCubrir}
                                >
                                    Auto-seleccionar hasta cubrir monto
                                </Button>
                                <Button size="compact-xs" variant="default" onClick={seleccionarTodas}>Todas</Button>
                                <Button size="compact-xs" variant="default" disabled={!seleccionadasIds.length} onClick={limpiarSeleccion}>Ninguna</Button>
                            </Group>
                        </Group>

                        {facturasPendientes.some(puedeRetenerFactura) && (
                            <Box mb={8} p="xs" style={{ background: '#f8f5ff', border: '1px solid #d0bfff', borderRadius: 8 }}>
                                <Switch
                                    size="sm"
                                    color="grape"
                                    fw={700}
                                    checked={todasElegiblesConRet}
                                    onChange={(e) => alternarRetencionGlobal(e.currentTarget.checked)}
                                    label="¿El cliente hizo retención de IVA (75%) sobre estas facturas?"
                                    description="Al activarlo descuenta el 75% del IVA en las facturas con IVA elegibles (puedes ajustar factura por factura abajo)."
                                />
                            </Box>
                        )}

                        {!facturasPendientes.length ? (
                            <Alert color="gray" variant="light">Este cliente no tiene facturas pendientes por cobrar.</Alert>
                        ) : (
                            <ScrollArea.Autosize mah="32dvh" type="auto" offsetScrollbars>
                                {telefono ? (
                                    <Stack gap={6}>
                                        {facturasPendientes.map((f) => {
                                            const marcada = seleccionadasIds.includes(f.id);
                                            const ordenIdx = seleccionadasIds.indexOf(f.id);
                                            const elegibleRet = puedeRetenerFactura(f);
                                            const retOn = elegibleRet && Boolean(retencionesMap[f.id]);
                                            const retUsd = retOn ? r2(Math.min(Number(f.retEsperada), Number(f.saldo))) : 0;
                                            const neto = r2(Math.max(0, Number(f.saldo) - retUsd));
                                            const p = simulacion.porIdPlan.get(f.id);
                                            return (
                                                <Paper key={f.id} withBorder p="xs" radius="sm" bg={marcada ? '#f0f7ff' : '#fff'}>
                                                    <Group justify="space-between" wrap="nowrap" gap={8} align="flex-start">
                                                        <Checkbox
                                                            checked={marcada}
                                                            onChange={() => alternarFactura(f.id)}
                                                            label={
                                                                <Box>
                                                                    <Group gap={5} wrap="wrap">
                                                                        {marcada && <Badge size="xs" color="navy" variant="filled">#{ordenIdx + 1}</Badge>}
                                                                        <Text fz={13} fw={800}>{f.documento}</Text>
                                                                        {f.vencida && <Badge size="xs" color="red" variant="light">Vencida</Badge>}
                                                                    </Group>
                                                                    <Text fz={11} c="dimmed">Vence {fmtFecha(f.vence)} · Saldo {dolares(f.saldo)}</Text>
                                                                </Box>
                                                            }
                                                        />
                                                        <Box ta="right">
                                                            <Text fz={13} fw={800} c="navy.9">{dolares(neto)}</Text>
                                                            {retOn && <Text fz={10.5} c="grape.8">Ret −{dolares(retUsd)}</Text>}
                                                        </Box>
                                                    </Group>
                                                    {marcada && (
                                                        <Group justify="space-between" mt={6} gap={6} wrap="wrap">
                                                            {elegibleRet ? (
                                                                <Switch
                                                                    size="xs"
                                                                    color="grape"
                                                                    checked={retOn}
                                                                    onChange={(e) => setRetencionesMap((m) => ({ ...m, [f.id]: e.currentTarget.checked }))}
                                                                    label={`Ret. 75% (${dolares(f.retEsperada)})`}
                                                                />
                                                            ) : <Box />}
                                                            {p && <BadgeEstadoPlan p={p} />}
                                                        </Group>
                                                    )}
                                                </Paper>
                                            );
                                        })}
                                    </Stack>
                                ) : (
                                    <Table striped highlightOnHover withTableBorder fz="xs" verticalSpacing={5} horizontalSpacing={6}>
                                        <Table.Thead bg="#f1f5f9">
                                            <Table.Tr>
                                                <Table.Th w={34} ta="center" />
                                                <Table.Th>Factura / Vencimiento</Table.Th>
                                                <Table.Th ta="right" w={92}>Saldo</Table.Th>
                                                <Table.Th w={135}>Retención IVA</Table.Th>
                                                <Table.Th ta="right" w={96}>A cobrar</Table.Th>
                                                {simulacion.estadoMonto === 'FALTA' && modoFaltante === 'DESCUENTO' && modoDescuento === 'MANUAL' && (
                                                    <Table.Th ta="right" w={105}>Descuento $</Table.Th>
                                                )}
                                                <Table.Th>Cómo queda</Table.Th>
                                                <Table.Th w={54} ta="center">Orden</Table.Th>
                                            </Table.Tr>
                                        </Table.Thead>
                                        <Table.Tbody>
                                            {facturasPendientes.map((f) => {
                                                const marcada = seleccionadasIds.includes(f.id);
                                                const ordenIdx = seleccionadasIds.indexOf(f.id);
                                                const elegibleRet = puedeRetenerFactura(f);
                                                const retOn = elegibleRet && Boolean(retencionesMap[f.id]);
                                                const retUsd = retOn ? r2(Math.min(Number(f.retEsperada), Number(f.saldo))) : 0;
                                                const neto = r2(Math.max(0, Number(f.saldo) - retUsd));
                                                const p = simulacion.porIdPlan.get(f.id);
                                                return (
                                                    <Table.Tr key={f.id} bg={marcada ? '#eff6ff' : undefined}>
                                                        <Table.Td ta="center">
                                                            <Checkbox checked={marcada} onChange={() => alternarFactura(f.id)} aria-label={`Seleccionar ${f.documento}`} />
                                                        </Table.Td>
                                                        <Table.Td>
                                                            <Group gap={6} wrap="nowrap">
                                                                {marcada && <Badge size="xs" color="navy" variant="filled">#{ordenIdx + 1}</Badge>}
                                                                <Text fz={12.5} fw={800}>{f.documento}</Text>
                                                                {f.vencida && <Badge size="xs" color="red" variant="light">Vencida</Badge>}
                                                            </Group>
                                                            <Text fz={11} c="dimmed">Emisión {fmtFecha(f.emision)} · Vence {fmtFecha(f.vence)}</Text>
                                                        </Table.Td>
                                                        <Table.Td ta="right" style={{ fontVariantNumeric: 'tabular-nums' }}>
                                                            <Text fz={12.5} fw={700}>{dolares(f.saldo)}</Text>
                                                        </Table.Td>
                                                        <Table.Td>
                                                            {elegibleRet ? (
                                                                <Checkbox
                                                                    size="xs"
                                                                    color="grape"
                                                                    checked={retOn}
                                                                    onChange={(e) => setRetencionesMap((m) => ({ ...m, [f.id]: e.currentTarget.checked }))}
                                                                    label={<Text fz={11.5} c={retOn ? 'grape.8' : 'dimmed'} fw={retOn ? 700 : 400}>−{dolares(f.retEsperada)}</Text>}
                                                                />
                                                            ) : f.retEstado ? (
                                                                <Badge size="xs" variant="light" color="grape">Ya declarada</Badge>
                                                            ) : (
                                                                <Text fz={11} c="dimmed">No aplica</Text>
                                                            )}
                                                        </Table.Td>
                                                        <Table.Td ta="right" style={{ fontVariantNumeric: 'tabular-nums' }}>
                                                            <Text fz={12.5} fw={800} c="navy.9">{dolares(neto)}</Text>
                                                        </Table.Td>
                                                        {simulacion.estadoMonto === 'FALTA' && modoFaltante === 'DESCUENTO' && modoDescuento === 'MANUAL' && (
                                                            <Table.Td ta="right">
                                                                {marcada ? (
                                                                    <NumberInput
                                                                        size="xs"
                                                                        min={0}
                                                                        max={neto}
                                                                        decimalScale={2}
                                                                        hideControls
                                                                        value={descuentosManuales[f.id] ?? 0}
                                                                        onChange={(v) => setDescuentosManuales((m) => ({ ...m, [f.id]: Number(v || 0) }))}
                                                                        styles={{ input: { textAlign: 'right', paddingInline: 6 } }}
                                                                    />
                                                                ) : <Text fz={11} c="dimmed">—</Text>}
                                                            </Table.Td>
                                                        )}
                                                        <Table.Td>
                                                            {marcada && p ? <BadgeEstadoPlan p={p} /> : <Text fz={11} c="dimmed">—</Text>}
                                                        </Table.Td>
                                                        <Table.Td ta="center">
                                                            {marcada && seleccionadasIds.length > 1 && (
                                                                <Group gap={2} justify="center" wrap="nowrap">
                                                                    <ActionIcon size="xs" variant="subtle" color="gray" disabled={ordenIdx === 0} onClick={() => moverFactura(f.id, -1)} aria-label="Subir prioridad">
                                                                        <IconArrowUp size={12} />
                                                                    </ActionIcon>
                                                                    <ActionIcon size="xs" variant="subtle" color="gray" disabled={ordenIdx === seleccionadasIds.length - 1} onClick={() => moverFactura(f.id, 1)} aria-label="Bajar prioridad">
                                                                        <IconArrowDown size={12} />
                                                                    </ActionIcon>
                                                                </Group>
                                                            )}
                                                        </Table.Td>
                                                    </Table.Tr>
                                                );
                                            })}
                                        </Table.Tbody>
                                    </Table>
                                )}
                            </ScrollArea.Autosize>
                        )}
                    </Paper>

                    {/* PASO 3: Comparación del monto de transferencia vs facturas seleccionadas */}
                    {seleccionadasIds.length > 0 && (
                        <Paper withBorder p="sm" radius="md" bg="#f8fafc">
                            <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="xs">
                                <Box>
                                    <Text fz={10.5} fw={700} tt="uppercase" c="#5c6675">Transferencia</Text>
                                    <Text fz={15} fw={900} c="navy.9" style={{ fontVariantNumeric: 'tabular-nums' }}>{dolares(montoTransferenciaUsd)}</Text>
                                </Box>
                                <Box>
                                    <Text fz={10.5} fw={700} tt="uppercase" c="#5c6675">Retención IVA</Text>
                                    <Text fz={15} fw={800} c="grape.8" style={{ fontVariantNumeric: 'tabular-nums' }}>{dolares(simulacion.totalRetencionUsd)}</Text>
                                </Box>
                                <Box>
                                    <Text fz={10.5} fw={700} tt="uppercase" c="#5c6675">Total facturas (neto)</Text>
                                    <Text fz={15} fw={900} c="navy.9" style={{ fontVariantNumeric: 'tabular-nums' }}>{dolares(simulacion.totalNetoUsd)}</Text>
                                </Box>
                                <Box>
                                    <Text fz={10.5} fw={700} tt="uppercase" c="#5c6675">Diferencia</Text>
                                    <Text
                                        fz={15}
                                        fw={900}
                                        c={simulacion.estadoMonto === 'EXACTO' ? 'teal.8' : simulacion.estadoMonto === 'FALTA' ? 'orange.9' : 'red.8'}
                                        style={{ fontVariantNumeric: 'tabular-nums' }}
                                    >
                                        {simulacion.estadoMonto === 'EXACTO'
                                            ? 'Exacto ($0.00)'
                                            : simulacion.estadoMonto === 'FALTA'
                                                ? `Faltan ${dolares(simulacion.faltanteUsd)}`
                                                : simulacion.estadoMonto === 'EXCEDE'
                                                    ? `Sobran ${dolares(simulacion.sobranteUsd)}`
                                                    : '—'}
                                    </Text>
                                </Box>
                            </SimpleGrid>

                            {simulacion.estadoMonto === 'EXACTO' && (
                                <Alert color="teal" variant="light" mt="xs" p="xs" icon={<IconCheck size={16} />}>
                                    El monto de la transferencia cubre exactamente las <b>{simulacion.items.length}</b> factura(s) seleccionada(s). Todas quedarán saldadas ($0.00).
                                </Alert>
                            )}

                            {simulacion.estadoMonto === 'EXCEDE' && (
                                <Alert color="red" variant="light" mt="xs" p="xs" icon={<IconAlertTriangle size={16} />}>
                                    El monto de la transferencia ({dolares(montoTransferenciaUsd)}) supera en <b>{dolares(simulacion.sobranteUsd)}</b> el total de las facturas seleccionadas ({dolares(simulacion.totalNetoUsd)}). Selecciona otra factura o revisa el monto / retención.
                                </Alert>
                            )}

                            {simulacion.estadoMonto === 'FALTA' && (
                                <Stack gap="xs" mt="xs">
                                    <Alert color="orange" variant="light" p="xs" icon={<IconAlertTriangle size={18} />}>
                                        <Text size="sm" fw={700}>
                                            El monto de la transferencia ({dolares(montoTransferenciaUsd)}) no cubre todas las facturas seleccionadas ({dolares(simulacion.totalNetoUsd)}). Faltan {dolares(simulacion.faltanteUsd)}.
                                        </Text>
                                        <Text size="xs" mt={2}>Elige cómo quieres aplicar esta transferencia:</Text>
                                    </Alert>

                                    <Radio.Group value={modoFaltante} onChange={setModoFaltante}>
                                        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                                            <Paper
                                                withBorder
                                                p="xs"
                                                radius="md"
                                                bg={modoFaltante === 'PARCIAL' ? '#eff6ff' : 'white'}
                                                style={{ cursor: 'pointer', borderColor: modoFaltante === 'PARCIAL' ? '#1971c2' : '#d5dbe5' }}
                                                onClick={() => setModoFaltante('PARCIAL')}
                                            >
                                                <Radio
                                                    value="PARCIAL"
                                                    fw={700}
                                                    label="1. Abono parcial a la última factura"
                                                    description="Registra pagadas las primeras facturas en orden y deja el restante de la transferencia como abono parcial en la última factura alcanzada."
                                                />
                                            </Paper>
                                            <Paper
                                                withBorder
                                                p="xs"
                                                radius="md"
                                                bg={modoFaltante === 'DESCUENTO' ? '#f3f0ff' : 'white'}
                                                style={{ cursor: 'pointer', borderColor: modoFaltante === 'DESCUENTO' ? '#7048e8' : '#d5dbe5' }}
                                                onClick={() => setModoFaltante('DESCUENTO')}
                                            >
                                                <Radio
                                                    value="DESCUENTO"
                                                    color="violet"
                                                    fw={700}
                                                    label={`2. Registrar descuento de ${dolares(simulacion.faltanteUsd)} y saldar todas`}
                                                    description="Aplica un descuento administrativo en CxC sobre las facturas restantes para quedar a mano y dejarlas todas pagadas ($0.00)."
                                                />
                                            </Paper>
                                        </SimpleGrid>
                                    </Radio.Group>

                                    {modoFaltante === 'PARCIAL' && simulacion.sinCobertura.length > 0 && (
                                        <Alert color="yellow" variant="light" p="xs" icon={<IconInfoCircle size={16} />}>
                                            Con {dolares(montoTransferenciaUsd)} no alcanza para llegar a {simulacion.sinCobertura.map((x) => x.documento).join(', ')}. Esas facturas quedarán sin cambios (no se les aplicará pago ni retención).
                                        </Alert>
                                    )}

                                    {modoFaltante === 'DESCUENTO' && (
                                        <Paper withBorder p="xs" radius="md" bg="white" style={{ borderColor: '#d0bfff' }}>
                                            <Stack gap="xs">
                                                <Group justify="space-between" wrap="wrap" gap="xs">
                                                    <Group gap={6}>
                                                        <IconDiscount size={16} color="#6741d9" />
                                                        <Text size="xs" fw={800} c="violet.9">¿Cómo repartir el descuento de {dolares(simulacion.faltanteUsd)}?</Text>
                                                    </Group>
                                                    <SegmentedControl
                                                        size="xs"
                                                        color="violet"
                                                        value={modoDescuento}
                                                        onChange={cambiarModoDescuento}
                                                        data={[
                                                            { value: 'ULTIMAS', label: 'Facturas restantes' },
                                                            { value: 'PROPORCIONAL', label: 'Proporcional' },
                                                            { value: 'MANUAL', label: 'Manual' },
                                                        ]}
                                                    />
                                                </Group>
                                                <TextInput
                                                    size="xs"
                                                    label="Motivo del descuento"
                                                    value={motivoDescuento}
                                                    onChange={(e) => setMotivoDescuento(e.currentTarget.value)}
                                                    maxLength={200}
                                                />
                                                {simulacion.errorManual && (
                                                    <Alert color="red" variant="light" p="xs">{simulacion.errorManual}</Alert>
                                                )}
                                                <Text fz={11.5} c="#5c6675">
                                                    <b>Comisiones de vendedores:</b> este descuento ({dolares(simulacion.faltanteUsd)}) es administrativo en CxC (no entra a caja ni toca SENIAT) y <b>no genera comisión</b>; el vendedor comisionará únicamente sobre los <b>{dolares(montoTransferenciaUsd)}</b> realmente cobrados en dinero.
                                                </Text>
                                            </Stack>
                                        </Paper>
                                    )}
                                </Stack>
                            )}
                        </Paper>
                    )}

                    <Divider />
                    <Group justify="space-between" wrap="wrap" gap="xs">
                        <Text fz={12} c="#5c6675">
                            {cuentaDestinoId
                                ? `Destino: ${cuentasDestino.find((c) => String(c.id) === String(cuentaDestinoId))?.nombre || ''}`
                                : 'Selecciona la cuenta destino y al menos una factura'}
                        </Text>
                        <Group gap="xs">
                            <Button variant="default" size="sm" onClick={() => onCerrar(false)}>Cancelar</Button>
                            <Button
                                size="sm"
                                color={simulacion.estadoMonto === 'FALTA' && modoFaltante === 'DESCUENTO' ? 'violet' : 'teal'}
                                loading={guardar.isPending}
                                disabled={!puedeGuardar}
                                onClick={() => guardar.mutate()}
                            >
                                {simulacion.estadoMonto === 'FALTA' && modoFaltante === 'DESCUENTO'
                                    ? `Registrar pago + descuento (${dolares(montoTransferenciaUsd)})`
                                    : `Registrar abono (${dolares(montoTransferenciaUsd)})`}
                            </Button>
                        </Group>
                    </Group>
                </Stack>
            </Dialogo>

            <CuentasDestinoModal
                abierto={cuentasModalAbierto}
                onCerrar={() => setCuentasModalAbierto(false)}
                onCreada={(cta) => seleccionarCuentaDestino(String(cta.id))}
            />
        </>
    );
}

function BadgeEstadoPlan({ p }) {
    if (p.estado === 'SALDADA') {
        return <Badge size="xs" variant="light" color="teal">Saldada · {dolares(p.pagoUsd)}</Badge>;
    }
    if (p.estado === 'PARCIAL') {
        return <Badge size="xs" variant="light" color="orange">Parcial {dolares(p.pagoUsd)} · debe {dolares(p.saldoFinalUsd)}</Badge>;
    }
    if (p.estado === 'CON_DESCUENTO') {
        return <Badge size="xs" variant="light" color="violet">Saldada ({dolares(p.pagoUsd)} + {dolares(p.descuentoUsd)} desc.)</Badge>;
    }
    if (p.estado === 'SIN_COBERTURA') {
        return <Badge size="xs" variant="light" color="gray">Sin cobertura ($0.00)</Badge>;
    }
    return <Badge size="xs" variant="light" color="gray">Pendiente</Badge>;
}
