import { NextResponse } from 'next/server';
import db from '@/models';
import { requerirNoVendedor } from '../../../_lib/acceso';
import { emitirRealtime } from '@/app/api/_lib/realtime';

export const dynamic = 'force-dynamic';
const { MovimientoFinanciero, CategoriaFinanciera, FacturaCompra, sequelize } = db;

class ErrorCategoria extends Error {
    constructor(mensaje, status = 400) { super(mensaje); this.status = status; }
}

// Cambia la categoría de un movimiento de caja ya registrado (por ejemplo, desde el Balance).
// Si el gasto viene de una factura de compra de tipo gasto, también actualiza la categoría del documento.
// Una compra de mercancía se puede reclasificar si en realidad fue un flete o un servicio: su inventario no se toca.
export async function PATCH(request, { params }) {
    const acceso = await requerirNoVendedor();
    if (acceso.error) return acceso.error;
    const t = await sequelize.transaction();
    try {
        const { id } = await params;
        const body = await request.json().catch(() => ({}));
        const movimientoId = Number(id);
        const categoriaId = Number(body?.categoriaId);
        if (!Number.isInteger(movimientoId) || movimientoId <= 0) throw new ErrorCategoria('Movimiento inválido', 400);
        if (!Number.isInteger(categoriaId) || categoriaId <= 0) throw new ErrorCategoria('Elige una categoría válida', 400);

        const movimiento = await MovimientoFinanciero.findByPk(movimientoId, { transaction: t, lock: t.LOCK.UPDATE });
        if (!movimiento) throw new ErrorCategoria('Ese movimiento ya no existe', 404);

        const categoria = await CategoriaFinanciera.findByPk(categoriaId, { transaction: t });
        if (!categoria) throw new ErrorCategoria('Esa categoría ya no existe', 404);
        if (categoria.tipo !== movimiento.tipo) {
            throw new ErrorCategoria(`La categoría "${categoria.nombre}" es de ${categoria.tipo === 'INGRESO' ? 'ingresos' : 'gastos'}`, 400);
        }

        let factura = null;
        if (movimiento.facturaCompraId) {
            factura = await FacturaCompra.findByPk(movimiento.facturaCompraId, { transaction: t, lock: t.LOCK.UPDATE });
        }

        await movimiento.update({ categoriaId }, { transaction: t });
        // En una factura registrada como gasto, la ficha de la compra muestra la misma categoría.
        // En una compra de mercancía el documento queda como está (su inventario y costo no se tocan).
        if (factura && factura.esGasto === true) {
            await factura.update({ categoriaGastoId: categoriaId }, { transaction: t });
        }
        await t.commit();

        await emitirRealtime('cxc:cambio', { motivo: 'movimiento_financiero' });
        return NextResponse.json({
            ok: true,
            id: movimiento.id,
            categoriaId: categoria.id,
            categoria: categoria.nombre,
            facturaCompraId: movimiento.facturaCompraId || null,
        }, { status: 200 });
    } catch (error) {
        if (!t.finished) await t.rollback();
        if (error instanceof ErrorCategoria) return NextResponse.json({ error: error.message }, { status: error.status });
        console.error('Error al recategorizar movimiento:', error);
        return NextResponse.json({ error: 'No se pudo cambiar la categoría' }, { status: 500 });
    }
}
