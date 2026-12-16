import { NextResponse } from 'next/server';
import db from '@/models';
import { requerirNoVendedor } from '@/app/api/_lib/acceso';
import { asegurarEsquemaTransferencias, listarCuentasDestino } from '@/app/api/_lib/cuentasDestino';

const { sequelize } = db;
const { QueryTypes } = sequelize;

const r2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

const REF_VACIAS = new Set(['', '-', 'S/N', 'N/A', 'NA', 'SIN REFERENCIA', 'SIN REF', 'EFECTIVO', 'PENDIENTE DE COMPROBANTE']);

function normalizarRef(ref) {
    const limpia = String(ref || '').trim().toUpperCase();
    return REF_VACIAS.has(limpia) ? '' : limpia;
}

function extraerAbonoIdObservacion(obs) {
    const m = String(obs || '').match(/Pago\s+#(\d+)\b/i);
    return m ? Number(m[1]) : null;
}

const esDescuentoMetodo = (m) => /descuento/i.test(String(m || ''));
const esRetencionMetodo = (m) => /retenci/i.test(String(m || ''));

export async function GET(request) {
    const { error } = await requerirNoVendedor();
    if (error) return error;

    try {
        await asegurarEsquemaTransferencias();

        const { searchParams } = new URL(request.url);
        const clienteIdParam = searchParams.get('clienteId');
        const clienteId = clienteIdParam ? Number(clienteIdParam) : null;
        if (clienteIdParam && (!Number.isInteger(clienteId) || clienteId <= 0)) {
            return NextResponse.json({ error: 'clienteId inválido' }, { status: 400 });
        }
        const limit = Math.min(Math.max(Number(searchParams.get('limit')) || 150, 10), 400);

        const filtroPagoReal = `
            LOWER(COALESCE(a."metodoPago", '')) NOT LIKE '%retenci%'
            AND LOWER(COALESCE(a."metodoPago", '')) NOT LIKE '%nota de cr%'
            AND LOWER(COALESCE(a."metodoPago", '')) NOT LIKE '%descuento%'
        `;

        // 1. Catálogo de cuentas destino + lista de clientes que tienen pagos reales registrados
        const [cuentasDestino, clientes] = await Promise.all([
            listarCuentasDestino({ incluirInactivas: true }),
            sequelize.query(
                `SELECT c.id,
                        c.nombre,
                        c.identificacion,
                        c."vendedorComisionId" AS "vendedorId",
                        vc.nombre AS "vendedorNombre",
                        vc.porcentaje::float AS "vendedorPorcentaje",
                        COUNT(a.id)::int AS "cantidadAbonos",
                        COALESCE(SUM(a."montoUsd"), 0)::float AS "totalPagadoUsd",
                        MAX(a."fechaPago")::text AS "ultimaFecha"
                   FROM "Clientes" c
                   JOIN "Ventas" v ON v."clienteId" = c.id
                   JOIN "Abonos" a ON a."ventaId" = v.id
                   LEFT JOIN "VendedoresComision" vc ON vc.id = c."vendedorComisionId"
                  WHERE ${filtroPagoReal}
                  GROUP BY c.id, c.nombre, c.identificacion, c."vendedorComisionId", vc.nombre, vc.porcentaje
                  ORDER BY MAX(a."fechaPago") DESC, c.nombre ASC`,
                { type: QueryTypes.SELECT },
            ),
        ]);

        let clienteSeleccionado = clienteId ? clientes.find((c) => Number(c.id) === clienteId) || null : null;
        if (clienteId && !clienteSeleccionado) {
            const encontrados = await sequelize.query(
                `SELECT c.id, c.nombre, c.identificacion,
                        c."vendedorComisionId" AS "vendedorId",
                        vc.nombre AS "vendedorNombre",
                        vc.porcentaje::float AS "vendedorPorcentaje",
                        0::int AS "cantidadAbonos",
                        0::float AS "totalPagadoUsd",
                        NULL::text AS "ultimaFecha"
                   FROM "Clientes" c
                   LEFT JOIN "VendedoresComision" vc ON vc.id = c."vendedorComisionId"
                  WHERE c.id = :clienteId
                  LIMIT 1`,
                { replacements: { clienteId }, type: QueryTypes.SELECT },
            );
            clienteSeleccionado = encontrados[0] || null;
        }

        // 2. Abonos reales + abonos de descuento vinculados a una TransferenciasCxc (para ver todas las facturas afectadas por esa transferencia)
        const abonos = await sequelize.query(
            `SELECT a.id,
                    a."ventaId",
                    a."fechaPago"::text AS "fechaPago",
                    a."metodoPago",
                    a.referencia,
                    a."montoUsd"::float AS "montoUsd",
                    COALESCE(a."montoVes", a."montoBs", 0)::float AS "montoBs",
                    COALESCE(a."tasaBcvAplicada", a."tasaCambio", v."tasaCambio", 0)::float AS "tasaAplicada",
                    a.notas,
                    a."createdAt",
                    a."cuentaDestinoId" AS "abonoCuentaDestinoId",
                    a."cuentaDestinoNombre" AS "abonoCuentaDestinoNombre",
                    a."transferenciaId",
                    tx.moneda AS "txMoneda",
                    tx."montoOriginal"::float AS "txMontoOriginal",
                    tx."montoUsd"::float AS "txMontoUsd",
                    tx."montoBs"::float AS "txMontoBs",
                    tx."tasaBcv"::float AS "txTasaBcv",
                    tx."metodoPago" AS "txMetodoPago",
                    tx."cuentaDestinoId" AS "txCuentaDestinoId",
                    tx."cuentaDestinoNombre" AS "txCuentaDestinoNombre",
                    tx.referencia AS "txReferencia",
                    tx."modoFaltante" AS "txModoFaltante",
                    tx."descuentoTotalUsd"::float AS "txDescuentoTotalUsd",
                    tx."retencionTotalUsd"::float AS "txRetencionTotalUsd",
                    tx.notas AS "txNotas",
                    v."clienteId",
                    v."numeroDocumento",
                    v."tipoDocumento",
                    COALESCE(v."fechaEmision"::date, (v."createdAt" AT TIME ZONE 'America/Caracas')::date)::text AS "fechaFactura",
                    v.moneda AS "ventaMoneda",
                    v."totalFinal"::float AS "ventaTotalFinal",
                    v."tasaCambio"::float AS "ventaTasaCambio",
                    v."statusPago",
                    c.nombre AS "clienteNombre",
                    c.identificacion AS "clienteIdentificacion",
                    c."vendedorComisionId" AS "clienteVendedorId",
                    vc.nombre AS "clienteVendedorNombre",
                    vc.porcentaje::float AS "clienteVendedorPct",
                    cxc.id AS "cxcId",
                    cxc.moneda AS "cxcMoneda",
                    cxc."montoTotal"::float AS "cxcMontoTotal",
                    cxc."saldoPendiente"::float AS "cxcSaldoPendiente",
                    cxc."tasaCambio"::float AS "cxcTasaCambio",
                    cxc.estado AS "cxcEstado"
               FROM "Abonos" a
               JOIN "Ventas" v ON v.id = a."ventaId"
               JOIN "Clientes" c ON c.id = v."clienteId"
               LEFT JOIN "TransferenciasCxc" tx ON tx.id = a."transferenciaId"
               LEFT JOIN "CuentasPorCobrar" cxc ON cxc."ventaId" = v.id AND cxc."notaId" IS NULL
               LEFT JOIN "VendedoresComision" vc ON vc.id = c."vendedorComisionId"
              WHERE (
                    (${filtroPagoReal})
                    OR (a."transferenciaId" IS NOT NULL AND LOWER(COALESCE(a."metodoPago", '')) LIKE '%descuento%')
              )
                ${clienteId ? 'AND v."clienteId" = :clienteId' : ''}
              ORDER BY a."fechaPago" DESC, a."createdAt" DESC, a.id DESC
              LIMIT :rowLimit`,
            {
                replacements: { ...(clienteId ? { clienteId } : {}), rowLimit: clienteId ? 700 : 550 },
                type: QueryTypes.SELECT,
            },
        );

        if (!abonos.length) {
            return NextResponse.json({
                transferencias: [],
                clientes,
                cuentasDestino,
                clienteSeleccionado,
                resumenPorCuenta: [],
                resumen: {
                    totalTransferencias: 0,
                    totalPagadoUsd: 0,
                    totalDescuentoUsd: 0,
                    facturasSaldadas: 0,
                    comisionPorPagarUsd: 0,
                    comisionPagadaUsd: 0,
                },
            });
        }

        const ventaIds = [...new Set(abonos.map((a) => a.ventaId).filter(Boolean))];
        const abonoIds = [...new Set(abonos.filter((a) => !esDescuentoMetodo(a.metodoPago)).map((a) => Number(a.id)).filter(Boolean))];

        // 3. Batch: Retenciones de IVA por factura
        const retenciones = await sequelize.query(
            `SELECT id, "ventaId", estado, comprobante, "porcentajeRetencion"::float AS "porcentajeRetencion",
                    "ivaRetenido"::float AS "ivaRetenidoBs", "tasaCambio"::float AS "tasaCambio", fecha::text AS fecha
               FROM "RetencionesIva"
              WHERE "ventaId" IN (:ventaIds)`,
            { replacements: { ventaIds }, type: QueryTypes.SELECT },
        );
        const retencionPorVenta = new Map();
        for (const r of retenciones) {
            const tasa = Number(r.tasaCambio) || 1;
            retencionPorVenta.set(r.ventaId, {
                id: r.id,
                estado: r.estado,
                comprobante: r.comprobante,
                porcentaje: Number(r.porcentajeRetencion) || 75,
                ivaRetenidoBs: r2(r.ivaRetenidoBs),
                retenidoUsd: r2((Number(r.ivaRetenidoBs) || 0) / tasa),
                fecha: r.fecha,
            });
        }

        // 4. Batch: Desglose total de abonos por factura (dinero vs NC vs retención vs descuento)
        const desgloseRows = await sequelize.query(
            `SELECT "ventaId",
                    COALESCE(SUM(CASE WHEN LOWER(COALESCE("metodoPago", '')) LIKE '%retenci%' THEN "montoUsd" ELSE 0 END), 0)::float AS "retenidoUsd",
                    COALESCE(SUM(CASE WHEN LOWER(COALESCE("metodoPago", '')) LIKE '%nota de cr%' THEN "montoUsd" ELSE 0 END), 0)::float AS "notasCreditoUsd",
                    COALESCE(SUM(CASE WHEN LOWER(COALESCE("metodoPago", '')) LIKE '%descuento%' THEN "montoUsd" ELSE 0 END), 0)::float AS "descuentosUsd",
                    COALESCE(SUM(CASE WHEN LOWER(COALESCE("metodoPago", '')) NOT LIKE '%retenci%'
                                       AND LOWER(COALESCE("metodoPago", '')) NOT LIKE '%nota de cr%'
                                       AND LOWER(COALESCE("metodoPago", '')) NOT LIKE '%descuento%'
                                      THEN "montoUsd" ELSE 0 END), 0)::float AS "dineroUsd"
               FROM "Abonos"
              WHERE "ventaId" IN (:ventaIds)
              GROUP BY "ventaId"`,
            { replacements: { ventaIds }, type: QueryTypes.SELECT },
        );
        const desglosePorVenta = new Map(desgloseRows.map((d) => [d.ventaId, d]));

        // 5. Batch: ComisionesVenta ligadas a esas facturas
        const comisiones = await sequelize.query(
            `SELECT cv.id, cv."ventaId", cv."vendedorId", cv.concepto, cv.fecha::text AS fecha,
                    cv."documentoTexto", cv."montoUsd"::float AS "montoUsd", cv."baseUsd"::float AS "baseUsd",
                    cv.porcentaje::float AS porcentaje, cv."comisionUsd"::float AS "comisionUsd",
                    cv."estatusComision", cv."fechaPagoComision"::text AS "fechaPagoComision",
                    cv.observacion,
                    vc.nombre AS "vendedorNombre"
               FROM "ComisionesVenta" cv
               LEFT JOIN "VendedoresComision" vc ON vc.id = cv."vendedorId"
              WHERE cv."ventaId" IN (:ventaIds)
              ORDER BY cv.id ASC`,
            { replacements: { ventaIds }, type: QueryTypes.SELECT },
        );

        const comPorVenta = new Map();
        const comPorAbonoId = new Map();
        for (const c of comisiones) {
            if (!comPorVenta.has(c.ventaId)) {
                comPorVenta.set(c.ventaId, { factura: null, abonos: [], notas: [] });
            }
            const bucket = comPorVenta.get(c.ventaId);
            if (c.concepto === 'FACTURA') bucket.factura = c;
            else if (c.concepto === 'ABONO') {
                bucket.abonos.push(c);
                const abId = extraerAbonoIdObservacion(c.observacion);
                if (abId) {
                    if (!comPorAbonoId.has(abId)) comPorAbonoId.set(abId, []);
                    comPorAbonoId.get(abId).push(c);
                }
            } else if (c.concepto === 'NOTA') {
                bucket.notas.push(c);
            }
        }

        // 6. Batch: Recibos emitidos y no anulados vinculados a esos abonos
        const recibos = abonoIds.length ? await sequelize.query(
            `SELECT r.id, r.numero, r.fecha::text AS fecha, r.moneda, r.monto::float AS monto,
                    r."formaPago", r.referencia, r.banco, r.detalle
               FROM "Recibos" r
              WHERE r.anulado = false
                AND r.tipo = 'RECIBIDO_DE'
                AND EXISTS (
                    SELECT 1
                      FROM jsonb_array_elements_text(COALESCE(r.detalle->'abonoIds', '[]'::jsonb)) elem
                     WHERE elem ~ '^[0-9]+$'
                       AND elem::int IN (:abonoIds)
                )
              ORDER BY r.numero DESC`,
            { replacements: { abonoIds }, type: QueryTypes.SELECT },
        ) : [];

        const recibosPorAbonoId = new Map();
        for (const r of recibos) {
            const ids = Array.isArray(r.detalle?.abonoIds) ? r.detalle.abonoIds.map(Number) : [];
            const resumenRecibo = {
                id: r.id,
                numero: r.numero,
                fecha: r.fecha,
                moneda: r.moneda,
                monto: r2(r.monto),
                formaPago: r.formaPago,
                referencia: r.referencia,
                banco: r.banco || null,
            };
            for (const abId of ids) {
                if (!recibosPorAbonoId.has(abId)) recibosPorAbonoId.set(abId, []);
                recibosPorAbonoId.get(abId).push(resumenRecibo);
            }
        }

        // 7. Agrupar abonos:
        //    - Si tienen transferenciaId (registrado con el abono múltiple): clave exacta `tx:<transferenciaId>`
        //    - Si no (histórico / abono individual): por cliente + método + referencia significativa, o individual
        const gruposMap = new Map();
        for (const a of abonos) {
            const esDesc = esDescuentoMetodo(a.metodoPago);
            const esRet = esRetencionMetodo(a.metodoPago);
            const refNorm = normalizarRef(a.referencia);
            const clave = a.transferenciaId
                ? `tx:${a.transferenciaId}`
                : (refNorm
                    ? `ref:${a.clienteId}:${String(a.metodoPago || '').trim().toUpperCase()}:${refNorm}`
                    : `abono:${a.id}`);

            if (!gruposMap.has(clave)) {
                const cuentaNombreInit = a.txCuentaDestinoNombre || a.abonoCuentaDestinoNombre || null;
                const cuentaIdInit = a.txCuentaDestinoId || a.abonoCuentaDestinoId || null;
                gruposMap.set(clave, {
                    clave,
                    transferenciaId: a.transferenciaId || null,
                    esAgrupada: Boolean(a.transferenciaId || refNorm),
                    clienteId: a.clienteId,
                    clienteNombre: a.clienteNombre,
                    clienteIdentificacion: a.clienteIdentificacion,
                    vendedorId: a.clienteVendedorId || null,
                    vendedorNombre: a.clienteVendedorNombre || null,
                    vendedorPorcentaje: a.clienteVendedorPct !== null ? Number(a.clienteVendedorPct) : null,
                    metodoPago: a.txMetodoPago || (!esDesc ? a.metodoPago : 'Transferencia'),
                    referencia: a.txReferencia || (refNorm ? String(a.referencia).trim() : (a.referencia || '')),
                    cuentaDestinoId: cuentaIdInit,
                    cuentaDestinoNombre: cuentaNombreInit,
                    monedaOriginal: a.txMoneda || null,
                    montoOriginal: a.txMontoOriginal ? r2(a.txMontoOriginal) : null,
                    modoFaltante: a.txModoFaltante || null,
                    fechaPago: a.fechaPago,
                    ultimaCreacion: a.createdAt,
                    abonoIds: [],
                    montoTotalUsd: 0,
                    montoTotalBs: 0,
                    descuentoTotalUsd: 0,
                    tasaPromedio: Number(a.txTasaBcv || a.tasaAplicada) || 0,
                    notasSet: new Set(a.txNotas ? [a.txNotas] : []),
                    facturasMap: new Map(),
                    recibosMap: new Map(),
                });
            }

            const g = gruposMap.get(clave);
            if (!g.cuentaDestinoNombre && (a.txCuentaDestinoNombre || a.abonoCuentaDestinoNombre)) {
                g.cuentaDestinoNombre = a.txCuentaDestinoNombre || a.abonoCuentaDestinoNombre;
                g.cuentaDestinoId = a.txCuentaDestinoId || a.abonoCuentaDestinoId || null;
            }
            if (!esDesc && !esRet) {
                g.abonoIds.push(a.id);
                g.montoTotalUsd = r2(g.montoTotalUsd + Number(a.montoUsd || 0));
                g.montoTotalBs = r2(g.montoTotalBs + Number(a.montoBs || 0));
            } else if (esDesc) {
                g.descuentoTotalUsd = r2(g.descuentoTotalUsd + Number(a.montoUsd || 0));
            }
            if (a.notas) g.notasSet.add(a.notas);
            if (a.fechaPago > g.fechaPago) g.fechaPago = a.fechaPago;

            const recs = recibosPorAbonoId.get(a.id) || [];
            for (const rec of recs) {
                g.recibosMap.set(rec.id, rec);
            }

            if (!g.facturasMap.has(a.ventaId)) {
                const tasaVenta = Number(a.ventaTasaCambio) || 1;
                const facturaTotalUsd = a.ventaMoneda === 'BS'
                    ? r2(Number(a.ventaTotalFinal || 0) / tasaVenta)
                    : r2(a.ventaTotalFinal || 0);
                const tasaCxc = Number(a.cxcTasaCambio) || tasaVenta || 1;
                const saldoUsd = a.cxcId
                    ? (a.cxcMoneda === 'BS' ? r2(Number(a.cxcSaldoPendiente || 0) / tasaCxc) : r2(a.cxcSaldoPendiente || 0))
                    : 0;

                g.facturasMap.set(a.ventaId, {
                    ventaId: a.ventaId,
                    numeroDocumento: a.numeroDocumento,
                    tipoDocumento: a.tipoDocumento,
                    fechaEmision: a.fechaFactura,
                    moneda: a.ventaMoneda,
                    totalFacturaUsd: facturaTotalUsd,
                    totalFacturaOrig: r2(a.ventaTotalFinal),
                    statusPago: a.statusPago,
                    cxcEstado: a.cxcEstado || a.statusPago,
                    saldoPendienteUsd: saldoUsd,
                    saldoPendienteOrig: r2(a.cxcSaldoPendiente || 0),
                    cxcMoneda: a.cxcMoneda || a.ventaMoneda,
                    abonoIds: [],
                    montoAplicadoUsd: 0,
                    montoAplicadoBs: 0,
                    montoDescuentoUsd: 0,
                    notas: [],
                });
            }

            const f = g.facturasMap.get(a.ventaId);
            if (!esDesc && !esRet) {
                f.abonoIds.push(a.id);
                f.montoAplicadoUsd = r2(f.montoAplicadoUsd + Number(a.montoUsd || 0));
                f.montoAplicadoBs = r2(f.montoAplicadoBs + Number(a.montoBs || 0));
            } else if (esDesc) {
                f.montoDescuentoUsd = r2(f.montoDescuentoUsd + Number(a.montoUsd || 0));
            }
            if (a.notas && !f.notas.includes(a.notas)) f.notas.push(a.notas);
        }

        // 8. Enriquecer cada factura dentro de la transferencia con retención, desglose y comisiones generadas
        const transferencias = Array.from(gruposMap.values())
            .sort((a, b) => String(b.fechaPago).localeCompare(String(a.fechaPago)) || ((b.abonoIds[0] || 0) - (a.abonoIds[0] || 0)))
            .slice(0, limit)
            .map((g) => {
                const facturas = [];
                let comisionGeneradaUsd = 0;
                let comisionPorPagarUsd = 0;
                let comisionPagadaUsd = 0;
                let facturasSaldadas = 0;

                for (const f of g.facturasMap.values()) {
                    const retencion = retencionPorVenta.get(f.ventaId) || null;
                    const desg = desglosePorVenta.get(f.ventaId) || { retenidoUsd: 0, notasCreditoUsd: 0, descuentosUsd: 0, dineroUsd: 0 };
                    const comInfo = comPorVenta.get(f.ventaId) || { factura: null, abonos: [], notas: [] };

                    // Comisiones ABONO ligadas directamente a los abonos en dinero de ESTA transferencia en esta factura
                    const comisionesAbonos = [];
                    for (const abId of f.abonoIds) {
                        const matched = comPorAbonoId.get(abId) || [];
                        for (const cm of matched) comisionesAbonos.push(cm);
                    }

                    const saldada = f.cxcEstado === 'Pagado' || f.statusPago === 'Pagado';
                    if (saldada) facturasSaldadas++;

                    let comisionResumen;
                    if (f.montoAplicadoUsd <= 0.005 && f.montoDescuentoUsd > 0.005) {
                        comisionResumen = {
                            modo: 'DESCUENTO_SIN_DINERO',
                            estado: 'NO_APLICA',
                            vendedorNombre: comInfo.factura?.vendedorNombre || g.vendedorNombre,
                            porcentaje: Number(comInfo.factura?.porcentaje ?? g.vendedorPorcentaje ?? 0),
                            totalUsd: 0,
                            porPagarUsd: 0,
                            pagadaUsd: 0,
                            lineas: [],
                        };
                    } else if (comisionesAbonos.length > 0) {
                        const total = r2(comisionesAbonos.reduce((s, c) => s + Number(c.comisionUsd || 0), 0));
                        const pagada = r2(comisionesAbonos.filter((c) => c.estatusComision === 'PAGADA').reduce((s, c) => s + Number(c.comisionUsd || 0), 0));
                        const porPagar = r2(total - pagada);
                        comisionGeneradaUsd = r2(comisionGeneradaUsd + total);
                        comisionPorPagarUsd = r2(comisionPorPagarUsd + porPagar);
                        comisionPagadaUsd = r2(comisionPagadaUsd + pagada);

                        comisionResumen = {
                            modo: 'ABONO',
                            estado: pagada >= total - 0.005 ? 'PAGADA' : (pagada > 0 ? 'PARCIAL' : 'POR_PAGAR'),
                            vendedorNombre: comisionesAbonos[0]?.vendedorNombre || g.vendedorNombre,
                            porcentaje: Number(comisionesAbonos[0]?.porcentaje ?? g.vendedorPorcentaje ?? 0),
                            totalUsd: total,
                            porPagarUsd: porPagar,
                            pagadaUsd: pagada,
                            lineas: comisionesAbonos.map((c) => ({
                                id: c.id,
                                concepto: c.concepto,
                                baseUsd: r2(c.baseUsd),
                                porcentaje: Number(c.porcentaje || 0),
                                comisionUsd: r2(c.comisionUsd),
                                estatusComision: c.estatusComision,
                                fechaPagoComision: c.fechaPagoComision,
                                observacion: c.observacion,
                            })),
                        };
                    } else if (comInfo.factura) {
                        const cf = comInfo.factura;
                        const cTotal = r2(cf.comisionUsd || 0);
                        const yaPagada = cf.estatusComision === 'PAGADA';
                        const tieneOtrosAbonos = comInfo.abonos.length > 0;
                        const cubiertaSoloDescuento = Number(desg.dineroUsd || 0) <= 0.005 && Number(desg.descuentosUsd || 0) > 0.005;

                        if (!tieneOtrosAbonos && !cubiertaSoloDescuento && (saldada || yaPagada)) {
                            comisionGeneradaUsd = r2(comisionGeneradaUsd + cTotal);
                            if (yaPagada) comisionPagadaUsd = r2(comisionPagadaUsd + cTotal);
                            else comisionPorPagarUsd = r2(comisionPorPagarUsd + cTotal);

                            comisionResumen = {
                                modo: 'FACTURA_SALDADA',
                                estado: yaPagada ? 'PAGADA' : 'POR_PAGAR',
                                vendedorNombre: cf.vendedorNombre || g.vendedorNombre,
                                porcentaje: Number(cf.porcentaje ?? g.vendedorPorcentaje ?? 0),
                                totalUsd: cTotal,
                                porPagarUsd: yaPagada ? 0 : cTotal,
                                pagadaUsd: yaPagada ? cTotal : 0,
                                lineas: [{
                                    id: cf.id,
                                    concepto: cf.concepto,
                                    baseUsd: r2(cf.baseUsd),
                                    porcentaje: Number(cf.porcentaje || 0),
                                    comisionUsd: cTotal,
                                    estatusComision: cf.estatusComision,
                                    fechaPagoComision: cf.fechaPagoComision,
                                    observacion: 'Factura saldada al completo',
                                }],
                            };
                        } else {
                            comisionResumen = {
                                modo: 'FACTURA_PENDIENTE',
                                estado: yaPagada ? 'PAGADA' : 'EN_ESPERA',
                                vendedorNombre: cf.vendedorNombre || g.vendedorNombre,
                                porcentaje: Number(cf.porcentaje ?? g.vendedorPorcentaje ?? 0),
                                totalUsd: 0,
                                esperadaUsd: cTotal,
                                porPagarUsd: 0,
                                pagadaUsd: 0,
                                lineas: [{
                                    id: cf.id,
                                    concepto: cf.concepto,
                                    baseUsd: r2(cf.baseUsd),
                                    porcentaje: Number(cf.porcentaje || 0),
                                    comisionUsd: cTotal,
                                    estatusComision: cf.estatusComision,
                                    fechaPagoComision: cf.fechaPagoComision,
                                    observacion: saldada ? 'Comisión gestionada en otros abonos' : 'Factura aún pendiente por saldar',
                                }],
                            };
                        }
                    } else {
                        comisionResumen = {
                            modo: 'SIN_VENDEDOR',
                            estado: 'NO_APLICA',
                            vendedorNombre: g.vendedorNombre || null,
                            porcentaje: 0,
                            totalUsd: 0,
                            porPagarUsd: 0,
                            pagadaUsd: 0,
                            lineas: [],
                        };
                    }

                    facturas.push({
                        ...f,
                        saldada,
                        retencion,
                        desgloseFactura: {
                            dineroUsd: r2(desg.dineroUsd),
                            notasCreditoUsd: r2(desg.notasCreditoUsd),
                            descuentosUsd: r2(desg.descuentosUsd),
                            retenidoUsd: r2(desg.retenidoUsd),
                        },
                        comision: comisionResumen,
                    });
                }

                const recibosGrupo = Array.from(g.recibosMap.values());
                const banco = g.cuentaDestinoNombre || recibosGrupo.find((r) => r.banco)?.banco || null;

                return {
                    clave: g.clave,
                    transferenciaId: g.transferenciaId,
                    esAgrupada: g.esAgrupada,
                    clienteId: g.clienteId,
                    clienteNombre: g.clienteNombre,
                    clienteIdentificacion: g.clienteIdentificacion,
                    vendedorId: g.vendedorId,
                    vendedorNombre: g.vendedorNombre,
                    vendedorPorcentaje: g.vendedorPorcentaje,
                    metodoPago: g.metodoPago,
                    referencia: g.referencia,
                    cuentaDestinoId: g.cuentaDestinoId,
                    cuentaDestinoNombre: banco,
                    banco,
                    monedaOriginal: g.monedaOriginal,
                    montoOriginal: g.montoOriginal,
                    modoFaltante: g.modoFaltante,
                    fechaPago: g.fechaPago,
                    abonoIds: g.abonoIds,
                    montoTotalUsd: g.montoTotalUsd,
                    montoTotalBs: g.montoTotalBs,
                    descuentoTotalUsd: g.descuentoTotalUsd,
                    tasaAplicada: r2(g.tasaPromedio),
                    notas: Array.from(g.notasSet),
                    cantidadFacturas: facturas.length,
                    facturasSaldadas,
                    facturasConSaldo: facturas.length - facturasSaldadas,
                    comisionGeneradaUsd,
                    comisionPorPagarUsd,
                    comisionPagadaUsd,
                    recibos: recibosGrupo,
                    facturas,
                };
            });

        // Resumen por cuenta destino (para saber cuánto cayó a Banco de Venezuela, Provincial, Zelle, etc.)
        const porCuentaMap = new Map();
        for (const t of transferencias) {
            const nombre = t.banco || 'Sin cuenta asignada';
            if (!porCuentaMap.has(nombre)) {
                porCuentaMap.set(nombre, { cuenta: nombre, cantidad: 0, totalUsd: 0, totalBs: 0 });
            }
            const bucket = porCuentaMap.get(nombre);
            bucket.cantidad += 1;
            bucket.totalUsd = r2(bucket.totalUsd + t.montoTotalUsd);
            bucket.totalBs = r2(bucket.totalBs + t.montoTotalBs);
        }
        const resumenPorCuenta = Array.from(porCuentaMap.values()).sort((a, b) => b.totalUsd - a.totalUsd);

        const resumen = transferencias.reduce(
            (acc, t) => ({
                totalTransferencias: acc.totalTransferencias + 1,
                totalPagadoUsd: r2(acc.totalPagadoUsd + t.montoTotalUsd),
                totalDescuentoUsd: r2(acc.totalDescuentoUsd + t.descuentoTotalUsd),
                facturasSaldadas: acc.facturasSaldadas + t.facturasSaldadas,
                comisionPorPagarUsd: r2(acc.comisionPorPagarUsd + t.comisionPorPagarUsd),
                comisionPagadaUsd: r2(acc.comisionPagadaUsd + t.comisionPagadaUsd),
            }),
            { totalTransferencias: 0, totalPagadoUsd: 0, totalDescuentoUsd: 0, facturasSaldadas: 0, comisionPorPagarUsd: 0, comisionPagadaUsd: 0 },
        );

        return NextResponse.json({
            transferencias,
            clientes,
            cuentasDestino,
            clienteSeleccionado,
            resumenPorCuenta,
            resumen,
        });
    } catch (err) {
        console.error('Error al obtener trazabilidad de transferencias CxC:', err);
        return NextResponse.json({ error: 'Error interno al consultar transferencias' }, { status: 500 });
    }
}
