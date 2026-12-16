'use client';

// Libro de cobranza en la computadora: una tabla densa como el Excel, con el encabezado y los totales siempre a la vista.
// Cada celda con fondo al pasar el mouse se edita ahí mismo; el saldo y el monto abren su registro (abono/ajuste o corrección con motivo).
import React from 'react';
import { ActionIcon, Badge, Box, Button, Group, Stack, Table, Text, Tooltip } from '@mantine/core';
import { IconArrowsExchange, IconBuildingBank, IconCashBanknote, IconChevronDown, IconChevronRight, IconCoin, IconReceipt, IconTrash } from '@tabler/icons-react';
import CeldaEditable from './CeldaEditable';
import { EstadoDocumento, MenuDocumento } from './PiezasLibro';
import NumeroFactura from './NumeroFactura';
import EstadoCuentaAcciones from '@/app/superuser/clientes/_components/EstadoCuentaAcciones';
import { DESPLAZAMIENTO_CABECERA, fmtFecha, useAnchoGrande, usd } from './utilidades';
import classes from './cxc.module.css';

// Fecha de vencimiento con los días de atraso a la vista
function formatoVence(f) {
    return (v) => (
        <>
            {fmtFecha(v)}
            {f.vencida && <Text span fz={10.5} fw={800} c="red.8" ml={6}>+{-f.dias} d</Text>}
            {!f.pagada && !f.vencida && f.dias !== null && f.dias <= 7 && <Text span fz={10.5} fw={700} c="orange.9" ml={6}>{f.dias === 0 ? 'hoy' : `en ${f.dias} d`}</Text>}
        </>
    );
}

function Abonos({ f, g, acc }) {
    // Notas de débito (y cualquier nota de crédito que no haya quedado como abono): son movimientos del documento igual que un abono.
    // La nota de crédito normal ya aparece en la lista de abonos, así que aquí solo se muestran las que no están ahí.
    const notas = (f.notas || []).filter((n) => n.tipo === 'DEBITO' || !f.abonos.some((a) => String(a.referencia || '').trim() === String(n.numero || '').trim()));
    if (!f.abonos.length && !notas.length) {
        return (
            <Group gap="sm" py={6} pl={4}>
                <Text size="xs" c="#5c6675">Sin abonos registrados.</Text>
                {!f.pagada && <Button size="compact-xs" variant="light" color="teal" leftSection={<IconCoin size={12} />} onClick={() => acc.abonar(f)}>Registrar el primero</Button>}
            </Group>
        );
    }
    return (
        <Stack gap={0}>
            {notas.length > 0 && (
                <Table withRowBorders verticalSpacing={0} horizontalSpacing={6} fz="xs" my={4} style={{ color: '#1a1b1e', background: '#f7fbff' }}>
                    <Table.Thead><Table.Tr>
                        <Table.Th w={110}>Fecha</Table.Th><Table.Th w={110} ta="right">Monto</Table.Th><Table.Th w={210}>Documento</Table.Th><Table.Th>Motivo</Table.Th><Table.Th w={140}>Efecto en la deuda</Table.Th>
                    </Table.Tr></Table.Thead>
                    <Table.Tbody>
                        {notas.map((n) => (
                            <Table.Tr key={n.id}>
                                <Table.Td><Text fz={12}>{fmtFecha(n.fecha)}</Text></Table.Td>
                                <Table.Td ta="right">
                                    <Text fz={12} fw={800} c={n.tipo === 'DEBITO' ? '#c92a2a' : '#2f9e44'} style={{ fontVariantNumeric: 'tabular-nums' }}>
                                        {n.tipo === 'DEBITO' ? `+ ${usd(n.monto)}` : `− ${usd(n.monto)}`}
                                    </Text>
                                </Table.Td>
                                <Table.Td>
                                    <Group gap={6} wrap="nowrap">
                                        <Badge size="xs" variant="light" color={n.diferencial ? 'gray' : n.tipo === 'DEBITO' ? 'blue' : 'grape'}>
                                            {n.diferencial ? 'Diferencial' : n.tipo === 'DEBITO' ? 'N. débito' : 'N. crédito'}
                                        </Badge>
                                        <Text fz={12} fw={700}>{n.numero}</Text>
                                    </Group>
                                </Table.Td>
                                <Table.Td><Text fz={11.5} c="#5c6675" truncate="end" title={n.motivo}>{n.motivo || '—'}</Text></Table.Td>
                                <Table.Td>
                                    <Text fz={11.5} c={n.tipo === 'DEBITO' ? '#c92a2a' : '#2f9e44'}>
                                        {n.tipo === 'DEBITO' ? 'Suma a la deuda' : 'Descuenta la deuda'}
                                    </Text>
                                </Table.Td>
                            </Table.Tr>
                        ))}
                    </Table.Tbody>
                </Table>
            )}
            {f.abonos.length > 0 && (
                <Table withRowBorders verticalSpacing={0} horizontalSpacing={6} fz="xs" my={4} style={{ color: '#1a1b1e', background: '#fff' }}>
                    <Table.Thead><Table.Tr><Table.Th w={100}>Fecha</Table.Th><Table.Th w={100} ta="right">Monto</Table.Th><Table.Th w={150}>Método</Table.Th><Table.Th w={155}>Cuenta destino</Table.Th><Table.Th>Referencia</Table.Th><Table.Th>Notas</Table.Th><Table.Th w={64} /></Table.Tr></Table.Thead>
                    <Table.Tbody>
                        {f.abonos.map((a) => {
                            const esDesc = /descuento/i.test(String(a.metodo || ''));
                            const esNoCash = /retenci|nota de cr|descuento/i.test(String(a.metodo || ''));
                            return (
                                <Table.Tr key={a.id} bg={esDesc ? '#f8f5ff' : undefined}>
                                    <Table.Td><CeldaEditable tipo="fecha" valor={a.fecha} formato={fmtFecha} etiqueta={`Fecha del abono de ${f.documento}`} onGuardar={(v) => acc.guardarAbono(f, a, { fecha: v })} /></Table.Td>
                                    <Table.Td><CeldaEditable tipo="numero" valor={a.monto} align="right" formato={usd} etiqueta={`Monto del abono de ${f.documento}`} onGuardar={(v) => acc.guardarAbono(f, a, { monto: v })} color={a.monto < 0 ? '#d9480f' : esDesc ? '#6741d9' : '#1971c2'} negrita /></Table.Td>
                                    <Table.Td>
                                        {esDesc ? (
                                            <Badge size="xs" variant="light" color="violet">{a.metodo}</Badge>
                                        ) : (
                                            <CeldaEditable valor={a.metodo} etiqueta="Método" onGuardar={(v) => acc.guardarAbono(f, a, { metodo: v })} />
                                        )}
                                    </Table.Td>
                                    <Table.Td>
                                        {a.cuentaDestinoNombre ? (
                                            <Badge size="xs" variant="light" color="indigo" leftSection={<IconBuildingBank size={10} />}>
                                                {a.cuentaDestinoNombre}
                                            </Badge>
                                        ) : (
                                            <Text fz={11} c="dimmed" px={4}>—</Text>
                                        )}
                                    </Table.Td>
                                    <Table.Td><CeldaEditable valor={a.referencia} placeholder="Referencia" etiqueta="Referencia" onGuardar={(v) => acc.guardarAbono(f, a, { referencia: v })} /></Table.Td>
                                    <Table.Td><CeldaEditable valor={a.notas} placeholder="Notas" etiqueta="Notas" onGuardar={(v) => acc.guardarAbono(f, a, { notas: v })} /></Table.Td>
                                    <Table.Td ta="center" style={{ whiteSpace: 'nowrap' }}>{!f.manual && a.monto > 0 && !esNoCash && <Tooltip label="Recibo de cobro de este abono"><ActionIcon variant="subtle" color="teal" size="sm" onClick={() => acc.recibo(g, a.id)} aria-label={`Recibo de cobro del abono de ${usd(a.monto)}`}><IconReceipt size={14} /></ActionIcon></Tooltip>}<Tooltip label="Borrar este abono"><ActionIcon variant="subtle" color="red" size="sm" onClick={() => acc.borrarAbono(f, a)} aria-label={`Borrar el abono de ${usd(a.monto)}`}><IconTrash size={14} /></ActionIcon></Tooltip></Table.Td>
                                </Table.Tr>
                            );
                        })}
                    </Table.Tbody>
                </Table>
            )}
        </Stack>
    );
}

// Como la hoja de los vendedores: cada cliente es un renglón que se despliega con sus facturas, y cada factura trae sus abonos debajo (se pueden esconder con su flecha).
export default function LibroTabla({ grupos, totales, acc, libro }) {
    const grande = useAnchoGrande(); // la columna del vendedor solo cuando cabe sin apretar las demás
    const { abierto, alternarCliente, desplegarTodo, plegarTodo, plegadas, alternarPlegada, verDetalleBs } = libro;
    const detalle = Boolean(verDetalleBs);
    const colsTrailing = grande ? 3 : 2; // Vendedor? + Observación + Acciones
    const columnas = (detalle ? 11 : 8) + colsTrailing;
    // Retención de IVA, siempre en las facturas: la que hizo el cliente (morado, negrita) o la calculada, 75 % del IVA (gris, cursiva),
    // para confirmar si pagó reteniendo o no. La factura con y sin ella, en dólares y en bolívares.
    const conRet = (v) => (v === null || v === undefined ? <Text span c="dimmed">—</Text> : usd(v));
    const estiloRet = (f) => (f.retReal ? { c: 'grape.8', fw: 700 } : { c: 'dimmed', fs: 'italic' });
    const todosAbiertos = grupos.length > 0 && grupos.every((g) => abierto(g.id));
    // Se despliega si hay algo que ver: abonos o notas de crédito/débito
    const movimientos = (f) => f.abonos.length + (f.notas?.length || 0);
    const abonosVisibles = (f) => movimientos(f) > 0 && !plegadas.has(f.id);

    return (
        <Table
            stickyHeader withColumnBorders withRowBorders verticalSpacing={0} horizontalSpacing={6} className={classes.tabla}
            style={{ '--table-sticky-header-offset': DESPLAZAMIENTO_CABECERA, borderRadius: 10 }}
        >
            <Table.Thead>
                <Table.Tr>
                    <Table.Th w={34} p={0} ta="center">
                        <Tooltip label={todosAbiertos ? 'Plegar todos los clientes' : 'Desplegar todos los clientes'}>
                            <ActionIcon variant="subtle" color="gray" size="sm" aria-label={todosAbiertos ? 'Plegar todos los clientes' : 'Desplegar todos los clientes'} onClick={todosAbiertos ? plegarTodo : desplegarTodo}>
                                {todosAbiertos ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
                            </ActionIcon>
                        </Tooltip>
                    </Table.Th>
                    <Table.Th>Documento</Table.Th>
                    <Table.Th w={80}>Emisión</Table.Th>
                    <Table.Th w={122}>Vence</Table.Th>
                    <Table.Th w={detalle ? 106 : 124} ta="right">Monto USD</Table.Th>
                    <Table.Th w={detalle ? 92 : 114} ta="right"><Tooltip label="IVA que retuvo el cliente (lo paga al SENIAT), en dólares"><span>Retención</span></Tooltip></Table.Th>
                    {detalle && <Table.Th w={104} ta="right"><Tooltip label="Monto de la factura con la retención aplicada (lo que paga en dinero)"><span>Monto − ret.</span></Tooltip></Table.Th>}
                    {detalle && <Table.Th w={118} ta="right">Total Bs</Table.Th>}
                    {detalle && <Table.Th w={118} ta="right"><Tooltip label="Total en bolívares con la retención aplicada"><span>Bs − ret.</span></Tooltip></Table.Th>}
                    <Table.Th w={100} ta="right">Abonado</Table.Th>
                    <Table.Th w={112} ta="right">Saldo</Table.Th>
                    {grande && <Table.Th w={130}>Vendedor</Table.Th>}
                    <Table.Th>Observación</Table.Th>
                    <Table.Th w={175} ta="right">Acciones</Table.Th>
                </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
                {grupos.map((g) => (
                    <React.Fragment key={g.id}>
                        <Table.Tr className={classes.filaCliente} style={{ cursor: 'pointer' }} onClick={() => alternarCliente(g.id)} aria-expanded={abierto(g.id)}>
                            <Table.Td colSpan={4}>
                                <Group gap={8} wrap="nowrap" pl={4} style={{ overflow: 'hidden' }}>
                                    {abierto(g.id) ? <IconChevronDown size={16} aria-hidden="true" style={{ flexShrink: 0 }} /> : <IconChevronRight size={16} aria-hidden="true" style={{ flexShrink: 0 }} />}
                                    <Text fw={800} size="sm" truncate="end">{g.nombre}</Text>
                                    {g.rif && <Text fz={11} c="#5c6675" style={{ whiteSpace: 'nowrap' }}>{g.rif}</Text>}
                                    <Text fz={11} c="#5c6675" style={{ whiteSpace: 'nowrap' }}>· {g.filas.length} factura{g.filas.length === 1 ? '' : 's'} · {g.filas.reduce((t, f) => t + f.abonos.length, 0)} abono(s)</Text>
                                    {g.vencido > 0 && <span className={classes.estado} data-estado="vencida" title={`${g.vencidas} documento(s) vencido(s); el más atrasado, ${g.atrasoMax} días`}>Vencido ${usd(g.vencido)}</span>}
                                </Group>
                            </Table.Td>
                            <Table.Td ta="right"><Text fz={12} fw={700} pr={6}>{usd(g.monto)}</Text></Table.Td>
                            <Table.Td ta="right"><Text fz={12} fw={700} pr={6} c="grape.8">{g.retUsd > 0 ? usd(g.retUsd) : ''}</Text></Table.Td>
                            {detalle && <Table.Td colSpan={3} />}
                            <Table.Td ta="right"><Text fz={12} fw={700} pr={6} c="#1971c2">{usd(g.abonado)}</Text></Table.Td>
                            <Table.Td ta="right"><Text size="sm" fw={800} pr={6} c={g.vencido > 0 ? 'red.8' : 'navy.9'}>{usd(g.saldo)}</Text></Table.Td>
                            <Table.Td colSpan={colsTrailing} ta="right">
                                <Group gap={4} wrap="nowrap" justify="flex-end">
                                    {g.filas.some((f) => !f.manual && !f.pagada) && (
                                        <Button
                                            size="compact-xs"
                                            variant="filled"
                                            color="indigo"
                                            leftSection={<IconCashBanknote size={13} />}
                                            onClick={(e) => { e.stopPropagation(); acc.abonarVarias(g); }}
                                            aria-label={`Registrar abono para varias facturas de ${g.nombre}`}
                                        >
                                            Registrar abono para varias facturas
                                        </Button>
                                    )}
                                    {typeof g.id === 'number' && (
                                        <Tooltip label="Ver historial de transferencias de este cliente">
                                            <ActionIcon
                                                size="sm"
                                                variant="subtle"
                                                color="indigo"
                                                onClick={(e) => { e.stopPropagation(); acc.verTransferencias(g.id); }}
                                                aria-label={`Ver transferencias de ${g.nombre}`}
                                            >
                                                <IconArrowsExchange size={15} />
                                            </ActionIcon>
                                        </Tooltip>
                                    )}
                                    <EstadoCuentaAcciones clienteId={g.id} variante="icono" />
                                    {g.filas.some((f) => !f.manual && f.abonos.some((a) => a.monto > 0)) && <Button size="compact-xs" variant="light" color="teal" leftSection={<IconReceipt size={13} />} onClick={(e) => { e.stopPropagation(); acc.recibo(g); }} aria-label={`Recibo de cobro de ${g.nombre}`}>Recibo</Button>}
                                </Group>
                            </Table.Td>
                        </Table.Tr>
                        {abierto(g.id) && g.filas.map((f) => (
                            <React.Fragment key={f.id}>
                                <Table.Tr className={classes.filaDoc} data-estado={f.estadoFila}>
                                    <Table.Td ta="center" p={0}>
                                        <ActionIcon variant="subtle" size="sm" color={movimientos(f) ? 'blue' : 'gray'} disabled={!movimientos(f)} onClick={() => alternarPlegada(f.id)} aria-expanded={abonosVisibles(f)} aria-label={`${abonosVisibles(f) ? 'Esconder' : 'Ver'} los movimientos de ${f.documento} (${movimientos(f)})`}>
                                            {abonosVisibles(f) ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
                                        </ActionIcon>
                                    </Table.Td>
                                    <Table.Td>
                                        <Group gap={6} wrap="nowrap" px={4} style={{ overflow: 'hidden' }}>
                                            {f.manual && <Badge size="xs" color="grape" variant="light" style={{ flexShrink: 0 }}>Manual</Badge>}
                                            <NumeroFactura ventaId={f.manual ? null : f.ventaId} size="sm" fw={700} truncate="end">{f.documento}</NumeroFactura>
                                            {f.notaOrigen && (
                                                <Tooltip label={`Este cargo nació de la ${f.notaOrigen.tipo === 'DEBITO' ? 'nota de débito' : 'nota de crédito'} ${f.notaOrigen.numero} sobre una factura ya cobrada`}>
                                                    <Badge size="xs" color={f.notaOrigen.tipo === 'DEBITO' ? 'blue' : 'grape'} variant="filled" style={{ flexShrink: 0 }}>
                                                        {f.notaOrigen.numero}
                                                    </Badge>
                                                </Tooltip>
                                            )}
                                            {f.notasDebito > 0 && (
                                                <Tooltip label={`Incluye ${f.notasDebito.toFixed(2)} de notas de débito en la deuda`}>
                                                    <Badge size="xs" color="blue" variant="light" style={{ flexShrink: 0 }}>+ND {usd(f.notasDebito)}</Badge>
                                                </Tooltip>
                                            )}
                                            {f.abonos.length > 0 && <Text fz={10.5} c="#5c6675" style={{ whiteSpace: 'nowrap' }}>{f.abonos.length} ab.</Text>}
                                            {/* En pantallas donde no cabe la columna del vendedor, se ve aquí a quién pertenece la factura */}
                                            {!grande && f.vendedor && <Text fz={10.5} c="teal.8" fw={600} truncate="end" title={f.vendedor}>{f.vendedor}</Text>}
                                            <EstadoDocumento f={f} corto />
                                        </Group>
                                    </Table.Td>
                                    <Table.Td><Text fz={12} px={6}>{fmtFecha(f.emision)}</Text></Table.Td>
                                    <Table.Td><CeldaEditable tipo="fecha" valor={f.vence} formato={formatoVence(f)} etiqueta={`Vencimiento de ${f.documento}`} onGuardar={(v) => acc.guardar(f, { fechaVencimiento: v })} color={f.vencida ? '#c92a2a' : undefined} /></Table.Td>
                                    <Table.Td>
                                        <Stack gap={0} py={2}>
                                            <CeldaEditable tipo="numero" valor={f.monto} align="right" formato={usd} etiqueta={`Monto de ${f.documento}`} onGuardar={(v) => { acc.corregirMonto(f, v); return Promise.resolve(); }} />
                                            {!detalle && f.totalBs !== null && f.totalBs !== undefined && (
                                                <Text fz={10.5} c="#5c6675" ta="right" px={6} lh={1.1}>Bs {usd(f.totalBs)}</Text>
                                            )}
                                        </Stack>
                                    </Table.Td>
                                    <Table.Td>
                                        <Tooltip label={f.retReal ? 'El cliente retuvo (declarada en el abono o con comprobante)' : 'Calculada: 75 % del IVA. El cliente no ha declarado retención'} disabled={f.retUsd === null || f.retUsd === undefined}>
                                            <Stack gap={0} ta="right" px={6} py={2}>
                                                <Text fz={12.5} {...estiloRet(f)}>{conRet(f.retUsd)}</Text>
                                                {!detalle && f.montoMenosRet !== null && f.montoMenosRet !== undefined && (
                                                    <Text fz={10.5} c={f.retReal ? 'grape.8' : 'dimmed'} fs={f.retReal ? undefined : 'italic'} lh={1.1}>
                                                        Neto: ${usd(f.montoMenosRet)}
                                                    </Text>
                                                )}
                                            </Stack>
                                        </Tooltip>
                                    </Table.Td>
                                    {detalle && <Table.Td><Text fz={12.5} ta="right" px={6} {...estiloRet(f)} c={f.retReal ? undefined : 'dimmed'}>{conRet(f.montoMenosRet)}</Text></Table.Td>}
                                    {detalle && <Table.Td><Text fz={12.5} ta="right" px={6}>{f.totalBs !== null && f.totalBs !== undefined ? usd(f.totalBs) : ''}</Text></Table.Td>}
                                    {detalle && <Table.Td><Text fz={12.5} ta="right" px={6} c={f.retReal ? undefined : 'dimmed'} fs={f.retReal ? undefined : 'italic'}>{conRet(f.totalBsMenosRet)}</Text></Table.Td>}
                                    <Table.Td><Text size="sm" ta="right" px={6} c="#1971c2">{usd(f.abonado)}</Text></Table.Td>
                                    <Table.Td><CeldaEditable tipo="numero" valor={f.saldo} align="right" formato={usd} negrita color={f.vencida ? '#c92a2a' : undefined} etiqueta={`Saldo de ${f.documento}`} onGuardar={(v) => { acc.abonar(f, v); return Promise.resolve(); }} /></Table.Td>
                                    {grande && <Table.Td><Text fz={12} px={6} truncate="end">{f.vendedor || ''}</Text></Table.Td>}
                                    <Table.Td><CeldaEditable valor={f.observacion} placeholder="Observación" etiqueta={`Observación de ${f.documento}`} onGuardar={(v) => acc.guardar(f, { observacion: v })} /></Table.Td>
                                    <Table.Td>
                                        <Group gap={2} wrap="nowrap" justify="flex-end">
                                            {!f.pagada && <Button size="compact-xs" variant="light" color="teal" leftSection={<IconCoin size={13} />} onClick={() => acc.abonar(f)} aria-label={`Abonar a esta factura ${f.documento}`}>Abonar a esta factura</Button>}
                                            <MenuDocumento f={f} acc={acc} abonosVisibles={abonosVisibles(f)} onVerAbonos={() => alternarPlegada(f.id)} />
                                        </Group>
                                    </Table.Td>
                                </Table.Tr>
                                {abonosVisibles(f) && (
                                    <Table.Tr className={classes.filaAbonos}>
                                        <Table.Td />
                                        <Table.Td colSpan={columnas - 1} style={{ height: 'auto' }}><Box className={classes.cajaAbonos} pr={6}><Abonos f={f} g={g} acc={acc} /></Box></Table.Td>
                                    </Table.Tr>
                                )}
                            </React.Fragment>
                        ))}
                    </React.Fragment>
                ))}
            </Table.Tbody>
            <Table.Tfoot className={classes.pie}>
                <Table.Tr>
                    <Table.Td colSpan={4}><Text fw={800} fz={12} pl={4}>TOTAL · {totales.documentos} documento(s) de {totales.clientes} cliente(s)</Text></Table.Td>
                    <Table.Td ta="right"><Text fw={800} fz={12} pr={6}>{usd(totales.monto)}</Text></Table.Td>
                    <Table.Td ta="right"><Text fw={800} fz={12} pr={6} c="grape.8">{totales.retUsd > 0 ? usd(totales.retUsd) : ''}</Text></Table.Td>
                    {detalle && <Table.Td colSpan={3} />}
                    <Table.Td ta="right"><Text fw={800} fz={12} pr={6} c="#1971c2">{usd(totales.abonado)}</Text></Table.Td>
                    <Table.Td ta="right"><Text fw={800} size="sm" pr={6} c="navy.9">{usd(totales.saldo)}</Text></Table.Td>
                    <Table.Td colSpan={colsTrailing} />
                </Table.Tr>
            </Table.Tfoot>
        </Table>
    );
}
