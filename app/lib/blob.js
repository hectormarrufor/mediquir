import {
    S3Client,
    PutObjectCommand,
    DeleteObjectsCommand,
    ListObjectsV2Command,
} from '@aws-sdk/client-s3';
import crypto from 'node:crypto';

let _s3;
function getS3() {
    if (!_s3) {
        const accountId = process.env.R2_ACCOUNT_ID;
        const accessKeyId = process.env.R2_ACCESS_KEY_ID;
        const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
        if (!accountId || !accessKeyId || !secretAccessKey) {
            throw new Error('Faltan credenciales de Cloudflare R2 (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY)');
        }
        _s3 = new S3Client({
            region: 'auto',
            endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
            credentials: { accessKeyId, secretAccessKey },
        });
    }
    return _s3;
}

const getBucket = () => {
    const bucket = process.env.R2_BUCKET_NAME;
    if (!bucket) throw new Error('Falta R2_BUCKET_NAME');
    return bucket;
};

const getBaseUrl = () => (process.env.NEXT_PUBLIC_BLOB_BASE_URL || '').replace(/\/+$/, '');

// Extrae la clave (pathname) en R2 desde una URL completa o una ruta relativa.
export function extraerKeyBlob(ref) {
    if (typeof ref !== 'string') return '';
    const limpio = ref.trim();
    if (!limpio) return '';
    if (/^https?:\/\//i.test(limpio)) {
        try {
            return decodeURIComponent(new URL(limpio).pathname).replace(/^\/+/, '');
        } catch {
            return '';
        }
    }
    return limpio.replace(/^\/+/, '');
}

function agregarSufijoAleatorio(pathname) {
    const sufijo = crypto.randomBytes(6).toString('hex');
    const idx = pathname.lastIndexOf('.');
    if (idx <= pathname.lastIndexOf('/')) return `${pathname}-${sufijo}`;
    return `${pathname.slice(0, idx)}-${sufijo}${pathname.slice(idx)}`;
}

async function aBuffer(body) {
    if (Buffer.isBuffer(body)) return body;
    if (body instanceof Uint8Array) return Buffer.from(body);
    if (typeof body === 'string') return Buffer.from(body);
    if (typeof body?.arrayBuffer === 'function') {
        return Buffer.from(await body.arrayBuffer());
    }
    // ReadableStream (ej. request.body en Next.js)
    const chunks = [];
    for await (const chunk of body) {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    }
    return Buffer.concat(chunks);
}

/**
 * Sube un archivo a Cloudflare R2 y retorna `{ url, pathname }`.
 */
export async function subirBlob(pathname, body, opciones = {}) {
    const {
        contentType,
        cacheControlMaxAge = 60 * 60 * 24 * 365,
        addRandomSuffix = false,
    } = opciones;

    const keyLimpia = String(pathname || '').replace(/^\/+/, '');
    const key = addRandomSuffix ? agregarSufijoAleatorio(keyLimpia) : keyLimpia;
    const buffer = await aBuffer(body);

    await getS3().send(new PutObjectCommand({
        Bucket: getBucket(),
        Key: key,
        Body: buffer,
        ...(contentType ? { ContentType: contentType } : {}),
        CacheControl: `public, max-age=${cacheControlMaxAge}, immutable`,
    }));

    const base = getBaseUrl();
    return {
        url: base ? `${base}/${key}` : `/${key}`,
        pathname: key,
    };
}

/**
 * Lista objetos en Cloudflare R2 con formato compatible con el usado en cron/ventas.
 */
export async function listarBlob({ prefix, cursor, limit = 1000 } = {}) {
    const res = await getS3().send(new ListObjectsV2Command({
        Bucket: getBucket(),
        ...(prefix ? { Prefix: String(prefix).replace(/^\/+/, '') } : {}),
        ...(cursor ? { ContinuationToken: cursor } : {}),
        MaxKeys: limit,
    }));

    const base = getBaseUrl();
    const blobs = (res.Contents || []).map((obj) => ({
        pathname: obj.Key,
        url: base ? `${base}/${obj.Key}` : `/${obj.Key}`,
        uploadedAt: obj.LastModified,
        size: obj.Size,
    }));

    return {
        blobs,
        hasMore: Boolean(res.IsTruncated),
        cursor: res.NextContinuationToken,
    };
}

// Borrado de archivos del Blob al reemplazar o eliminar un registro. Nunca lanza: un archivo huérfano
// en el Blob es preferible a que falle el guardado. Acepta el nombre guardado en la BD o la URL completa.
export async function borrarBlob(...refs) {
    const keys = [...new Set(refs.flat().map(extraerKeyBlob).filter(Boolean))];
    if (!keys.length) return;
    try {
        const s3 = getS3();
        const bucket = getBucket();
        for (let i = 0; i < keys.length; i += 1000) {
            const lote = keys.slice(i, i + 1000).map((Key) => ({ Key }));
            await s3.send(new DeleteObjectsCommand({
                Bucket: bucket,
                Delete: { Objects: lote, Quiet: true },
            }));
        }
    } catch (e) {
        console.warn('No se pudo borrar del Blob (R2):', e.message);
    }
}

// Borra `anterior` solo si fue reemplazado por otro archivo distinto.
export const borrarSiReemplazado = (anterior, nuevo) => (nuevo && anterior && anterior !== nuevo ? borrarBlob(anterior) : undefined);
