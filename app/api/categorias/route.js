import { NextResponse } from 'next/server';
import { Categoria } from '@/models';
import { requerirStaff } from '@/app/api/inventario/_lib';
import { nombreRepetido } from '@/app/api/_lib/nombreRepetido';
import { emitirRealtime } from '@/app/api/_lib/realtime';

const TTL_CATEGORIAS_MS = 5 * 60_000;
let cacheCategorias = { t: 0, datos: null };

// GET: Obtener todas las categorías
export async function GET() {
    try {
        if (cacheCategorias.datos && Date.now() - cacheCategorias.t < TTL_CATEGORIAS_MS) {
            return NextResponse.json(cacheCategorias.datos, { status: 200 });
        }
        const categorias = await Categoria.findAll({ order: [['nombre', 'ASC']] });
        cacheCategorias = { t: Date.now(), datos: categorias };
        return NextResponse.json(categorias, { status: 200 });
    } catch (error) {
        return NextResponse.json({ error: 'Error al obtener categorías' }, { status: 500 });
    }
}

// POST: Crear una nueva categoría
export async function POST(req) {
    // Antes esta ruta no validaba sesión: cualquiera podía modificar datos.
    const { error: sinAcceso } = await requerirStaff();
    if (sinAcceso) return sinAcceso;

    try {
        const body = await req.json();
        
        if (!body.nombre || body.nombre.trim() === '') {
            return NextResponse.json({ error: 'El nombre de la categoría es obligatorio' }, { status: 400 });
        }

        const otra = await nombreRepetido(Categoria, body.nombre);
        if (otra) return NextResponse.json({ error: `Ya existe la categoría "${otra.nombre}"` }, { status: 409 });

        const nuevaCategoria = await Categoria.create({
            nombre: body.nombre.trim().replace(/\s+/g, ' '),
            descripcion: body.descripcion || null
        });
        cacheCategorias = { t: 0, datos: null };
        await emitirRealtime('inventario:cambio', { motivo: 'categoria_creada' });

        return NextResponse.json(nuevaCategoria, { status: 201 });
    } catch (error) {
        console.error("Error al crear categoría:", error);
        if (error.name === 'SequelizeUniqueConstraintError') {
            return NextResponse.json({ error: 'Ya existe una categoría con ese nombre' }, { status: 409 });
        }
        return NextResponse.json({ error: 'Error interno del servidor' }, { status: 500 });
    }
}