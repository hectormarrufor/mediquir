import { NextResponse } from 'next/server';
import { Presupuesto, Cliente, Producto, Marca } from '@/models';
import { requerirStaff } from '../../inventario/_lib';
import { numeroDe } from '../_lib';
import { armarPresupuesto } from '../_armar';
import { emitirRealtime } from '@/app/api/_lib/realtime';

const idDe = (id) => {
    const n = Number(String(id).replace(/^P-/i, ''));
    return Number.isInteger(n) && n >= 1 ? n : null;
};

export async function GET(request, { params }) {
    const acceso = await requerirStaff();
    if (acceso.error) return acceso.error;
    try {
        const { id } = await params;
        // Un enlace mal copiado ("P-000012" o texto) daba error 500: el id es un número
        const n = Number(String(id).replace(/^P-/i, ''));
        if (!Number.isInteger(n) || n < 1) return NextResponse.json({ error: 'No encontrado' }, { status: 404 });
        const presupuesto = await Presupuesto.findByPk(n, {
            include: [{ model: Cliente, as: 'cliente', attributes: ['id', 'nombre', 'identificacion', 'direccion', 'telefono'] }],
        });
        if (!presupuesto) return NextResponse.json({ error: 'No encontrado' }, { status: 404 });
        const json = presupuesto.toJSON();
        // Renglones guardados sin marca (presupuestos viejos): se completa con la marca actual del producto
        const sinMarca = (json.renglones || []).filter((r) => r.productoId && !String(r.marca || '').trim());
        if (sinMarca.length) {
            const productos = await Producto.findAll({ where: { id: [...new Set(sinMarca.map((r) => r.productoId))] }, attributes: ['id'], include: [{ model: Marca, as: 'marca', attributes: ['nombre'] }] });
            const marcas = new Map(productos.map((p) => [p.id, p.marca?.nombre]));
            json.renglones = json.renglones.map((r) => (r.productoId && !String(r.marca || '').trim() && marcas.get(r.productoId) ? { ...r, marca: marcas.get(r.productoId) } : r));
        }
        return NextResponse.json({ ...json, numero: numeroDe(presupuesto.id) });
    } catch (error) {
        console.error('Presupuesto (ver):', error);
        return NextResponse.json({ error: 'No se pudo cargar el presupuesto' }, { status: 500 });
    }
}

// Modificar un presupuesto ya guardado: mismo número, se recalculan los totales en el servidor
export async function PUT(request, { params }) {
    const acceso = await requerirStaff();
    if (acceso.error) return acceso.error;
    try {
        const n = idDe((await params).id);
        const presupuesto = n && await Presupuesto.findByPk(n);
        if (!presupuesto) return NextResponse.json({ error: 'No encontrado' }, { status: 404 });
        const { error, datos } = await armarPresupuesto(await request.json());
        if (error) return NextResponse.json({ error }, { status: 400 });
        await presupuesto.update(datos);
        await emitirRealtime('presupuestos:cambio', { motivo: 'editado', presupuestoId: presupuesto.id });
        return NextResponse.json({ ...presupuesto.toJSON(), numero: numeroDe(presupuesto.id) });
    } catch (error) {
        console.error('Presupuesto (modificar):', error);
        return NextResponse.json({ error: 'No se pudo modificar el presupuesto' }, { status: 500 });
    }
}
