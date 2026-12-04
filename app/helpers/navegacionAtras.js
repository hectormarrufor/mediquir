'use client';

import { useEffect, useRef } from 'react';

const STORAGE_KEY = 'mediquir:historial-rutas';
const MAX_HISTORIAL = 40;
const OVERLAY_KEY = '__mediquirOverlayId';

// =================================================================================================
// 1. Resolución determinista de ruta padre para cualquier pantalla
// =================================================================================================
export function rutaPadreDe(pathname) {
    if (!pathname) return null;
    const p = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
    if (p === '/' || p === '/superuser' || p === '/b2b' || p === '/login') return null;

    if (p.startsWith('/productos/')) return '/';
    if (p === '/b2b') return null;
    if (p.startsWith('/b2b/pedidos/')) return '/b2b/pedidos';
    if (p.startsWith('/b2b/')) return '/b2b';

    let m;
    if ((m = /^\/superuser\/ventas\/([^/]+)\/(empacar|etiqueta)$/.exec(p))) return `/superuser/ventas/${m[1]}`;
    if ((m = /^\/superuser\/ventas\/imprimir\/([^/]+)$/.exec(p))) return `/superuser/ventas/${m[1]}`;
    if (/^\/superuser\/ventas\/despachos\/[^/]+\/imprimir$/.test(p)) return '/superuser/ventas/despachos';
    if (p.startsWith('/superuser/ventas/')) return '/superuser/ventas';

    if ((m = /^\/superuser\/compras\/([^/]+)\/retencion$/.exec(p))) return `/superuser/compras/${m[1]}`;
    if (p.startsWith('/superuser/compras/')) return '/superuser/compras';

    if ((m = /^\/superuser\/clientes\/([^/]+)\/editar$/.exec(p))) return `/superuser/clientes/${m[1]}`;
    if (p.startsWith('/superuser/clientes/')) return '/superuser/clientes';

    if (p.startsWith('/superuser/inventario/productos/')) return '/superuser/inventario/productos';
    if (p.startsWith('/superuser/inventario/')) return '/superuser/inventario';

    if ((m = /^\/superuser\/rrhh\/empleados\/([^/]+)\/editar$/.exec(p))) return `/superuser/rrhh/empleados/${m[1]}`;
    if (p.startsWith('/superuser/rrhh/empleados/')) return '/superuser/rrhh/empleados';
    if (p.startsWith('/superuser/rrhh/')) return '/superuser/rrhh';

    if ((m = /^\/superuser\/recibos\/([^/]+)\/editar$/.exec(p))) return `/superuser/recibos/${m[1]}`;
    if (p.startsWith('/superuser/recibos/')) return '/superuser/recibos';

    if (p.startsWith('/superuser/notas/')) return '/superuser/notas';
    if (p.startsWith('/superuser/presupuestos/')) return '/superuser/presupuestos';
    if (p.startsWith('/superuser/proveedores/')) return '/superuser/proveedores';
    if (p.startsWith('/superuser/finanzas/')) return '/superuser/finanzas';
    if (p.startsWith('/superuser/cxc/')) return '/superuser/cxc';
    if (p.startsWith('/superuser/cxp/')) return '/superuser/cxp';

    if (p.startsWith('/superuser/')) return '/superuser';
    return '/';
}

// =================================================================================================
// 2. Pila de rutas dentro de la app (evita salir del sitio, volver a /login o quedar en bucles)
// =================================================================================================
let historialRutas = null;
let navegacionesEnSesion = 0;

function normalizarRuta(pathname, search = '') {
    const base = pathname || '/';
    if (!search) return base;
    const params = new URLSearchParams(String(search).replace(/^\?/, ''));
    params.delete('tarea');
    params.delete('chat');
    const qs = params.toString();
    return qs ? `${base}?${qs}` : base;
}

function leerHistorial() {
    if (historialRutas) return historialRutas;
    if (typeof window === 'undefined') {
        historialRutas = [];
        return historialRutas;
    }
    try {
        const raw = window.sessionStorage.getItem(STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        historialRutas = Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string' && x && x !== '/login').slice(-MAX_HISTORIAL) : [];
    } catch {
        historialRutas = [];
    }
    return historialRutas;
}

function guardarHistorial(lista) {
    historialRutas = lista.slice(-MAX_HISTORIAL);
    if (typeof window === 'undefined') return;
    try {
        window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(historialRutas));
    } catch {
        /* ignore */
    }
}

export function registrarRuta(pathname, search = '') {
    const ruta = normalizarRuta(pathname, search);
    if (!ruta || pathname === '/login') return;

    const stack = leerHistorial();
    const ultima = stack[stack.length - 1];
    const penultima = stack[stack.length - 2];

    if (ruta === ultima) return;

    if (ruta === penultima) {
        guardarHistorial(stack.slice(0, -1));
        navegacionesEnSesion = Math.max(0, navegacionesEnSesion - 1);
        return;
    }

    const habiaPrevio = stack.length > 0;
    guardarHistorial([...stack, ruta]);
    if (habiaPrevio) navegacionesEnSesion += 1;
}

export function puedeVolverEnHistorial() {
    if (typeof window === 'undefined') return false;
    const stack = leerHistorial();
    if (navegacionesEnSesion <= 0 || stack.length < 2 || window.history.length <= 1) return false;
    const anterior = stack[stack.length - 2];
    return Boolean(anterior && anterior !== '/login');
}

export function __reiniciarHistorialParaPruebas() {
    historialRutas = [];
    navegacionesEnSesion = 0;
}

// =================================================================================================
// 3. Pila global de overlays (modales, drawers y paneles móviles que se cierran con Atrás)
// =================================================================================================
let siguienteOverlayId = 1;
const overlayStack = [];
const huerfanos = new Set();
const metaPorId = new Map();
let ignorarPopstates = 0;
let usoRetrocesoParaCerrar = false;
let listenerInstalado = false;

const urlActual = () => (typeof window !== 'undefined' ? window.location.href : '');
const overlayIdDeEstado = (state) => (state && typeof state[OVERLAY_KEY] === 'number' ? state[OVERLAY_KEY] : null);

function limpiarHuerfanoActual() {
    if (typeof window === 'undefined') return;
    const id = overlayIdDeEstado(window.history.state);
    if (!id || !huerfanos.has(id)) return;
    const meta = metaPorId.get(id);
    huerfanos.delete(id);
    metaPorId.delete(id);
    if (meta && meta.url === urlActual()) {
        ignorarPopstates += 1;
        window.history.back();
    }
}

function manejarPopState() {
    if (ignorarPopstates > 0) {
        ignorarPopstates -= 1;
        limpiarHuerfanoActual();
        return;
    }

    const idActual = overlayIdDeEstado(window.history.state);
    if (overlayStack.length > 0 && idActual !== overlayStack[overlayStack.length - 1].id) {
        const top = overlayStack.pop();
        top.closedByPopstate = true;
        metaPorId.delete(top.id);
        try {
            top.close?.();
        } catch (err) {
            console.error('Error cerrando overlay con atrás:', err);
        }
        limpiarHuerfanoActual();
        return;
    }

    limpiarHuerfanoActual();
}

export function instalarGestorPopstate() {
    if (typeof window === 'undefined' || listenerInstalado) return () => {};
    listenerInstalado = true;
    window.addEventListener('popstate', manejarPopState);
    return () => {
        window.removeEventListener('popstate', manejarPopState);
        listenerInstalado = false;
    };
}

export function registrarOverlay(closeFn) {
    if (typeof window === 'undefined') return null;
    instalarGestorPopstate();
    const id = siguienteOverlayId++;
    const url = urlActual();
    const estado = window.history.state && typeof window.history.state === 'object' ? window.history.state : {};
    window.history.pushState({ ...estado, [OVERLAY_KEY]: id }, '', url);
    overlayStack.push({ id, url, close: closeFn, closedByPopstate: false });
    metaPorId.set(id, { url });
    return id;
}

export function desregistrarOverlay(id) {
    if (!id || typeof window === 'undefined') return;
    const idx = overlayStack.findIndex((o) => o.id === id);
    if (idx === -1) {
        metaPorId.delete(id);
        return;
    }
    const [entry] = overlayStack.splice(idx, 1);
    if (entry.closedByPopstate) {
        metaPorId.delete(id);
        return;
    }
    huerfanos.add(id);
    setTimeout(limpiarHuerfanoActual, 0);
}

export function cerrarOverlaySuperior() {
    if (typeof window === 'undefined' || overlayStack.length === 0) return false;
    const top = overlayStack[overlayStack.length - 1];
    if (overlayIdDeEstado(window.history.state) === top.id) {
        usoRetrocesoParaCerrar = true;
        window.history.back();
        return true;
    }
    usoRetrocesoParaCerrar = false;
    overlayStack.pop();
    top.closedByPopstate = true;
    metaPorId.delete(top.id);
    try {
        top.close?.();
    } catch (err) {
        console.error('Error cerrando overlay superior:', err);
    }
    return true;
}

// Cierra el modal/drawer de arriba por la misma vía que el botón «Atrás» (history.back) y ejecuta `accion`
// cuando el navegador ya procesó ese retroceso. Es indispensable cuando la acción navega (router.push):
// si se cierra el overlay y se navega en el mismo instante, el history.back() de limpieza gana la carrera
// y cancela el router.push, así que el botón parece «no hacer nada». Con esta secuencia, el cierre del
// overlay (y el popstate que lo registra) ocurre primero, y la navegación después.
export function accionTrasCerrarOverlay(accion) {
    if (typeof window === 'undefined') { accion?.(); return false; }
    usoRetrocesoParaCerrar = false;
    if (!cerrarOverlaySuperior() || !usoRetrocesoParaCerrar) {
        // No había overlay registrado (o se cerró sin tocar el historial): no hay retroceso que espere.
        accion?.();
        return false;
    }
    let ejecutada = false;
    let respaldo = null;
    const ejecutar = () => {
        if (ejecutada) return;
        ejecutada = true;
        window.removeEventListener('popstate', alPopstate);
        if (respaldo) clearTimeout(respaldo);
        accion?.();
    };
    const alPopstate = () => ejecutar();
    window.addEventListener('popstate', alPopstate);
    // Si el navegador no emite popstate (historial ya sin esa entrada), no dejamos la acción sin hacer.
    respaldo = setTimeout(ejecutar, 800);
    return true;
}

export function useOverlayAtras(activo, onCerrar) {
    const onCerrarRef = useRef(onCerrar);
    onCerrarRef.current = onCerrar;

    useEffect(() => {
        if (!activo) return undefined;
        const id = registrarOverlay(() => onCerrarRef.current?.());
        return () => desregistrarOverlay(id);
    }, [activo]);
}

// =================================================================================================
// 4. Función unificada «Atrás» para botones en pantalla
// =================================================================================================
export function volverInteligente(router, respaldo) {
    if (cerrarOverlaySuperior()) return;
    if (puedeVolverEnHistorial()) {
        router.back();
        return;
    }
    const destino = respaldo || (typeof window !== 'undefined' ? rutaPadreDe(window.location.pathname) : null) || '/superuser';
    router.push(destino);
}
