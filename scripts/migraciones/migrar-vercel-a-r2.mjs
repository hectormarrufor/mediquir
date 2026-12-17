import 'dotenv/config';
import { list } from '@vercel/blob';
import { S3Client, PutObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';

const {
    BLOB_READ_WRITE_TOKEN,
    R2_ACCOUNT_ID,
    R2_ACCESS_KEY_ID,
    R2_SECRET_ACCESS_KEY,
    R2_BUCKET_NAME,
} = process.env;

if (!BLOB_READ_WRITE_TOKEN) throw new Error('Falta BLOB_READ_WRITE_TOKEN');
if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET_NAME) {
    throw new Error('Faltan variables de R2 en .env');
}

const s3 = new S3Client({
    region: 'auto',
    endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: {
        accessKeyId: R2_ACCESS_KEY_ID,
        secretAccessKey: R2_SECRET_ACCESS_KEY,
    },
});

const CONCURRENCIA = 15;

async function existeEnR2(key) {
    try {
        await s3.send(new HeadObjectCommand({ Bucket: R2_BUCKET_NAME, Key: key }));
        return true;
    } catch {
        return false;
    }
}

async function migrarUno(blob) {
    const key = blob.pathname;
    if (await existeEnR2(key)) {
        return 'omitido';
    }
    const res = await fetch(blob.url);
    if (!res.ok) throw new Error(`HTTP ${res.status} al descargar ${blob.url}`);
    const buffer = Buffer.from(await res.arrayBuffer());
    const contentType = res.headers.get('content-type') || 'application/octet-stream';

    await s3.send(new PutObjectCommand({
        Bucket: R2_BUCKET_NAME,
        Key: key,
        Body: buffer,
        ContentType: contentType,
        CacheControl: 'public, max-age=31536000, immutable',
    }));
    return 'subido';
}

async function main() {
    let cursor;
    let total = 0;
    let subidos = 0;
    let omitidos = 0;
    let errores = 0;

    console.log(`Iniciando migración de Vercel Blob -> R2 (${R2_BUCKET_NAME})...`);

    do {
        const page = await list({ cursor, limit: 1000, token: BLOB_READ_WRITE_TOKEN });
        const blobs = page.blobs || [];
        total += blobs.length;

        for (let i = 0; i < blobs.length; i += CONCURRENCIA) {
            const lote = blobs.slice(i, i + CONCURRENCIA);
            const resultados = await Promise.allSettled(lote.map(migrarUno));
            for (let j = 0; j < resultados.length; j++) {
                const r = resultados[j];
                if (r.status === 'fulfilled') {
                    if (r.value === 'subido') subidos++;
                    else omitidos++;
                } else {
                    errores++;
                    console.error(`Error en ${lote[j].pathname}:`, r.reason?.message || r.reason);
                }
            }
            process.stdout.write(`\rProcesados: ${subidos + omitidos + errores}/${total} | Subidos: ${subidos} | Ya existían: ${omitidos} | Errores: ${errores}`);
        }

        cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);

    console.log('\nMigración finalizada.');
    console.log({ total, subidos, omitidos, errores });
    if (errores > 0) process.exit(1);
}

main().catch((e) => {
    console.error('Error fatal:', e);
    process.exit(1);
});
