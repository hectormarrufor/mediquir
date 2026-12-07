import { NextResponse } from 'next/server';
import sequelize from '@/sequelize';
import { Cliente, Venta } from '@/models';
import { rolDe } from '@/app/constants/roles';
import { requerirStaff } from '../../inventario/_lib';
import { Op } from 'sequelize';
import { creditoDeCliente, estadoCobro, hoyCaracas, ventasDelCliente } from '../../b2b/_lib';
import { filtrarCambiosCliente } from '@/app/constants/clienteCampos';
import { asociarCuentasPendientesDelCliente } from '@/app/api/_lib/comisionesPago';
import { borrarBlob, borrarSiReemplazado } from '@/app/lib/blob';
import { emitirRealtime } from '@/app/api/_lib/realtime';

const USD = `(CASE WHEN "moneda" = 'BS' THEN "totalFinal" / NULLIF("tasaCambio", 0) ELSE "totalFinal" END)`;

// GET: ficha de un cliente con sus últimas ventas/pedidos y los totales de TODAS sus compras.
// (Antes usaba un modelo "Pedido" que ya no existe, por eso la ficha daba "error al cargar el cliente".)
export async function GET(req, { params }) {
    const acceso = await requerirStaff();
    if (acceso.error) return acceso.error;
    try {
        const { id } = await params;
        const pagosDesdeRaw = new URL(req.url).searchParams.get('pagosDesde') || '';
        const pagosDesde = /^\d{4}-\d{2}-\d{2}$/.test(pagosDesdeRaw) ? pagosDesdeRaw : null;
        const cliente = await Cliente.findByPk(id);
        if (!cliente) return NextResponse.json({ error: 'Cliente no encontrado' }, { status: 404 });

        const json = cliente.toJSON();
        // Un vendedor ve la ficha del cliente pero no su historial ni sus montos
        if (rolDe(acceso.sesion) === 'vendedor') return NextResponse.json({ ...json, pedidos: [], resumen: null }, { status: 200 });

        const [ventas, [totales]] = await Promise.all([
            Venta.findAll({ where: { clienteId: cliente.id }, order: [['createdAt', 'DESC']], limit: 10,
                attributes: ['id', 'numeroDocumento', 'createdAt', 'statusDespacho', 'statusPago', 'condicionPago', 'fechaVencimiento', 'moneda', 'tasaCambio', 'totalFinal'] }),
            sequelize.query(
                `SELECT COALESCE(SUM(${USD}) FILTER (WHERE "statusDespacho" <> 'Cancelado'), 0)::float AS "totalGastado",
                    COALESCE(SUM(GREATEST(${USD} - COALESCE((SELECT SUM(a."montoUsd") FROM "Abonos" a WHERE a."ventaId" = "Ventas"."id"), 0), 0))
                        FILTER (WHERE "statusDespacho" <> 'Cancelado' AND "statusPago" <> 'Pagado'), 0)::float AS "deudaPendiente",
                    COUNT(*) FILTER (WHERE "statusDespacho" <> 'Cancelado')::int AS cantidad
                 FROM "Ventas" WHERE "clienteId" = :id`,
                { replacements: { id: cliente.id }, type: sequelize.QueryTypes.SELECT }
            ),
        ]);

        const pedidos = ventas.map((v) => ({
            id: v.id, numero: v.numeroDocumento, createdAt: v.createdAt, statusDespacho: v.statusDespacho, statusPago: v.statusPago,
            condicionPago: v.condicionPago, fechaVencimiento: v.fechaVencimiento,
            total: v.moneda === 'BS' ? Number(v.totalFinal) / (Number(v.tasaCambio) || 1) : Number(v.totalFinal),
        }));

        // Estado de cuenta: documentos con saldo (mismo cálculo que Cuentas por cobrar y el portal del cliente: manda el saldo
        // de la cuenta por cobrar, que ya descuenta abonos, retenciones y notas) y sus últimos pagos
        const hoy = hoyCaracas();
        const abiertas = await ventasDelCliente(cliente.id, { where: { statusDespacho: { [Op.ne]: 'Cancelado' }, statusPago: { [Op.ne]: 'Pagado' } } });
        const abiertasIds = abiertas.map((v) => v.id);
        const notasRows = abiertasIds.length
            ? await sequelize.query(
                `SELECT id, "ventaId", tipo, "numeroDocumento", fecha, "abonoId", "afectaCxc", "totalFinal"::float AS "totalFinal", moneda, "tasaCambio"::float AS "tasaCambio"
                 FROM "NotasFiscales"
                 WHERE "ventaId" IN (:ids) AND tipo IN ('CREDITO', 'DEBITO') AND origen = 'VENTA' AND estado = 'EMITIDA'`,
                { replacements: { ids: abiertasIds }, type: sequelize.QueryTypes.SELECT }
            )
            : [];
        const notasPorVenta = new Map();
        for (const n of notasRows) {
            if (!notasPorVenta.has(n.ventaId)) notasPorVenta.set(n.ventaId, []);
            notasPorVenta.get(n.ventaId).push(n);
        }
        const pendientes = abiertas
            .map((v) => {
                const cobro = estadoCobro(v, hoy);
                const notasVenta = notasPorVenta.get(v.id) || [];
                const notasNoAfectan = new Set(notasVenta.filter((n) => n.tipo === 'CREDITO' && n.afectaCxc === false).map((n) => n.abonoId).filter(Boolean));
                const notasPorAbono = new Map(notasVenta.filter((n) => n.tipo === 'CREDITO' && n.abonoId && n.afectaCxc !== false).map((n) => [n.abonoId, n]));
                const notasCredito = (v.abonos || [])
                    .filter((a) => !notasNoAfectan.has(a.id) && (notasPorAbono.has(a.id) || String(a.metodoPago || '').toLowerCase() === 'nota de crédito'))
                    .map((a) => {
                        const nf = notasPorAbono.get(a.id);
                        return {
                            numero: nf?.numeroDocumento || a.referencia || 'N/C',
                            fecha: nf?.fecha || a.fechaPago,
                            montoUsd: Number(a.montoUsd) || 0,
                        };
                    });
                const notasDebito = notasVenta
                    .filter((n) => n.tipo === 'DEBITO')
                    .map((n) => ({
                        numero: n.numeroDocumento,
                        fecha: n.fecha,
                        montoUsd: n.moneda === 'BS' ? Number(n.totalFinal) / (Number(n.tasaCambio) || 1) : Number(n.totalFinal),
                    }));
                return { id: v.id, numero: v.numeroDocumento, fecha: v.createdAt, tipoDocumento: v.tipoDocumento, total: v.moneda === 'BS' ? Number(v.totalFinal) / (Number(v.tasaCambio) || 1) : Number(v.totalFinal), saldo: cobro.saldo, vence: cobro.vence, estado: cobro.clave, etiqueta: cobro.etiqueta, notasCredito, notasDebito };
            })
            .filter((p) => p.saldo > 0);
        // Cuentas por cobrar MANUALES del cliente (deudas o facturas del sistema anterior cargadas a mano en Cuentas por cobrar):
        // también son deuda, igual que en el libro de cobranza. Antes el estado de cuenta las dejaba fuera.
        const manuales = await sequelize.query(
            'SELECT id, concepto, fecha, vence, "montoUsd"::float AS "montoUsd", abonos FROM "CuentasManuales" WHERE "clienteId" = :id',
            { replacements: { id: cliente.id }, type: sequelize.QueryTypes.SELECT }
        ).catch(() => []);
        for (const m of manuales) {
            const abonado = (Array.isArray(m.abonos) ? m.abonos : []).reduce((a, x) => a + (Number(x.monto) || 0), 0);
            const saldo = Math.round((Number(m.montoUsd) - abonado) * 100) / 100;
            if (!(saldo > 0.005)) continue;
            const vence = m.vence ? String(m.vence instanceof Date ? m.vence.toISOString() : m.vence).slice(0, 10) : null;
            const vencida = Boolean(vence) && vence < hoy;
            pendientes.push({
                id: `m${m.id}`, manual: true, numero: m.concepto, fecha: m.fecha, tipoDocumento: 'MANUAL', total: Number(m.montoUsd), saldo, vence,
                estado: vencida ? 'vencido' : 'pendiente', etiqueta: vencida ? 'Vencida' : vence ? 'Por vencer' : 'Pendiente de pago',
            });
        }
        pendientes.sort((a, b) => (a.vence || '9999').localeCompare(b.vence || '9999'));
        const deudaPendiente = Number(pendientes.reduce((a, p) => a + p.saldo, 0).toFixed(2));
        const pagos = await sequelize.query(
            `SELECT a."id", a."fechaPago" AS fecha, a."metodoPago" AS metodo, a."referencia", a."montoUsd"::float AS "montoUsd", a."montoVes"::float AS "montoVes",
                    v."id" AS "ventaId", v."numeroDocumento" AS documento
             FROM "Abonos" a JOIN "Ventas" v ON v."id" = a."ventaId"
             WHERE v."clienteId" = :id
               AND COALESCE(a."metodoPago", '') <> 'Nota de crédito'
               ${pagosDesde ? 'AND a."fechaPago" >= :pagosDesde' : ''}
             ORDER BY a."fechaPago" DESC, a."id" DESC LIMIT 15`,
            { replacements: { id: cliente.id, ...(pagosDesde ? { pagosDesde } : {}) }, type: sequelize.QueryTypes.SELECT }
        );

        const credito = await creditoDeCliente(cliente);
        return NextResponse.json({ ...json, pedidos, resumen: { ...totales, deudaPendiente }, estadoCuenta: { pendientes, pagos, total: deudaPendiente }, credito }, { status: 200 });
    } catch (error) {
        console.error('Error al obtener cliente:', error.message);
        return NextResponse.json({ error: 'Error interno del servidor' }, { status: 500 });
    }
}

// PUT: Actualizar un cliente existente
export async function PUT(req, { params }) {
    const acceso = await requerirStaff();
    if (acceso.error) return acceso.error;
    const rol = rolDe(acceso.sesion);
    try {
        const { id } = await params;
        // Solo se guardan los campos permitidos (el crédito, únicamente si quien edita es administrador).
        // Un vendedor solo puede completar los datos de contacto del cliente (teléfono, correo y dirección) al hacerle una factura.
        let cuerpo = await req.json();
        if (rol === 'vendedor') {
            const { telefono, email, direccion } = cuerpo || {};
            cuerpo = Object.fromEntries(Object.entries({ telefono, email, direccion }).filter(([, v]) => v !== undefined));
            if (!Object.keys(cuerpo).length) return NextResponse.json({ error: 'Tu rol no permite esta acción' }, { status: 403 });
        }
        const { cambios, error: errorCampo } = filtrarCambiosCliente(cuerpo, { esAdmin: rol === 'admin' });
        if (errorCampo) return NextResponse.json({ error: errorCampo }, { status: 400 });

        const cliente = await Cliente.findByPk(id);

        if (!cliente) {
            return NextResponse.json({ error: 'Cliente no encontrado' }, { status: 404 });
        }

        const imagenAnterior = cliente.imagen;
        // Si pasa a ser cliente de un vendedor a comisión, sus facturas con deuda entran de una vez a la hoja de ese vendedor (todo o nada)
        const nuevoDueno = cambios.vendedorComisionId ? Number(cambios.vendedorComisionId) : null;
        let comisionesAsociadas = null;
        if (nuevoDueno && nuevoDueno !== Number(cliente.vendedorComisionId)) {
            const t = await sequelize.transaction();
            try {
                await cliente.update(cambios, { transaction: t });
                comisionesAsociadas = await asociarCuentasPendientesDelCliente({ clienteId: cliente.id, transaction: t });
                await t.commit();
            } catch (e) { if (!t.finished) await t.rollback(); throw e; }
        } else {
            await cliente.update(cambios);
        }
        await borrarSiReemplazado(imagenAnterior, cambios.imagen);
        await emitirRealtime('clientes:cambio', { motivo: 'editado', clienteId: cliente.id });

        return NextResponse.json({ message: 'Cliente actualizado exitosamente', cliente, comisionesAsociadas }, { status: 200 });
    } catch (error) {
        console.error("Error al actualizar cliente:", error);
        
        if (error.name === 'SequelizeUniqueConstraintError') {
            return NextResponse.json({ error: 'La identificación o el correo ingresado ya pertenece a otro cliente' }, { status: 409 });
        }
        if (error.name === 'SequelizeValidationError') {
            const mensajes = error.errors.map(e => e.message).join(', ');
            return NextResponse.json({ error: mensajes }, { status: 400 });
        }

        return NextResponse.json({ error: 'Error interno del servidor' }, { status: 500 });
    }
}

// DELETE: Eliminar un cliente
export async function DELETE(req, { params }) {
    try {
        const { id } = await params;
        const pagosDesdeRaw = new URL(req.url).searchParams.get('pagosDesde') || '';
        const pagosDesde = /^\d{4}-\d{2}-\d{2}$/.test(pagosDesdeRaw) ? pagosDesdeRaw : null;
        const cliente = await Cliente.findByPk(id);

        if (!cliente) {
            return NextResponse.json({ error: 'Cliente no encontrado' }, { status: 404 });
        }

        const imagenCliente = cliente.imagen;
        await cliente.destroy();
        await borrarBlob(imagenCliente);
        await emitirRealtime('clientes:cambio', { motivo: 'eliminado', clienteId: id });

        return NextResponse.json({ message: 'Cliente eliminado exitosamente' }, { status: 200 });
    } catch (error) {
        console.error("Error al eliminar cliente:", error);
        return NextResponse.json({ error: 'Error interno del servidor' }, { status: 500 });
    }
}