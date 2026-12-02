'use client';

const CLAVE_SONIDO = 'mediquir:chat-sonido';
const MODOS_VALIDOS = new Set(['latido', 'clinica', 'suave', 'campana', 'silencio']);

export const OPCIONES_SONIDO_CHAT = [
    {
        value: 'latido',
        label: 'Monitor médico',
        descripcion: 'Doble pulso clínico limpio tipo ECG (predeterminado)',
    },
    {
        value: 'clinica',
        label: 'Timbre de clínica',
        descripcion: 'Acorde hospitalario suave de tres notas',
    },
    {
        value: 'suave',
        label: 'Tono suave',
        descripcion: 'Dos notas cortas y discretas',
    },
    {
        value: 'campana',
        label: 'Campana',
        descripcion: 'Alerta cristalina de recepción',
    },
    {
        value: 'silencio',
        label: 'Silencio',
        descripcion: 'Sin sonido dentro de la app',
    },
];

let ctxCompartido = null;
let listenersRegistrados = false;
const mensajesSonados = new Map();

function obtenerContexto() {
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!ctxCompartido || ctxCompartido.state === 'closed') {
        ctxCompartido = new AudioCtx();
    }
    return ctxCompartido;
}

export function inicializarAudioChat() {
    if (typeof window === 'undefined' || listenersRegistrados) return;
    listenersRegistrados = true;

    const desbloquear = () => {
        try {
            const ctx = obtenerContexto();
            if (!ctx) return;
            if (ctx.state === 'suspended') {
                ctx.resume().catch(() => {});
            }
        } catch {
            // Ignorar si el navegador restringe el AudioContext antes del gesto
        }
    };

    window.addEventListener('pointerdown', desbloquear, { passive: true });
    window.addEventListener('touchstart', desbloquear, { passive: true });
    window.addEventListener('keydown', desbloquear, { passive: true });
}

export function obtenerPreferenciaSonido() {
    if (typeof window === 'undefined') return 'latido';
    try {
        const guardado = window.localStorage.getItem(CLAVE_SONIDO);
        return MODOS_VALIDOS.has(guardado) ? guardado : 'latido';
    } catch {
        return 'latido';
    }
}

export function guardarPreferenciaSonido(modo) {
    const valido = MODOS_VALIDOS.has(modo) ? modo : 'latido';
    if (typeof window !== 'undefined') {
        try {
            window.localStorage.setItem(CLAVE_SONIDO, valido);
        } catch {
            // Silencioso en modo privado/bloqueado
        }
    }
    return valido;
}

function yaSonoReciente(mensajeId) {
    if (!mensajeId) return false;
    const ahora = Date.now();
    for (const [k, ts] of mensajesSonados.entries()) {
        if (ahora - ts > 5000) mensajesSonados.delete(k);
    }
    const clave = String(mensajeId);
    if (mensajesSonados.has(clave)) return true;
    mensajesSonados.set(clave, ahora);
    return false;
}

// Emite una nota senoidal 100% limpia con ataque y decaimiento suave (sin saturar parlantes móviles)
function notaLimpia(ctx, { freq, start, dur, vol = 0.11 }) {
    const t0 = ctx.currentTime + 0.01 + start;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(vol, t0 + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.015);
}

// Monitor médico (doble pulso limpio tipo ECG: B5 -> E6)
function tocarMonitorMedico(ctx) {
    notaLimpia(ctx, { freq: 987.77, start: 0, dur: 0.085, vol: 0.12 });
    notaLimpia(ctx, { freq: 1318.51, start: 0.155, dur: 0.145, vol: 0.13 });

    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
            navigator.vibrate([65, 55, 65]);
        } catch {
            // Ignorar si no está permitido
        }
    }
}

// Timbre de clínica (acorde cálido ascendente C5 -> E5 -> G5)
function tocarTimbreClinica(ctx) {
    notaLimpia(ctx, { freq: 523.25, start: 0, dur: 0.19, vol: 0.10 });
    notaLimpia(ctx, { freq: 659.25, start: 0.12, dur: 0.21, vol: 0.11 });
    notaLimpia(ctx, { freq: 783.99, start: 0.24, dur: 0.32, vol: 0.12 });
}

function tocarSuave(ctx) {
    const t0 = ctx.currentTime + 0.01;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, t0);
    osc.frequency.exponentialRampToValueAtTime(880, t0 + 0.09);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(0.08, t0 + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.18);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + 0.19);
}

function tocarCampana(ctx) {
    notaLimpia(ctx, { freq: 1046.5, start: 0, dur: 0.24, vol: 0.10 });
    notaLimpia(ctx, { freq: 1318.51, start: 0.11, dur: 0.34, vol: 0.11 });
}

export async function reproducirSonidoChat({ modo, mensajeId, forzar = false } = {}) {
    const modoEfectivo = MODOS_VALIDOS.has(modo) ? modo : obtenerPreferenciaSonido();
    if (modoEfectivo === 'silencio') return false;
    if (!forzar && yaSonoReciente(mensajeId)) return false;

    try {
        const ctx = obtenerContexto();
        if (!ctx) return false;
        if (ctx.state === 'suspended') {
            await ctx.resume();
        }
        if (ctx.state !== 'running') return false;

        if (modoEfectivo === 'clinica') tocarTimbreClinica(ctx);
        else if (modoEfectivo === 'suave') tocarSuave(ctx);
        else if (modoEfectivo === 'campana') tocarCampana(ctx);
        else tocarMonitorMedico(ctx);

        return true;
    } catch {
        return false;
    }
}
