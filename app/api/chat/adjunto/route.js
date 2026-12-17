import { NextResponse } from 'next/server';
import { subirBlob } from '@/app/lib/blob';
import { getSesion } from '@/app/api/notificaciones/_lib';

const MAX_BYTES = 8 * 1024 * 1024; // 8 MB
const MIME_PERMITIDOS = new Set([
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/plain',
    'text/csv',
]);

export async function POST(req) {
    try {
        const sesion = await getSesion();
        if (!sesion?.id) {
            return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
        }

        const formData = await req.formData();
        const file = formData.get('file');
        if (!file || typeof file === 'string') {
            return NextResponse.json({ error: 'No se recibió archivo' }, { status: 400 });
        }

        if (file.size > MAX_BYTES) {
            return NextResponse.json({ error: 'El archivo excede el límite de 8 MB' }, { status: 400 });
        }

        const tipo = String(file.type || '').toLowerCase();
        if (!MIME_PERMITIDOS.has(tipo)) {
            return NextResponse.json({ error: 'Formato de archivo no permitido en el chat' }, { status: 400 });
        }

        const nombreOriginal = String(file.name || 'archivo').slice(0, 120);
        const nombreSeguro = nombreOriginal.replace(/[^a-zA-Z0-9._-]/g, '_');
        const pathname = `chat/${Date.now()}-${nombreSeguro}`;

        const blob = await subirBlob(pathname, file, {
            contentType: tipo,
            addRandomSuffix: true,
            cacheControlMaxAge: 60 * 60 * 24 * 365,
        });

        return NextResponse.json({
            url: blob.url,
            nombre: nombreOriginal,
            tipo,
            tamano: file.size,
        });
    } catch (error) {
        console.error('[chat/adjunto POST] Error:', error);
        return NextResponse.json({ error: 'Error subiendo adjunto' }, { status: 500 });
    }
}
