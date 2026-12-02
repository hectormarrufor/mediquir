import Pusher from 'pusher';

export const CANAL_OPERACION = 'mediquir-operacion';

const globalForRealtime = globalThis;

export function obtenerPusher() {
    const appId = process.env.PUSHER_APP_ID?.trim();
    const key = (process.env.NEXT_PUBLIC_PUSHER_KEY || process.env.PUSHER_KEY)?.trim();
    const secret = process.env.PUSHER_SECRET?.trim();
    const cluster = (process.env.NEXT_PUBLIC_PUSHER_CLUSTER || process.env.PUSHER_CLUSTER || 'us2').trim();

    if (!appId || !key || !secret) return null;

    if (!globalForRealtime.__mediquirPusher) {
        globalForRealtime.__mediquirPusher = new Pusher({
            appId,
            key,
            secret,
            cluster,
            useTLS: true,
        });
    }
    return globalForRealtime.__mediquirPusher;
}

// Emite un evento a una lista arbitraria de canales privados/presencia en bloques de hasta 100.
// Nunca lanza error ni bloquea la operación principal.
export async function emitirACanales(canales, evento, payload = {}) {
    try {
        const pusher = obtenerPusher();
        if (!pusher) return false;
        const lista = [...new Set((canales || []).map((c) => String(c || '').trim()).filter(Boolean))];
        if (!lista.length) return false;

        const cuerpo = { ts: Date.now(), ...payload };
        const promesas = [];
        for (let i = 0; i < lista.length; i += 100) {
            promesas.push(pusher.trigger(lista.slice(i, i + 100), evento, cuerpo));
        }
        const limite = new Promise((resolve) => setTimeout(resolve, 1500));
        await Promise.race([Promise.allSettled(promesas), limite]);
        return true;
    } catch (err) {
        console.error(`[realtime] Error emitiendo ${evento} en canales:`, err?.message || err);
        return false;
    }
}

// Emite un evento silencioso para que el personal conectado reconsulte sin mostrar notificación push.
// Nunca lanza error ni bloquea la operación principal.
export async function emitirRealtime(evento, payload = {}) {
    return emitirACanales([CANAL_OPERACION], evento, payload);
}
