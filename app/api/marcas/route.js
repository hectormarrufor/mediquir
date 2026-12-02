import { NextResponse } from 'next/server';
import { Marca } from '@/models'; // Ajusta la ruta de importación si es necesario
import { requerirStaff } from '@/app/api/inventario/_lib';
import { emitirRealtime } from '@/app/api/_lib/realtime';

const TTL_MARCAS_MS = 5 * 60_000;
let cacheMarcas = { t: 0, datos: null };

// GET: Listar todas las marcas para el Select
export async function GET() {
    try {
        if (cacheMarcas.datos && Date.now() - cacheMarcas.t < TTL_MARCAS_MS) {
            return NextResponse.json(cacheMarcas.datos, { status: 200 });
        }
        const marcas = await Marca.findAll({
            order: [['nombre', 'ASC']]
        });
        cacheMarcas = { t: Date.now(), datos: marcas };
        return NextResponse.json(marcas, { status: 200 });
    } catch (error) {
        console.error("Error al obtener marcas:", error);
        return NextResponse.json({ error: 'Error interno del servidor' }, { status: 500 });
    }
}

// POST: Crear una marca al vuelo si no existe
export async function POST(req) {
    // Antes esta ruta no validaba sesión: cualquiera podía modificar datos.
    const { error: sinAcceso } = await requerirStaff();
    if (sinAcceso) return sinAcceso;

    try {
        const { nombre, imagen } = await req.json();

        if (!nombre || nombre.trim() === '') {
            return NextResponse.json({ error: 'El nombre de la marca es obligatorio' }, { status: 400 });
        }

        // findOrCreate busca la marca; si no existe, la crea. Así evitamos errores de unicidad.
        const [marca, created] = await Marca.findOrCreate({
            where: { nombre: nombre.trim().toUpperCase() },
            defaults: { imagen: imagen || null } // Guardamos la imagen si es nueva
        });
        cacheMarcas = { t: 0, datos: null };
        if (created) await emitirRealtime('inventario:cambio', { motivo: 'marca_creada' });

        return NextResponse.json(marca, { status: created ? 201 : 200 });
    } catch (error) {
        console.error("Error al crear marca:", error);
        return NextResponse.json({ error: 'Error interno del servidor' }, { status: 500 });
    }
}