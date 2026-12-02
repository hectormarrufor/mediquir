'use client';

const CLAVE_SONIDO = 'mediquir:chat-sonido';
const MODOS_VALIDOS = new Set(['zumbido', 'suave', 'campana', 'silencio']);

export const OPCIONES_SONIDO_CHAT = [
    {
        value: 'zumbido',
        label: 'Zumbido MSN',
        descripcion: 'Clásico zumbido vibrante de MSN Messenger',
    },
    {
        value: 'suave',
        label: 'Tono suave',
        descripcion: 'Dos notas cortas y discretas',
    },
    {
        value: 'campana',
        label: 'Campana',
        descripcion: 'Alerta metálica clara',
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
    if (typeof window === 'undefined') return 'zumbido';
    try {
        const guardado = window.localStorage.getItem(CLAVE_SONIDO);
        return MODOS_VALIDOS.has(guardado) ? guardado : 'zumbido';
    } catch {
        return 'zumbido';
    }
}

export function guardarPreferenciaSonido(modo) {
    const valido = MODOS_VALIDOS.has(modo) ? modo : 'zumbido';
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

function tocarZumbidoMsn(ctx) {
    const t0 = ctx.currentTime + 0.01;
    const offsets = [0, 0.21, 0.42];

    // Buffer corto de ruido blanco reutilizado para el golpe seco de las 3 ráfagas
    const sampleRate = ctx.sampleRate;
    const largoRuido = Math.floor(sampleRate * 0.14);
    const bufferRuido = ctx.createBuffer(1, largoRuido, sampleRate);
    const datos = bufferRuido.getChannelData(0);
    for (let i = 0; i < largoRuido; i += 1) {
        datos[i] = Math.random() * 2 - 1;
    }

    offsets.forEach((offset) => {
        const inicio = t0 + offset;
        const dur = 0.145;

        // Oscilador base sawtooth + LFO cuadrado a 32Hz para el clásico trémolo vibrante del zumbido MSN
        const oscBase = ctx.createOscillator();
        oscBase.type = 'sawtooth';
        oscBase.frequency.setValueAtTime(118, inicio);
        oscBase.frequency.exponentialRampToValueAtTime(92, inicio + dur);

        const gainBase = ctx.createGain();
        gainBase.gain.setValueAtTime(0.001, inicio);
        gainBase.gain.linearRampToValueAtTime(0.18, inicio + 0.012);
        gainBase.gain.exponentialRampToValueAtTime(0.001, inicio + dur);

        const lfo = ctx.createOscillator();
        lfo.type = 'square';
        lfo.frequency.setValueAtTime(32, inicio);
        const lfoGain = ctx.createGain();
        lfoGain.gain.setValueAtTime(0.09, inicio);
        lfo.connect(lfoGain);
        lfoGain.connect(gainBase.gain);

        oscBase.connect(gainBase);
        gainBase.connect(ctx.destination);

        // Armónico triangular percusivo
        const oscArm = ctx.createOscillator();
        oscArm.type = 'triangle';
        oscArm.frequency.setValueAtTime(232, inicio);
        oscArm.frequency.exponentialRampToValueAtTime(182, inicio + dur);

        const gainArm = ctx.createGain();
        gainArm.gain.setValueAtTime(0.001, inicio);
        gainArm.gain.linearRampToValueAtTime(0.14, inicio + 0.01);
        gainArm.gain.exponentialRampToValueAtTime(0.001, inicio + dur);

        oscArm.connect(gainArm);
        gainArm.connect(ctx.destination);

        // Textura filtrada tipo vibración mecánica
        const ruido = ctx.createBufferSource();
        ruido.buffer = bufferRuido;
        const filtro = ctx.createBiquadFilter();
        filtro.type = 'bandpass';
        filtro.frequency.setValueAtTime(950, inicio);
        filtro.Q.setValueAtTime(2.5, inicio);
        const gainRuido = ctx.createGain();
        gainRuido.gain.setValueAtTime(0.001, inicio);
        gainRuido.gain.linearRampToValueAtTime(0.12, inicio + 0.008);
        gainRuido.gain.exponentialRampToValueAtTime(0.001, inicio + dur);

        ruido.connect(filtro);
        filtro.connect(gainRuido);
        gainRuido.connect(ctx.destination);

        oscBase.start(inicio);
        oscBase.stop(inicio + dur + 0.02);
        lfo.start(inicio);
        lfo.stop(inicio + dur + 0.02);
        oscArm.start(inicio);
        oscArm.stop(inicio + dur + 0.02);
        ruido.start(inicio);
        ruido.stop(inicio + dur);
    });

    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
            navigator.vibrate([140, 55, 140, 55, 200]);
        } catch {
            // Ignorar si no está permitido
        }
    }
}

function tocarSuave(ctx) {
    const t0 = ctx.currentTime + 0.01;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, t0);
    osc.frequency.exponentialRampToValueAtTime(880, t0 + 0.09);
    gain.gain.setValueAtTime(0.06, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.17);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + 0.18);
}

function tocarCampana(ctx) {
    const t0 = ctx.currentTime + 0.01;
    [
        { freq: 1046.5, start: 0, dur: 0.24, vol: 0.11 },
        { freq: 1318.5, start: 0.11, dur: 0.34, vol: 0.12 },
    ].forEach(({ freq, start, dur, vol }) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t0 + start);
        gain.gain.setValueAtTime(0.001, t0 + start);
        gain.gain.linearRampToValueAtTime(vol, t0 + start + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.001, t0 + start + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t0 + start);
        osc.stop(t0 + start + dur + 0.02);
    });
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

        if (modoEfectivo === 'zumbido') tocarZumbidoMsn(ctx);
        else if (modoEfectivo === 'campana') tocarCampana(ctx);
        else tocarSuave(ctx);

        return true;
    } catch {
        return false;
    }
}
