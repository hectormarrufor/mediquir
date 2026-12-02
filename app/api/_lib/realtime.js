import Pusher from 'pusher';

export const CANAL_OPERACION = 'mediquir-operacion';

const globalForRealtime = globalThis;

function obtenerPusher() {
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

// Emite un evento silencioso para que el personal conectado reconsulte sin mostrar notificación push.
// Nunca lanza error ni bloquea la operación principal.
export async function emitirRealtime(evento, payload = {}) {
    try {
        const pusher = obtenerPusher();
        if (!pusher) return false;
        const envio = pusher.trigger(CANAL_OPERACION, evento, { ts: Date.now(), ...payload });
        const limite = new Promise((resolve) => setTimeout(resolve, 1500));
        await Promise.race([envio, limite]);
        return true;
    } catch (err) {
        console.error(`[realtime] Error emitiendo ${evento}:`, err?.message || err);
        return false;
    }
}
