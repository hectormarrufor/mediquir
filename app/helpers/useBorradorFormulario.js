'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

const PREFIJO = 'mediquir:borrador:';
const TTL_MS = 14 * 86400000;
const DEBOUNCE_MS = 250;
const CLAVES_SENSIBLES = new Set([
    'password',
    'currentpassword',
    'newpassword',
    'confirmpassword',
    'clave',
    'contrasena',
    'contraseña',
    'pin',
    'token',
    'secret',
]);

function esObjetoPlano(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
    const proto = Object.getPrototypeOf(v);
    return proto === Object.prototype || proto === null;
}

function esArchivo(v) {
    if (!v || typeof v !== 'object') return false;
    if (typeof File !== 'undefined' && v instanceof File) return true;
    if (typeof Blob !== 'undefined' && v instanceof Blob) return true;
    return false;
}

export function serializarValor(valor, camposExcluidos = []) {
    const excluidos = new Set((camposExcluidos || []).map((c) => String(c).toLowerCase()));

    const recorrer = (v) => {
        if (v === undefined || typeof v === 'function' || typeof v === 'symbol') return undefined;
        if (v === null || typeof v !== 'object') return v;
        if (v instanceof Date) {
            return Number.isNaN(v.getTime()) ? null : { __bDate: v.toISOString() };
        }
        if (esArchivo(v)) return undefined;
        if (Array.isArray(v)) {
            return v.map((item) => {
                const s = recorrer(item);
                return s === undefined ? null : s;
            });
        }
        if (!esObjetoPlano(v)) return undefined;
        const out = {};
        for (const [k, val] of Object.entries(v)) {
            const kl = k.toLowerCase();
            if (CLAVES_SENSIBLES.has(kl) || excluidos.has(kl)) continue;
            const s = recorrer(val);
            if (s !== undefined) out[k] = s;
        }
        return out;
    };

    return recorrer(valor);
}

export function deserializarValor(valor) {
    if (valor === null || valor === undefined || typeof valor !== 'object') return valor;
    if (Array.isArray(valor)) return valor.map(deserializarValor);
    if (Object.prototype.hasOwnProperty.call(valor, '__bDate') && Object.keys(valor).length === 1) {
        const d = new Date(valor.__bDate);
        return Number.isNaN(d.getTime()) ? null : d;
    }
    const out = {};
    for (const [k, v] of Object.entries(valor)) {
        out[k] = deserializarValor(v);
    }
    return out;
}

function claveCompleta(clave) {
    return `${PREFIJO}${clave}`;
}

export function leerBorrador(clave) {
    if (!clave || typeof window === 'undefined') return null;
    try {
        const raw = window.localStorage.getItem(claveCompleta(clave));
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return null;
        if (parsed.ts && Date.now() - Number(parsed.ts) > TTL_MS) {
            window.localStorage.removeItem(claveCompleta(clave));
            return null;
        }
        const payload = Object.prototype.hasOwnProperty.call(parsed, 'data') ? parsed.data : parsed;
        return deserializarValor(payload);
    } catch {
        return null;
    }
}

export function guardarBorrador(clave, data, camposExcluidos = []) {
    if (!clave || typeof window === 'undefined') return false;
    try {
        const limpio = serializarValor(data, camposExcluidos);
        window.localStorage.setItem(claveCompleta(clave), JSON.stringify({ ts: Date.now(), data: limpio }));
        return true;
    } catch {
        return false;
    }
}

export function borrarBorrador(clave) {
    if (!clave || typeof window === 'undefined') return;
    try {
        window.localStorage.removeItem(claveCompleta(clave));
    } catch {
        /* almacenamiento bloqueado */
    }
}

export function useBorradorMantineForm({
    clave,
    form,
    habilitado = true,
    valoresBase = undefined,
    camposExcluidos = [],
    alLimpiar = null,
}) {
    const [hayBorrador, setHayBorrador] = useState(false);
    const [recuperado, setRecuperado] = useState(false);

    const formRef = useRef(form);
    formRef.current = form;
    const valoresBaseRef = useRef(valoresBase);
    valoresBaseRef.current = valoresBase;
    const excluidosRef = useRef(camposExcluidos);
    excluidosRef.current = camposExcluidos;
    const alLimpiarRef = useRef(alLimpiar);
    alLimpiarRef.current = alLimpiar;

    const claveRef = useRef(clave);
    claveRef.current = clave;
    const habilitadoRef = useRef(habilitado);
    habilitadoRef.current = habilitado;

    const baselineRef = useRef(null);
    const inicializadoClaveRef = useRef(null);
    const ignorarGuardadoRef = useRef(false);

    const valoresSerializados = serializarValor(form?.values, camposExcluidos);
    const valoresJson = JSON.stringify(valoresSerializados ?? {});
    const valoresSerializadosRef = useRef(valoresSerializados);
    valoresSerializadosRef.current = valoresSerializados;
    const valoresJsonRef = useRef(valoresJson);
    valoresJsonRef.current = valoresJson;

    const persistirAhora = useCallback(() => {
        const c = claveRef.current;
        if (!c || !habilitadoRef.current || ignorarGuardadoRef.current) return;
        if (inicializadoClaveRef.current !== c) return;
        const baseJson = JSON.stringify(baselineRef.current ?? {});
        if (valoresJsonRef.current === baseJson) {
            borrarBorrador(c);
            setHayBorrador(false);
            return;
        }
        guardarBorrador(c, valoresSerializadosRef.current, excluidosRef.current);
        setHayBorrador(true);
    }, []);

    useEffect(() => {
        if (!habilitado || !clave) {
            inicializadoClaveRef.current = null;
            ignorarGuardadoRef.current = false;
            setRecuperado(false);
            setHayBorrador(false);
            return undefined;
        }
        if (inicializadoClaveRef.current === clave) return undefined;

        ignorarGuardadoRef.current = false;
        const timer = setTimeout(() => {
            inicializadoClaveRef.current = clave;
            const base = valoresBaseRef.current !== undefined ? valoresBaseRef.current : formRef.current?.values;
            baselineRef.current = serializarValor(base, excluidosRef.current) ?? {};

            const borrador = leerBorrador(clave);
            if (borrador && esObjetoPlano(borrador)) {
                const borradorSerializado = JSON.stringify(serializarValor(borrador, excluidosRef.current) ?? {});
                const baseJson = JSON.stringify(baselineRef.current);
                if (borradorSerializado !== baseJson) {
                    formRef.current?.setValues((prev) => ({ ...prev, ...borrador }));
                    setRecuperado(true);
                    setHayBorrador(true);
                    return;
                }
            }
            setRecuperado(false);
            setHayBorrador(false);
        }, 0);

        return () => clearTimeout(timer);
    }, [habilitado, clave]);

    useEffect(() => {
        if (!habilitado || !clave || inicializadoClaveRef.current !== clave || ignorarGuardadoRef.current) return undefined;
        const t = setTimeout(persistirAhora, DEBOUNCE_MS);
        return () => clearTimeout(t);
    }, [habilitado, clave, valoresJson, persistirAhora]);

    useEffect(() => {
        if (typeof window === 'undefined' || !habilitado || !clave) return undefined;
        const alSalir = () => persistirAhora();
        window.addEventListener('beforeunload', alSalir);
        window.addEventListener('pagehide', alSalir);
        return () => {
            window.removeEventListener('beforeunload', alSalir);
            window.removeEventListener('pagehide', alSalir);
        };
    }, [habilitado, clave, persistirAhora]);

    const limpiarBorrador = useCallback(() => {
        ignorarGuardadoRef.current = true;
        if (claveRef.current) borrarBorrador(claveRef.current);
        setHayBorrador(false);
        setRecuperado(false);
    }, []);

    const empezarDeCero = useCallback((opciones = {}) => {
        const confirmar = opciones?.confirmar !== false;
        if (confirmar && typeof window !== 'undefined') {
            const ok = window.confirm('¿Empezar de cero? Se borrarán los datos escritos en este formulario.');
            if (!ok) return false;
        }
        ignorarGuardadoRef.current = true;
        if (claveRef.current) borrarBorrador(claveRef.current);
        const base = valoresBaseRef.current !== undefined
            ? deserializarValor(serializarValor(valoresBaseRef.current, excluidosRef.current))
            : (baselineRef.current ? deserializarValor(baselineRef.current) : null);
        if (base && esObjetoPlano(base)) {
            formRef.current?.setValues(base);
            baselineRef.current = serializarValor(base, excluidosRef.current) ?? {};
        } else {
            formRef.current?.reset();
        }
        formRef.current?.clearErrors?.();
        alLimpiarRef.current?.();
        setHayBorrador(false);
        setRecuperado(false);
        setTimeout(() => { ignorarGuardadoRef.current = false; }, 0);
        return true;
    }, []);

    return { hayBorrador, recuperado, limpiarBorrador, empezarDeCero };
}

export function useBorradorEstado({
    clave,
    valor,
    setValor,
    valorBase = undefined,
    habilitado = true,
    camposExcluidos = [],
    alLimpiar = null,
}) {
    const [hayBorrador, setHayBorrador] = useState(false);
    const [recuperado, setRecuperado] = useState(false);

    const setValorRef = useRef(setValor);
    setValorRef.current = setValor;
    const valorRef = useRef(valor);
    valorRef.current = valor;
    const valorBaseRef = useRef(valorBase);
    valorBaseRef.current = valorBase;
    const excluidosRef = useRef(camposExcluidos);
    excluidosRef.current = camposExcluidos;
    const alLimpiarRef = useRef(alLimpiar);
    alLimpiarRef.current = alLimpiar;

    const claveRef = useRef(clave);
    claveRef.current = clave;
    const habilitadoRef = useRef(habilitado);
    habilitadoRef.current = habilitado;

    const baselineRef = useRef(null);
    const inicializadoClaveRef = useRef(null);
    const ignorarGuardadoRef = useRef(false);

    const valorSerializado = serializarValor(valor, camposExcluidos);
    const valorJson = JSON.stringify(valorSerializado ?? null);
    const valorSerializadoRef = useRef(valorSerializado);
    valorSerializadoRef.current = valorSerializado;
    const valorJsonRef = useRef(valorJson);
    valorJsonRef.current = valorJson;

    const persistirAhora = useCallback(() => {
        const c = claveRef.current;
        if (!c || !habilitadoRef.current || ignorarGuardadoRef.current) return;
        if (inicializadoClaveRef.current !== c) return;
        const baseJson = JSON.stringify(baselineRef.current ?? null);
        if (valorJsonRef.current === baseJson) {
            borrarBorrador(c);
            setHayBorrador(false);
            return;
        }
        guardarBorrador(c, valorSerializadoRef.current, excluidosRef.current);
        setHayBorrador(true);
    }, []);

    useEffect(() => {
        if (!habilitado || !clave) {
            inicializadoClaveRef.current = null;
            ignorarGuardadoRef.current = false;
            setRecuperado(false);
            setHayBorrador(false);
            return undefined;
        }
        if (inicializadoClaveRef.current === clave) return undefined;

        ignorarGuardadoRef.current = false;
        const timer = setTimeout(() => {
            inicializadoClaveRef.current = clave;
            const base = valorBaseRef.current !== undefined ? valorBaseRef.current : valorRef.current;
            baselineRef.current = serializarValor(base, excluidosRef.current);

            const borrador = leerBorrador(clave);
            if (borrador !== null && borrador !== undefined) {
                const borradorJson = JSON.stringify(serializarValor(borrador, excluidosRef.current));
                const baseJson = JSON.stringify(baselineRef.current);
                if (borradorJson !== baseJson) {
                    if (esObjetoPlano(borrador) && esObjetoPlano(valorRef.current)) {
                        setValorRef.current((prev) => ({ ...prev, ...borrador }));
                    } else {
                        setValorRef.current(borrador);
                    }
                    setRecuperado(true);
                    setHayBorrador(true);
                    return;
                }
            }
            setRecuperado(false);
            setHayBorrador(false);
        }, 0);

        return () => clearTimeout(timer);
    }, [habilitado, clave]);

    useEffect(() => {
        if (!habilitado || !clave || inicializadoClaveRef.current !== clave || ignorarGuardadoRef.current) return undefined;
        const t = setTimeout(persistirAhora, DEBOUNCE_MS);
        return () => clearTimeout(t);
    }, [habilitado, clave, valorJson, persistirAhora]);

    useEffect(() => {
        if (typeof window === 'undefined' || !habilitado || !clave) return undefined;
        const alSalir = () => persistirAhora();
        window.addEventListener('beforeunload', alSalir);
        window.addEventListener('pagehide', alSalir);
        return () => {
            window.removeEventListener('beforeunload', alSalir);
            window.removeEventListener('pagehide', alSalir);
        };
    }, [habilitado, clave, persistirAhora]);

    const limpiarBorrador = useCallback(() => {
        ignorarGuardadoRef.current = true;
        if (claveRef.current) borrarBorrador(claveRef.current);
        setHayBorrador(false);
        setRecuperado(false);
    }, []);

    const empezarDeCero = useCallback((opciones = {}) => {
        const confirmar = opciones?.confirmar !== false;
        if (confirmar && typeof window !== 'undefined') {
            const ok = window.confirm('¿Empezar de cero? Se borrarán los datos escritos en este formulario.');
            if (!ok) return false;
        }
        ignorarGuardadoRef.current = true;
        if (claveRef.current) borrarBorrador(claveRef.current);
        const base = valorBaseRef.current !== undefined
            ? deserializarValor(serializarValor(valorBaseRef.current, excluidosRef.current))
            : deserializarValor(baselineRef.current);
        if (base !== undefined) {
            setValorRef.current(base);
            baselineRef.current = serializarValor(base, excluidosRef.current);
        }
        alLimpiarRef.current?.();
        setHayBorrador(false);
        setRecuperado(false);
        setTimeout(() => { ignorarGuardadoRef.current = false; }, 0);
        return true;
    }, []);

    return { hayBorrador, recuperado, limpiarBorrador, empezarDeCero };
}
