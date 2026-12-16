import { NextResponse } from 'next/server';
import { requerirNoVendedor } from '../../../_lib/acceso';
import { actualizarCuentaDestino, crearCuentaDestino, listarCuentasDestino } from '../../../_lib/cuentasDestino';

export const dynamic = 'force-dynamic';

export async function GET(request) {
    const acceso = await requerirNoVendedor();
    if (acceso.error) return acceso.error;
    try {
        const todas = new URL(request.url).searchParams.get('todas') === '1';
        const cuentas = await listarCuentasDestino({ incluirInactivas: todas });
        return NextResponse.json({ cuentas });
    } catch (error) {
        console.error('Listar cuentas destino:', error);
        return NextResponse.json({ error: 'No se pudieron cargar las cuentas destino' }, { status: 500 });
    }
}

export async function POST(request) {
    const acceso = await requerirNoVendedor();
    if (acceso.error) return acceso.error;
    try {
        const b = await request.json();
        const cuenta = await crearCuentaDestino(b || {});
        return NextResponse.json({ ok: true, cuenta }, { status: 201 });
    } catch (error) {
        if (error?.status) return NextResponse.json({ error: error.message }, { status: error.status });
        console.error('Crear cuenta destino:', error);
        return NextResponse.json({ error: 'No se pudo crear la cuenta destino' }, { status: 500 });
    }
}

export async function PATCH(request) {
    const acceso = await requerirNoVendedor();
    if (acceso.error) return acceso.error;
    try {
        const b = await request.json();
        const { id, ...campos } = b || {};
        const cuenta = await actualizarCuentaDestino(id, campos);
        return NextResponse.json({ ok: true, cuenta });
    } catch (error) {
        if (error?.status) return NextResponse.json({ error: error.message }, { status: error.status });
        console.error('Actualizar cuenta destino:', error);
        return NextResponse.json({ error: 'No se pudo actualizar la cuenta destino' }, { status: 500 });
    }
}
