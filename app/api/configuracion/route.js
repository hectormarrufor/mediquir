import { NextResponse } from 'next/server';
import db from '@/models';

const CLAVE_NAVIDAD = 'modoNavidad';

export async function GET() {
    try {
        await db.ConfiguracionSistema.sync();
        const row = await db.ConfiguracionSistema.findOne({ where: { clave: CLAVE_NAVIDAD } });
        return NextResponse.json({
            modoNavidad: row ? row.valor === 'true' : false,
        });
    } catch (error) {
        console.error('Error al obtener configuración del sistema:', error);
        return NextResponse.json({ modoNavidad: false });
    }
}

export async function PUT(request) {
    try {
        await db.ConfiguracionSistema.sync();
        const body = await request.json();
        const modoNavidad = Boolean(body?.modoNavidad);

        const [row, created] = await db.ConfiguracionSistema.findOrCreate({
            where: { clave: CLAVE_NAVIDAD },
            defaults: { valor: String(modoNavidad) },
        });

        if (!created) {
            row.valor = String(modoNavidad);
            await row.save();
        }

        return NextResponse.json({ modoNavidad });
    } catch (error) {
        console.error('Error al guardar configuración del sistema:', error);
        return NextResponse.json(
            { error: 'No se pudo guardar la configuración del sistema' },
            { status: 500 }
        );
    }
}
