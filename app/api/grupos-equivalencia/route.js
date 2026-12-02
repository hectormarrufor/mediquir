import { NextResponse } from 'next/server';
import { GrupoEquivalencia, Categoria } from '@/models'; 
import { requerirStaff } from '@/app/api/inventario/_lib';
import { nombreRepetido } from '@/app/api/_lib/nombreRepetido';
import { emitirRealtime } from '@/app/api/_lib/realtime';

// GET: Listar todos los grupos con su categoría
export async function GET() {
    try {
        const grupos = await GrupoEquivalencia.findAll({
            include: [{ model: Categoria, as: 'categoria', attributes: ['id', 'nombre'] }],
            order: [['nombre', 'ASC']]
        });
        return NextResponse.json(grupos, { status: 200 });
    } catch (error) {
        console.error("Error al obtener grupos de equivalencia:", error);
        return NextResponse.json({ error: 'Error interno del servidor' }, { status: 500 });
    }
}

// POST: Crear un nuevo grupo con imagen y categoría
export async function POST(req) {
    // Antes esta ruta no validaba sesión: cualquiera podía modificar datos.
    const { error: sinAcceso } = await requerirStaff();
    if (sinAcceso) return sinAcceso;

    try {
        const { nombre, stockMinimoGlobal, categoriaId, imagen } = await req.json();
        
        if (!nombre || nombre.trim() === '') {
            return NextResponse.json({ error: 'El nombre del grupo es obligatorio' }, { status: 400 });
        }
        if (!categoriaId) {
            return NextResponse.json({ error: 'Debe heredar una categoría válida' }, { status: 400 });
        }

        const otro = await nombreRepetido(GrupoEquivalencia, nombre);
        if (otro) return NextResponse.json({ error: `Ya existe el grupo "${otro.nombre}"` }, { status: 409 });

        const nuevoGrupo = await GrupoEquivalencia.create({
            nombre: nombre.trim().replace(/\s+/g, ' '),
            stockMinimoGlobal: stockMinimoGlobal ? parseInt(stockMinimoGlobal) : 0,
            categoriaId: parseInt(categoriaId),
            imagen: imagen || null // Guardamos la url de la imagen si existe
        });

        await emitirRealtime('inventario:cambio', { motivo: 'grupo_creado' });

        return NextResponse.json(nuevoGrupo, { status: 201 });
    } catch (error) {
        console.error("Error al crear grupo de equivalencia:", error);
        return NextResponse.json({ error: error.message || 'Error interno del servidor' }, { status: 500 });
    }
}