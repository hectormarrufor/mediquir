import { NextResponse } from 'next/server';
import db from '@/models';
import sequelize from '@/sequelize';
import { requerirNoVendedor } from '../../../_lib/acceso';
import { primerReciboLibre } from '../../../recibos/_lib';
import { fechaCaracas } from '@/app/constants/hora';
import { tasaDelDia, tasaVigente } from '../../../_lib/tasaBcv';
import { numeroALetras } from '@/app/utils/numeroALetras';
import { emitirRealtime } from '@/app/api/_lib/realtime';
import { asegurarEsquemaTransferencias } from '../../../_lib/cuentasDestino';

export const dynamic = 'force-dynamic';
const { Recibo } = db;
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const iso = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const TIPOS = { FACTURA: 'FAC', NOTA_ENTREGA: 'N/E', VENTA_RAPIDA: 'V/R', NOTA_DEBITO: 'N/D' };

// «Pago móvil», «Transferencia», «Efectivo» del abono → la forma de pago del recibo
const formaDe = (metodos) => {
    const t = metodos.join(' ').toLowerCase();
    if (/pago m[oó]vil/.test(t)) return 'PAGO_MOVIL';
    if (/transfer|zelle|dep[oó]sito/.test(t)) return 'TRANSFERENCIA';
    return 'EFECTIVO';
};
const unicos = (lista) => [...new Set(lista.map((x) => String(x ?? '').trim()).filter(Boolean))];

// Recibo de cobranza: de los abonos que el usuario elige (todos del mismo cliente) arma un recibo numerado, en bolívares, con una línea por factura.
// Si ya existe un recibo con esos mismos abonos, se devuelve ese (reimprimir no gasta otro número). Body: { abonoIds: [..] }
export async function POST(request) {
    const acceso = await requerirNoVendedor();
    if (acceso.error) return acceso.error;
    try {
        const body = await request.json();
        const manualesReq = Array.isArray(body?.manualAbonos)
            ? body.manualAbonos.filter((m) => Number.isInteger(Number(m?.cuentaId)) && Number(m?.cuentaId) > 0 && String(m?.abonoId || '').trim())
            : [];
        const notaIdReq = typeof body?.notaId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.notaId.trim())
            ? body.notaId.trim()
            : null;
        const ids = [...new Set((Array.isArray(body?.abonoIds) ? body.abonoIds : []).map(Number))].filter((n) => Number.isInteger(n) && n > 0).sort((a, b) => a - b);

        if (notaIdReq && !ids.length && !manualesReq.length) {
            const clave = `nota:${notaIdReq}`;
            const previo = await Recibo.findOne({ where: { anulado: false, [db.Sequelize.Op.and]: [db.Sequelize.where(db.Sequelize.literal(`"detalle"->>'clave'`), clave)] } });
            if (previo) return NextResponse.json({ ...previo.toJSON(), yaExistia: true });

            const [nota] = await sequelize.query(
                `SELECT n.id, n.tipo, n.origen, n.estado, n."numeroDocumento" AS documento, n.fecha::text AS emision,
                        n.moneda::text AS moneda, n."tasaCambio"::float AS tasa, n."totalFinal"::float AS total, n.motivo,
                        n."ventaId", v."numeroDocumento" AS "ventaDocumento",
                        cl.nombre AS cliente, cl.identificacion AS rif,
                        (SELECT ve.nombre FROM "ComisionesVenta" cv JOIN "VendedoresComision" ve ON ve.id = cv."vendedorId" WHERE cv."ventaId" = n."ventaId" AND cv.concepto = 'FACTURA' LIMIT 1) AS vendedor
                   FROM "NotasFiscales" n
                   LEFT JOIN "Ventas" v ON v.id = n."ventaId"
                   LEFT JOIN "Clientes" cl ON cl.id = COALESCE(n."clienteId", v."clienteId")
                  WHERE n.id = :notaIdReq
                  LIMIT 1`,
                { replacements: { notaIdReq }, type: sequelize.QueryTypes.SELECT },
            );
            if (!nota) return NextResponse.json({ error: 'Nota de débito no encontrada' }, { status: 404 });
            if (nota.origen !== 'VENTA' || nota.tipo !== 'DEBITO') return NextResponse.json({ error: 'Solo las notas de débito de venta admiten recibo de pago' }, { status: 400 });
            if (nota.estado !== 'EMITIDA') return NextResponse.json({ error: 'Esta nota de débito está anulada' }, { status: 400 });

            const tasa = Number(nota.tasa) > 0 ? Number(nota.tasa) : (Number(await tasaVigente()) || 1);
            const totalBs = nota.moneda === 'BS' ? r2(nota.total) : r2(nota.total * tasa);
            const totalUsd = nota.moneda === 'BS' ? r2(nota.total / tasa) : r2(nota.total);
            if (!(totalBs > 0)) return NextResponse.json({ error: 'La nota de débito no tiene un monto válido' }, { status: 400 });

            const cliente = nota.cliente || 'Cliente';
            const emision = iso(nota.emision) || fechaCaracas();
            const refDoc = nota.ventaDocumento ? ` · FACTURA ${nota.ventaDocumento}` : '';
            const concepto = `PAGO DE NOTA DE DÉBITO ${nota.documento}${refDoc}${nota.motivo ? ` — ${nota.motivo}` : ''}`;
            const detalle = {
                clave, notaId: nota.id, totalUsd,
                lineas: [{ notaId: nota.id, emision, tipo: 'N/D', documento: nota.documento, cliente, montoBs: totalBs, montoUsd: totalUsd }],
                pago: { desde: emision, hasta: emision, metodos: ['Pago de nota de débito'], referencias: [nota.documento], bancos: [] },
                vendedor: nota.vendedor || null,
            };
            const datos = {
                tipo: 'RECIBIDO_DE', fecha: fechaCaracas(), lugar: 'Ciudad Ojeda', personaNombre: cliente.slice(0, 200), personaIdentificacion: nota.rif || null,
                moneda: 'BS', monto: totalBs, montoLetras: `${numeroALetras(totalBs)} Bolívares`, concepto: concepto.slice(0, 1500),
                formaPago: 'OTRO', referencia: nota.documento.slice(0, 100), banco: null, detalle,
                creadoPorId: Number(acceso.sesion?.id) || null,
            };
            const recibo = await Recibo.create({ ...datos, numero: await primerReciboLibre() });
            await emitirRealtime('cxc:cambio', { motivo: 'recibo_cxc' });
            return NextResponse.json(recibo, { status: 201 });
        }

        if (manualesReq.length && !ids.length) {
            const ordenados = [...manualesReq]
                .map((m) => ({ cuentaId: Number(m.cuentaId), abonoId: String(m.abonoId).trim() }))
                .sort((a, b) => a.cuentaId - b.cuentaId || a.abonoId.localeCompare(b.abonoId));
            const clave = `manual:${ordenados.map((m) => `${m.cuentaId}:${m.abonoId}`).join(',')}`;
            const previo = await Recibo.findOne({ where: { anulado: false, [db.Sequelize.Op.and]: [db.Sequelize.where(db.Sequelize.literal(`"detalle"->>'clave'`), clave)] } });
            if (previo) return NextResponse.json({ ...previo.toJSON(), yaExistia: true });

            const cuentaIds = [...new Set(ordenados.map((m) => m.cuentaId))];
            const cuentas = await sequelize.query(
                `SELECT m.id, m."clienteId", m."clienteTexto", m.concepto, m.fecha, m.abonos, c.nombre AS "clienteNombre", c.identificacion AS rif
                   FROM "CuentasManuales" m LEFT JOIN "Clientes" c ON c.id = m."clienteId"
                  WHERE m.id IN (:cuentaIds)`,
                { replacements: { cuentaIds }, type: sequelize.QueryTypes.SELECT },
            );
            const porCuenta = new Map(cuentas.map((c) => [c.id, c]));
            const tasaDef = Number(await tasaVigente()) || 1;
            const filas = [];
            for (const item of ordenados) {
                const c = porCuenta.get(item.cuentaId);
                const ab = c && Array.isArray(c.abonos) ? c.abonos.find((x) => String(x.id) === item.abonoId) : null;
                if (!c || !ab) return NextResponse.json({ error: 'El abono de la cuenta manual ya no existe' }, { status: 404 });
                const montoUsd = r2(ab.monto);
                if (!(montoUsd > 0)) return NextResponse.json({ error: 'No se puede hacer recibo de un ajuste (monto negativo o en cero)' }, { status: 400 });
                const tasa = Number(await tasaDelDia(ab.fecha).catch(() => null)) || tasaDef;
                filas.push({
                    id: ab.id, emision: iso(c.fecha), tipoDoc: 'MANUAL', documento: c.concepto,
                    clienteId: c.clienteId || c.clienteTexto, cliente: c.clienteNombre || c.clienteTexto || 'Cliente',
                    rif: c.rif || null, fecha: ab.fecha, metodo: ab.metodo || 'Abono', referencia: ab.referencia || null,
                    montoUsd, montoBs: r2(montoUsd * tasa),
                });
            }
            if (new Set(filas.map((f) => f.clienteId)).size > 1) return NextResponse.json({ error: 'Los abonos de un recibo deben ser de un solo cliente' }, { status: 400 });

            const cliente = filas[0].cliente || 'Cliente';
            const totalBs = r2(filas.reduce((t, f) => t + f.montoBs, 0));
            const totalUsd = r2(filas.reduce((t, f) => t + f.montoUsd, 0));
            const metodos = unicos(filas.map((f) => f.metodo));
            const referencias = unicos(filas.map((f) => f.referencia));
            const fechas = filas.map((f) => iso(f.fecha)).filter(Boolean).sort();
            const concepto = `PAGO POR ${(metodos.length ? metodos.join(' / ') : 'ABONO').toUpperCase()}${referencias.length ? ` · REF. ${referencias.join(', ')}` : ''}`;
            const detalle = {
                clave, manualAbonos: ordenados, totalUsd,
                lineas: filas.map((f) => ({ abonoId: f.id, emision: f.emision, tipo: 'MAN', documento: f.documento, cliente: f.cliente, montoBs: f.montoBs, montoUsd: f.montoUsd })),
                pago: { desde: fechas[0] || fechaCaracas(), hasta: fechas[fechas.length - 1] || fechaCaracas(), metodos, referencias },
                vendedor: null,
            };
            const datos = {
                tipo: 'RECIBIDO_DE', fecha: fechaCaracas(), lugar: 'Ciudad Ojeda', personaNombre: cliente.slice(0, 200), personaIdentificacion: filas[0].rif || null,
                moneda: 'BS', monto: totalBs, montoLetras: `${numeroALetras(totalBs)} Bolívares`, concepto: concepto.slice(0, 1500),
                formaPago: formaDe(metodos), referencia: referencias.join(', ').slice(0, 100) || null, banco: null, detalle,
                creadoPorId: Number(acceso.sesion?.id) || null,
            };
            const recibo = await Recibo.create({ ...datos, numero: await primerReciboLibre() });
            await emitirRealtime('cxc:cambio', { motivo: 'recibo_cxc' });
            return NextResponse.json(recibo, { status: 201 });
        }

        if (!ids.length) return NextResponse.json({ error: 'Elige al menos un abono' }, { status: 400 });
        if (ids.length > 60) return NextResponse.json({ error: 'Un recibo admite hasta 60 abonos' }, { status: 400 });
        const clave = ids.join(',');

        const previo = await Recibo.findOne({ where: { anulado: false, [db.Sequelize.Op.and]: [db.Sequelize.where(db.Sequelize.literal(`"detalle"->>'clave'`), clave)] } });
        if (previo) return NextResponse.json({ ...previo.toJSON(), yaExistia: true });

        await asegurarEsquemaTransferencias();
        const filas = await sequelize.query(
            `SELECT a.id, a."fechaPago" AS fecha, a."metodoPago" AS metodo, a.referencia, a."montoUsd"::float AS "montoUsd",
                    COALESCE(NULLIF(a."montoBs", 0), a."montoUsd" * a."tasaCambio")::float AS "montoBs",
                    a."cuentaDestinoNombre" AS banco,
                    COALESCE(nf."numeroDocumento", v."numeroDocumento") AS documento,
                    CASE WHEN nf.id IS NOT NULL THEN 'NOTA_DEBITO' ELSE v."tipoDocumento"::text END AS "tipoDoc",
                    COALESCE(nf.fecha, (COALESCE(v."fechaEmision", v."createdAt") AT TIME ZONE 'America/Caracas')::date) AS emision,
                    v."clienteId", cl.nombre AS cliente, cl.identificacion AS rif,
                    (SELECT ve.nombre FROM "ComisionesVenta" cv JOIN "VendedoresComision" ve ON ve.id = cv."vendedorId" WHERE cv."ventaId" = v.id AND cv.concepto = 'FACTURA' LIMIT 1) AS vendedor
               FROM "Abonos" a
               JOIN "Ventas" v ON v.id = a."ventaId"
               LEFT JOIN "CuentasPorCobrar" cxc ON cxc."ventaId" = v.id AND cxc."notaId" IS NOT NULL AND a."createdAt" >= cxc."createdAt"
               LEFT JOIN "NotasFiscales" nf ON nf.id = cxc."notaId"
               LEFT JOIN "Clientes" cl ON cl.id = v."clienteId"
              WHERE a.id IN (:ids) ORDER BY v."fechaEmision", v."numeroDocumento", a.id`,
            { replacements: { ids }, type: sequelize.QueryTypes.SELECT },
        );
        if (filas.length !== ids.length) return NextResponse.json({ error: 'Alguno de los abonos ya no existe: actualiza la pantalla' }, { status: 404 });
        if (new Set(filas.map((f) => f.clienteId)).size > 1) return NextResponse.json({ error: 'Los abonos de un recibo deben ser de un solo cliente' }, { status: 400 });
        if (filas.some((f) => !(f.montoUsd > 0) || !(f.montoBs > 0))) return NextResponse.json({ error: 'No se puede hacer recibo de un ajuste (monto negativo o en cero)' }, { status: 400 });

        const cliente = filas[0].cliente || 'Cliente';
        const totalBs = r2(filas.reduce((t, f) => t + f.montoBs, 0));
        const totalUsd = r2(filas.reduce((t, f) => t + f.montoUsd, 0));
        const metodos = unicos(filas.map((f) => f.metodo));
        const referencias = unicos(filas.map((f) => f.referencia));
        const bancos = unicos(filas.map((f) => f.banco));
        const bancoFinal = bancos.join(' / ').slice(0, 120) || null;
        const fechas = filas.map((f) => iso(f.fecha)).sort();
        const vendedores = unicos(filas.map((f) => f.vendedor));
        const concepto = `PAGO POR ${(metodos.length ? metodos.join(' / ') : 'ABONO').toUpperCase()}${bancoFinal ? ` (${bancoFinal.toUpperCase()})` : ''}${referencias.length ? ` · REF. ${referencias.join(', ')}` : ''}`;
        const detalle = {
            clave, abonoIds: ids, totalUsd,
            lineas: filas.map((f) => ({ abonoId: f.id, emision: iso(f.emision), tipo: TIPOS[f.tipoDoc] || String(f.tipoDoc || '').slice(0, 3), documento: f.documento, cliente: f.cliente, montoBs: r2(f.montoBs), montoUsd: r2(f.montoUsd) })),
            pago: { desde: fechas[0], hasta: fechas[fechas.length - 1], metodos, referencias, bancos },
            vendedor: vendedores.length === 1 ? vendedores[0] : null,
        };
        const datos = {
            tipo: 'RECIBIDO_DE', fecha: fechaCaracas(), lugar: 'Ciudad Ojeda', personaNombre: cliente.slice(0, 200), personaIdentificacion: filas[0].rif || null,
            moneda: 'BS', monto: totalBs, montoLetras: `${numeroALetras(totalBs)} Bolívares`, concepto: concepto.slice(0, 1500),
            formaPago: formaDe(metodos), referencia: referencias.join(', ').slice(0, 100) || null, banco: bancoFinal, detalle,
            creadoPorId: Number(acceso.sesion?.id) || null,
        };
        const recibo = await Recibo.create({ ...datos, numero: await primerReciboLibre() });
        await emitirRealtime('cxc:cambio', { motivo: 'recibo_cxc' });
        return NextResponse.json(recibo, { status: 201 });
    } catch (error) {
        if (error?.name === 'SequelizeUniqueConstraintError') return NextResponse.json({ error: 'Otro recibo tomó ese número a la vez: vuelve a intentar' }, { status: 409 });
        console.error('Recibo de cobranza:', error);
        return NextResponse.json({ error: 'No se pudo generar el recibo' }, { status: 500 });
    }
}
