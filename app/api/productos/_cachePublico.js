// Caché en memoria del catálogo público de /api/productos (TTL 30 s).
// Separado de route.js porque Next.js App Router no permite exportar helpers personalizados desde route.js.

const TTL_PUBLICO_MS = 30_000;
let cachePublico = { t: 0, datos: null };

export function getCachePublico() {
    if (cachePublico.datos && Date.now() - cachePublico.t < TTL_PUBLICO_MS) {
        return cachePublico.datos;
    }
    return null;
}

export function setCachePublico(datos) {
    cachePublico = { t: Date.now(), datos };
}

export function invalidarCacheCatalogoPublico() {
    cachePublico = { t: 0, datos: null };
}
