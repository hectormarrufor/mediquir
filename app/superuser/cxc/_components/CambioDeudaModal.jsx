'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { ActionIcon, Alert, Box, Button, Group, NumberInput, Switch, SegmentedControl, Select, SimpleGrid, Stack, Text, TextInput, Tooltip, UnstyledButton } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { IconBuildingBank, IconInfoCircle, IconPlus } from '@tabler/icons-react';
import { fechaCaracas } from '@/app/constants/hora';
import { useTasaBcvPorFecha } from '@/hooks/useTasaBcv';
import DiferencialCambiarioModal from '../../ventas/_components/DiferencialCambiarioModal';
import { Dialogo } from './Piezas';
import { bolivares, dolares, fmtFecha, r2 } from './utilidades';
import OfertaReciboAbono from './OfertaReciboAbono';
import CuentasDestinoModal, { metodoSugeridoPorCuenta, useCuentasDestino } from './CuentasDestinoModal';
import classes from './cxc.module.css';

const METODOS_ABONO = ['Zelle', 'Efectivo ($)', 'Transferencia', 'Pago Móvil', 'Efectivo (Bs)', 'Retención IVA', 'Nota de crédito', 'Descuento', 'Otro'];

// Todo cambio de la deuda de una cuenta queda REGISTRADO como un abono (el cliente pagó) o un ajuste (la deuda sube): con fecha, método y referencia.
//   cuenta: fila del libro · nuevoSaldo: si la persona escribió un saldo nuevo en la celda, aquí se calcula la diferencia
//   tipoInicial: 'ABONO' | 'AJUSTE' (desde el menú «Ajustar la deuda») · onCerrar(guardado)
export default function CambioDeudaModal({ cuenta, nuevoSaldo = null, tipoInicial = 'ABONO', onCerrar }) {
    const queryClient = useQueryClient();
    const { data: dataCuentas } = useCuentasDestino();
    const cuentasDestino = useMemo(() => dataCuentas?.cuentas || [], [dataCuentas]);
    const diferencia = nuevoSaldo === null || nuevoSaldo === undefined ? null : Math.round((cuenta.saldo - Number(nuevoSaldo)) * 100) / 100;
    const [tipo, setTipo] = useState(tipoInicial);
    const [monedaMonto, setMonedaMonto] = useState('USD');
    const [monto, setMonto] = useState('');
    const [tasaManual, setTasaManual] = useState('');
    const [aTasaFactura, setATasaFactura] = useState(false);
    const [fecha, setFecha] = useState(fechaCaracas());
    const [cuentaDestinoId, setCuentaDestinoId] = useState(null);
    const [metodo, setMetodo] = useState('Zelle');
    const [referencia, setReferencia] = useState('');
    const [notas, setNotas] = useState('');
    const [retuvo, setRetuvo] = useState(false);   // el cliente retuvo el 75 % del IVA de esta factura
    const [cierra, setCierra] = useState(false);   // el cliente dice que con este pago cierra la factura
    const [diferencialPendiente, setDiferencialPendiente] = useState(false);
    const [oferta, setOferta] = useState(null);    // abono recién asentado: se ofrece imprimir su recibo antes de cerrar
    const [pasoDiferencial, setPasoDiferencial] = useState(null); // { ventaId, documento } tras guardar si quedó pendiente de diferencial
    const [abrirNd, setAbrirNd] = useState(false);
    const [cuentasModalAbierto, setCuentasModalAbierto] = useState(false);

    const esAjuste = tipo === 'AJUSTE';
    const esNoDinero = esAjuste || /retenci|nota de cr|descuento/i.test(metodo);
    const tasaFactura = Number(cuenta?.tasaVenta || cuenta?.tasa) || 0;
    const { tasa: tasaDeFecha, fechaTasa, cargando: cargandoTasaFecha, esFechaPasada } = useTasaBcvPorFecha(fecha, {
        enabled: Boolean(cuenta) && !cuenta?.manual && !esAjuste,
    });

    useEffect(() => {
        if (!cuenta) return;
        setFecha(fechaCaracas()); setReferencia(''); setNotas(''); setRetuvo(false); setCierra(false); setDiferencialPendiente(false); setPasoDiferencial(null); setAbrirNd(false);
        setMonedaMonto('USD'); setCuentaDestinoId(null); setATasaFactura(false); setTasaManual(tasaDeFecha > 0 ? tasaDeFecha : '');
        if (diferencia !== null) { setTipo(diferencia >= 0 ? 'ABONO' : 'AJUSTE'); setMonto(Math.abs(diferencia)); setMetodo(diferencia >= 0 ? 'Zelle' : 'Ajuste de saldo'); }
        else { setTipo(tipoInicial); setMonto(''); setMetodo(tipoInicial === 'AJUSTE' ? 'Ajuste de saldo' : 'Zelle'); }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [cuenta?.id, nuevoSaldo, tipoInicial]);

    useEffect(() => {
        if (aTasaFactura && tasaFactura > 0) {
            setTasaManual(tasaFactura);
        } else if (tasaDeFecha > 0) {
            setTasaManual(tasaDeFecha);
        } else if (!cargandoTasaFecha && esFechaPasada) {
            setTasaManual('');
        }
    }, [fecha, tasaDeFecha, cargandoTasaFecha, esFechaPasada, aTasaFactura, tasaFactura]);

    const puedeRetener = !esAjuste && !cuenta?.manual && cuenta?.tipoDoc === 'FACTURA' && Number(cuenta?.retEsperada) > 0 && !cuenta?.retEstado;
    const retencionUsd = retuvo && puedeRetener ? Math.min(Number(cuenta.retEsperada), Number(cuenta.saldo)) : 0;
    const saldoSinRet = Number(cuenta?.saldo || 0) - retencionUsd;
    const retBsDescontar = retuvo && puedeRetener ? (Number(cuenta?.retBs) > 0 ? Number(cuenta.retBs) : r2(retencionUsd * tasaFactura)) : 0;
    const saldoBsFacturaNeto = Number(cuenta?.saldoBsFactura) > 0
        ? r2(Math.max(0, Number(cuenta.saldoBsFactura) - retBsDescontar))
        : (tasaFactura > 0 ? r2(Math.max(0, saldoSinRet) * tasaFactura) : 0);

    const tasaUsada = aTasaFactura && tasaFactura > 0
        ? tasaFactura
        : (Number(tasaManual) > 0 ? Number(tasaManual) : (Number(tasaDeFecha) > 0 ? Number(tasaDeFecha) : 0));
    const tasaRefDif = (tasaDeFecha > 0 ? tasaDeFecha : tasaUsada) || 0;

    const importeUsdCalculado = monedaMonto === 'BS'
        ? (aTasaFactura && saldoBsFacturaNeto > 0 && Number(monto) > 0 && Math.abs(Number(monto) - saldoBsFacturaNeto) <= 0.05
            ? r2(saldoSinRet)
            : (tasaUsada > 0 ? r2(Number(monto || 0) / tasaUsada) : 0))
        : r2(Number(monto || 0));
    const montoBsPreview = monedaMonto === 'BS'
        ? r2(Number(monto || 0))
        : (aTasaFactura && saldoBsFacturaNeto > 0 && Math.abs(importeUsdCalculado - saldoSinRet) <= 0.01
            ? saldoBsFacturaNeto
            : (tasaUsada > 0 ? r2(importeUsdCalculado * tasaUsada) : 0));

    const seleccionarCuenta = (val) => {
        setCuentaDestinoId(val);
        const cta = cuentasDestino.find((c) => String(c.id) === String(val));
        if (!cta) return;
        const sug = metodoSugeridoPorCuenta(cta);
        if (sug) setMetodo(sug);
    };

    const guardar = useMutation({
        mutationFn: async () => {
            const importe = importeUsdCalculado;
            if (!(importe > 0)) throw new Error('Escribe el monto');
            const montoBsExacto = (!esAjuste && !esNoDinero && monedaMonto === 'BS' && Number(monto) > 0)
                ? r2(monto)
                : ((!esAjuste && !esNoDinero && aTasaFactura && saldoBsFacturaNeto > 0 && Math.abs(importe - saldoSinRet) <= 0.01)
                    ? saldoBsFacturaNeto
                    : null);
            const res = await fetch(cuenta.manual ? `/api/finanzas/cxc/manual/${cuenta.idReal}/abonos` : `/api/finanzas/cxc/${cuenta.id}/abonos`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    tipo, monto: tipo === 'AJUSTE' ? -importe : importe, fecha, metodo, referencia, notas,
                    cuentaDestinoId: cuentaDestinoId ? Number(cuentaDestinoId) : null,
                    tasaCambio: tasaUsada || null,
                    montoBsExacto,
                    retencion: retuvo && puedeRetener, cierraFactura: cierra && !esAjuste,
                    diferencialPendiente: diferencialPendiente && !esAjuste && cuenta.tipoDoc === 'FACTURA',
                    tasaDiferencial: tasaRefDif || null,
                }),
            });
            const cuerpo = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(cuerpo.error || 'No se pudo registrar');
            return cuerpo;
        },
        onSuccess: (r) => {
            const saldo = Number(r.saldo);
            if (r.quedaDebiendo) notifications.show({ color: 'orange', autoClose: 9000, title: 'Ojo: dice que pagó completo y aún debe', message: `${cuenta.documento} queda debiendo ${dolares(saldo)}. Pasó a la lista «Dicen que pagaron completo».` });
            else notifications.show({ color: 'teal', title: tipo === 'AJUSTE' ? 'Ajuste registrado' : 'Abono registrado', message: saldo <= 0.005 ? `${cuenta.documento} quedó cobrada por completo` : `${cuenta.documento}: ahora debe ${dolares(saldo)}` });
            queryClient.invalidateQueries({ queryKey: ['cxc-libro'] }); queryClient.invalidateQueries({ queryKey: ['cuentas'] }); queryClient.invalidateQueries({ queryKey: ['cxc-diferenciales'] });
            queryClient.invalidateQueries({ queryKey: ['cxc-transferencias'] }); queryClient.invalidateQueries({ queryKey: ['comisiones'] });
            const infoDif = r.diferencialPendiente && (r.ventaId || cuenta.ventaId) ? { ventaId: r.ventaId || cuenta.ventaId, documento: cuenta.documento } : null;
            if (infoDif) setPasoDiferencial(infoDif);
            // Un abono de verdad (no un ajuste, ni retención, nota de crédito o descuento, que no son dinero recibido) ofrece su recibo
            if (tipo === 'ABONO' && r.abono?.id && importeUsdCalculado > 0 && !/retenci|nota de cr|descuento/i.test(metodo)) {
                setOferta({
                    abonoId: r.abono.id,
                    manualCuentaId: cuenta.manual ? cuenta.idReal : null,
                    resumen: `Abono de ${dolares(importeUsdCalculado)} a ${cuenta.documento}. ${saldo <= 0.005 ? 'La cuenta quedó cobrada por completo.' : `Queda debiendo ${dolares(saldo)}.`}`,
                });
                return;
            }
            if (infoDif) return;
            onCerrar(true);
        },
        onError: (e) => notifications.show({ color: 'red', title: 'No se guardó', message: e.message }),
    });

    if (!cuenta) return null;
    if (abrirNd && pasoDiferencial) {
        return (
            <DiferencialCambiarioModal
                opened
                factura={{ id: pasoDiferencial.ventaId, numeroDocumento: pasoDiferencial.documento }}
                onEmitida={() => {
                    queryClient.invalidateQueries({ queryKey: ['cxc-diferenciales'] });
                    queryClient.invalidateQueries({ queryKey: ['cxc-libro'] });
                }}
                onClose={() => onCerrar(true)}
            />
        );
    }
    if (oferta) return <OfertaReciboAbono abonoId={oferta.abonoId} manualCuentaId={oferta.manualCuentaId} documento={cuenta.documento} resumen={oferta.resumen} onCerrar={() => { if (pasoDiferencial) setOferta(null); else onCerrar(true); }} />;
    if (pasoDiferencial) {
        return (
            <Dialogo abierto onCerrar={() => onCerrar(true)} titulo={`Diferencial cambiario · ${pasoDiferencial.documento}`}>
                <Stack gap="sm">
                    <Text size="sm">
                        La factura <b>{pasoDiferencial.documento}</b> quedó marcada como <b>pendiente de pago de diferencial cambiario</b> (puedes consultarla en la pestaña «Diferencial cambiario»).
                    </Text>
                    <Text size="sm" c="dimmed">¿Deseas emitir ahora la Nota de Débito por diferencial cambiario?</Text>
                    <Group justify="flex-end" gap="xs" mt="xs">
                        <Button variant="default" size="sm" onClick={() => onCerrar(true)}>Dejar pendiente sin emitir N/D</Button>
                        <Button size="sm" color="indigo" onClick={() => setAbrirNd(true)}>Generar Nota de Débito</Button>
                    </Group>
                </Stack>
            </Dialogo>
        );
    }
    const importe = importeUsdCalculado;
    const puedeUsarTasaFactura = !esAjuste && !esNoDinero && !cuenta.manual && tasaFactura > 0;
    // «Parece que retuvo»: lo que paga + la retención cubre justo lo que debe
    const parecioRetener = puedeRetener && importe > 0 && Math.abs(importe + cuenta.retEsperada - cuenta.saldo) <= 1;
    const saldoResultante = Math.round((saldoSinRet - (esAjuste ? -importe : importe)) * 100) / 100;
    const pasaDelSaldo = !esAjuste && importe - saldoSinRet > 0.005;
    const hayDifTasa = tasaRefDif > 0 && tasaFactura > 0 && tasaRefDif > tasaFactura + 0.01;
    const difBsEst = hayDifTasa && importe > 0 ? Math.round(importe * (tasaRefDif - tasaFactura) * 100) / 100 : 0;
    const difUsdEst = hayDifTasa && difBsEst > 0 ? Math.round((difBsEst / tasaRefDif) * 100) / 100 : 0;
    const resaltarDif = hayDifTasa && (saldoResultante <= 0.005 || /transferencia|pago m/i.test(metodo));
    const cuentasOpciones = cuentasDestino.map((c) => ({ value: String(c.id), label: `${c.nombre} (${c.moneda})` }));
    const descTasa = aTasaFactura
        ? `Tasa factura${cuenta.emision ? ` (${fmtFecha(cuenta.emision)})` : ''}`
        : cargandoTasaFecha
            ? 'Consultando tasa BCV…'
            : tasaDeFecha > 0
                ? (esFechaPasada && fechaTasa ? `BCV al ${fmtFecha(fechaTasa)}` : 'BCV vigente hoy')
                : (esFechaPasada ? 'Sin tasa para esa fecha' : 'Sin tasa BCV');

    return (
        <>
        <Dialogo abierto onCerrar={() => onCerrar(false)} titulo={`${esAjuste ? 'Ajustar la deuda' : 'Abonar a esta factura'} · ${cuenta.documento}`}>
            <Stack gap="sm">
                <Group justify="space-between" wrap="nowrap" p="xs" style={{ background: '#f4f7fc', borderRadius: 8, border: '1px solid #d5dbe5' }}>
                    <Box style={{ minWidth: 0 }}>
                        <Text fz={11} c="#5c6675" fw={700} tt="uppercase">Cliente</Text>
                        <Text fw={700} size="sm" truncate="end">{cuenta.cliente}</Text>
                    </Box>
                    <Box ta="right" style={{ flexShrink: 0 }}>
                        <Text fz={11} c="#5c6675" fw={700} tt="uppercase">Debe hoy</Text>
                        <Text fw={800} fz={18} c="navy.9">{dolares(cuenta.saldo)}</Text>
                    </Box>
                </Group>
                {diferencia !== null && (
                    <Alert color={diferencia >= 0 ? 'teal' : 'orange'} variant="light" p="xs" icon={<IconInfoCircle size={18} />}>
                        {diferencia >= 0
                            ? `Para dejar la deuda en ${dolares(nuevoSaldo)} se registra un abono de ${dolares(diferencia)}. Confirma la fecha y cómo pagó.`
                            : `Para dejar la deuda en ${dolares(nuevoSaldo)} se registra un ajuste (cargo) de ${dolares(-diferencia)}. Queda en el historial de la cuenta.`}
                    </Alert>
                )}
                <SegmentedControl
                    fullWidth color="navy.9" classNames={{ root: classes.segRaiz, label: classes.segEtiqueta }} value={tipo}
                    onChange={(v) => { setTipo(v); setMetodo(v === 'AJUSTE' ? 'Ajuste de saldo' : 'Zelle'); }}
                    data={[{ value: 'ABONO', label: 'Abono: el cliente pagó' }, { value: 'AJUSTE', label: 'Ajuste: la deuda sube' }]}
                />
                {!esAjuste && !cuenta.manual && (
                    <Stack gap={6}>
                        <Group gap="xs" align="flex-end" wrap="wrap">
                            <SegmentedControl
                                size="xs"
                                color="navy.9"
                                value={monedaMonto}
                                onChange={(v) => { setMonedaMonto(v); setMonto(''); }}
                                data={[{ value: 'USD', label: 'En USD ($)' }, { value: 'BS', label: 'En Bs' }]}
                            />
                            <NumberInput
                                size="xs"
                                label="Tasa BCV"
                                description={descTasa}
                                min={0}
                                decimalScale={4}
                                value={tasaManual}
                                onChange={setTasaManual}
                                disabled={aTasaFactura && tasaFactura > 0}
                                placeholder={cargandoTasaFecha ? 'Consultando…' : 'Tasa BCV'}
                                w={155}
                            />
                            {Number(monto) > 0 && tasaUsada > 0 && (
                                <Text size="xs" fw={700} c="navy.9" pb={4}>
                                    {monedaMonto === 'BS' ? `= ${dolares(importeUsdCalculado)}` : `= ${bolivares(montoBsPreview)}`}
                                </Text>
                            )}
                        </Group>
                        {puedeUsarTasaFactura && (
                            <Box
                                p="xs"
                                style={{
                                    border: `1px solid ${aTasaFactura ? '#1971c2' : '#d5dbe5'}`,
                                    borderRadius: 8,
                                    background: aTasaFactura ? '#e7f5ff' : '#f8f9fa',
                                }}
                            >
                                <Switch
                                    checked={aTasaFactura}
                                    onChange={(e) => setATasaFactura(e.currentTarget.checked)}
                                    color="blue"
                                    size="sm"
                                    fw={700}
                                    label={`¿Este abono es a la tasa de la factura? (Bs ${tasaFactura.toFixed(2)})`}
                                    description={aTasaFactura
                                        ? `Se aplicará la tasa de emisión${cuenta.emision ? ` (${fmtFecha(cuenta.emision)})` : ''}. Al pagar ${bolivares(saldoBsFacturaNeto)} la factura queda en $0.00.`
                                        : (cargandoTasaFecha
                                            ? `Consultando tasa BCV para el ${fmtFecha(fecha)}…`
                                            : tasaDeFecha > 0
                                                ? `Se usará la tasa BCV del ${fmtFecha(fechaTasa || fecha)} (Bs ${tasaDeFecha.toFixed(2)}). Actívalo si por consideración se le respeta la tasa de la factura.`
                                                : `No se encontró tasa BCV para el ${fmtFecha(fecha)}. Puedes escribirla manualmente o activar la tasa de la factura.`)}
                                />
                            </Box>
                        )}
                    </Stack>
                )}
                <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="sm">
                    <NumberInput
                        label={monedaMonto === 'BS' && !esAjuste ? 'Monto Bs' : 'Monto USD'} min={0} decimalScale={2} value={monto} onChange={setMonto} data-autofocus inputMode="decimal"
                        rightSectionWidth={!esAjuste ? 64 : undefined}
                        rightSection={!esAjuste && cuenta.saldo > 0 ? (
                            <UnstyledButton
                                fz={11} fw={800} c="brand.7" px={6}
                                onClick={() => setMonto(monedaMonto === 'BS'
                                    ? (aTasaFactura && saldoBsFacturaNeto > 0 ? saldoBsFacturaNeto : r2(saldoSinRet * tasaUsada))
                                    : r2(saldoSinRet))}
                                aria-label="Abonar todo el saldo"
                            >
                                TODO
                            </UnstyledButton>
                        ) : null}
                    />
                    <TextInput type="date" label="Fecha" max={fechaCaracas()} value={fecha} onChange={(e) => setFecha(e.currentTarget.value)} />
                    {!esNoDinero && !cuenta.manual && (
                        <Group gap={6} align="flex-end" wrap="nowrap">
                            <Select
                                flex={1}
                                label="Cuenta destino (banco)"
                                placeholder="Ej: Banco de Venezuela, Provincial…"
                                data={cuentasOpciones}
                                value={cuentaDestinoId}
                                onChange={seleccionarCuenta}
                                searchable
                                clearable
                                leftSection={<IconBuildingBank size={14} />}
                                comboboxProps={{ withinPortal: true }}
                            />
                            <Tooltip label="Agregar o gestionar cuentas">
                                <ActionIcon size={36} variant="light" color="indigo" onClick={() => setCuentasModalAbierto(true)} aria-label="Gestionar cuentas destino">
                                    <IconPlus size={16} />
                                </ActionIcon>
                            </Tooltip>
                        </Group>
                    )}
                    {esAjuste
                        ? <TextInput label="Concepto" value={metodo} onChange={(e) => setMetodo(e.currentTarget.value)} />
                        : <Select label="Cómo pagó" data={METODOS_ABONO} value={metodo} onChange={(v) => setMetodo(v || 'Zelle')} allowDeselect={false} searchable comboboxProps={{ withinPortal: true }} />}
                    <TextInput label="Referencia (opcional)" placeholder="Nº de transferencia, de retención…" value={referencia} onChange={(e) => setReferencia(e.currentTarget.value)} maxLength={100} />
                </SimpleGrid>
                {puedeRetener && (
                    <Box p="xs" style={{ border: `1px solid ${parecioRetener ? '#7048e8' : '#d5dbe5'}`, borderRadius: 8, background: parecioRetener ? '#f3f0ff' : '#fff' }}>
                        <Switch checked={retuvo} onChange={(e) => setRetuvo(e.currentTarget.checked)} color="grape" fw={700}
                            label={parecioRetener ? `Parece que el cliente te retuvo el 75 % del IVA (${dolares(cuenta.retEsperada)}). ¿Es así?` : `El cliente retuvo el 75 % del IVA (${dolares(cuenta.retEsperada)})`}
                            description="La retención baja la deuda desde ya; el comprobante se carga después." />
                    </Box>
                )}
                {!esAjuste && !cuenta.manual && (
                    <Switch checked={cierra} onChange={(e) => setCierra(e.currentTarget.checked)} color="teal" fw={700} label="El cliente dice que con este pago cierra la factura" description="Si después de esto todavía queda deuda, pasa a la lista «Dicen que pagaron completo»." />
                )}
                {!esAjuste && !cuenta.manual && cuenta.tipoDoc === 'FACTURA' && (
                    <Box p="xs" style={{ border: `1px solid ${resaltarDif ? '#4c6ef5' : '#d5dbe5'}`, borderRadius: 8, background: resaltarDif ? '#edf2ff' : '#fff' }}>
                        <Switch
                            checked={diferencialPendiente}
                            onChange={(e) => setDiferencialPendiente(e.currentTarget.checked)}
                            color="indigo"
                            fw={700}
                            label={hayDifTasa
                                ? `Queda pendiente de pago el diferencial cambiario (tasa ${tasaFactura.toFixed(2)} → ${tasaRefDif.toFixed(2)})`
                                : 'Marcar factura como pendiente de diferencial cambiario'}
                            description={difBsEst > 0
                                ? `Diferencial estimado sobre este abono: ${bolivares(difBsEst)} (${dolares(difUsdEst)}). Al guardar podrás generar o no la Nota de Débito.`
                                : 'Ubica esta factura en la pestaña «Diferencial cambiario» y permite generar su Nota de Débito.'}
                        />
                    </Box>
                )}
                <TextInput label="Notas (opcional)" value={notas} onChange={(e) => setNotas(e.currentTarget.value)} maxLength={250} />
                {pasaDelSaldo && <Alert color="orange" variant="light" p="xs">El abono es mayor que lo que debe ({dolares(cuenta.saldo)}). Revisa el monto.</Alert>}
                <Group justify="space-between" p="xs" style={{ background: saldoResultante <= 0.005 ? '#ebfbee' : '#f8f9fa', borderRadius: 8 }}>
                    <Text size="sm" fw={600}>Después de registrarlo debe</Text>
                    <Text fw={800} fz={16} c={saldoResultante <= 0.005 ? 'teal.8' : 'navy.9'}>{saldoResultante <= 0.005 ? 'Nada: queda cobrada' : dolares(saldoResultante)}</Text>
                </Group>
                <Group justify="flex-end" gap="xs">
                    <Button variant="default" size="sm" onClick={() => onCerrar(false)}>Cancelar</Button>
                    <Button size="sm" color={esAjuste ? 'orange' : 'teal'} loading={guardar.isPending} disabled={!(importe > 0) || pasaDelSaldo || (!esAjuste && !cuenta.manual && !aTasaFactura && cargandoTasaFecha) || (!esAjuste && !esNoDinero && !cuenta.manual && !(tasaUsada > 0))} onClick={() => guardar.mutate()}>{esAjuste ? 'Registrar ajuste' : 'Abonar a esta factura'}</Button>
                </Group>
            </Stack>
        </Dialogo>
        <CuentasDestinoModal abierto={cuentasModalAbierto} onCerrar={() => setCuentasModalAbierto(false)} onCreada={(cta) => seleccionarCuenta(String(cta.id))} />
        </>
    );
}
