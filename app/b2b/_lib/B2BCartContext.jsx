'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { calcularFactura } from '@/app/constants/facturacion';

const CLAVE = 'mediquir-b2b-carrito';
const Contexto = createContext(null);

const PRESENTACION_UNIDAD = { clave: 'UNIDAD', etiqueta: 'Unidad', singular: 'unidad', plural: 'unidades', unidades: 1 };

// Presentaciones que ofrece un producto (las trae el catálogo); un carrito guardado antes de existir esto solo tiene unidades
export const presentacionesDe = (producto) => (producto?.presentaciones?.length ? producto.presentaciones : [PRESENTACION_UNIDAD]);
export const presentacionDe = (producto, clave) => presentacionesDe(producto).find((p) => p.clave === clave) || null;

// Unidades base que hay en un renglón del carrito (cantidad de la presentación × unidades de cada una)
export const unidadesDe = (item) => item.cantidad * (presentacionDe(item.producto, item.presentacion)?.unidades || 1);

export const claveItem = (item) => {
    if (item?.cualquierMarca && item?.grupoEquivalenciaId) return `g:${item.grupoEquivalenciaId}:${item.presentacion || 'UNIDAD'}`;
    return `p:${item?.producto?.id}:${item?.presentacion || 'UNIDAD'}`;
};

const mismoClave = (a, clave) => claveItem(a) === clave;

const leer = () => {
    try {
        const crudo = window.localStorage.getItem(CLAVE);
        const lista = crudo ? JSON.parse(crudo) : [];
        if (!Array.isArray(lista)) return [];
        return lista
            .map((i) => ({
                ...i,
                presentacion: i?.presentacion || 'UNIDAD',
                cualquierMarca: Boolean(i?.cualquierMarca),
                grupoEquivalenciaId: i?.grupoEquivalenciaId || null,
            }))
            .filter((i) => {
                if (!Number.isInteger(i.cantidad) || i.cantidad <= 0) return false;
                if (i.cualquierMarca) return Boolean(i.grupoEquivalenciaId && i.producto && presentacionDe(i.producto, i.presentacion));
                return Boolean(i?.producto?.id && presentacionDe(i.producto, i.presentacion));
            });
    } catch {
        return [];
    }
};

// Carrito del portal B2B. Es solo comodidad del navegador: el servidor recalcula presentaciones, precios, IVA y existencias al crear el pedido.
// Cada renglón es un producto específico (`p:id:pres`) o un grupo de equivalencia con "Mediquir decide" (`g:grupoId:pres`).
export function B2BCartProvider({ children }) {
    const [items, setItems] = useState([]);
    const [listo, setListo] = useState(false);

    useEffect(() => { setItems(leer()); setListo(true); }, []);
    useEffect(() => {
        if (!listo) return;
        try { window.localStorage.setItem(CLAVE, JSON.stringify(items)); } catch { /* almacenamiento bloqueado */ }
    }, [items, listo]);

    const tope = () => 9999;

    const fijarCantidad = useCallback((producto, cantidad, presentacion = 'UNIDAD', opts = {}) => {
        const cualquierMarca = Boolean(opts.cualquierMarca);
        const grupoEquivalenciaId = opts.grupoEquivalenciaId || (cualquierMarca ? producto.grupoEquivalenciaId : null);
        const clave = cualquierMarca ? `g:${grupoEquivalenciaId}:${presentacion}` : `p:${producto.id}:${presentacion}`;
        const n = Math.floor(Number(cantidad));
        setItems((prev) => {
            const sinEste = prev.filter((i) => !mismoClave(i, clave));
            if (!(n > 0)) return sinEste;
            const nuevo = { producto, presentacion, cantidad: Math.min(n, tope(prev, producto, presentacion)), cualquierMarca, grupoEquivalenciaId };
            if (!(nuevo.cantidad > 0)) return sinEste;
            return prev.some((i) => mismoClave(i, clave)) ? prev.map((i) => (mismoClave(i, clave) ? nuevo : i)) : [...sinEste, nuevo];
        });
    }, []);

    const agregar = useCallback((producto, cantidad = 1, presentacion = 'UNIDAD') => {
        const clave = `p:${producto.id}:${presentacion}`;
        setItems((prev) => {
            const actual = prev.find((i) => mismoClave(i, clave));
            const total = (actual?.cantidad || 0) + Math.max(1, Math.floor(Number(cantidad) || 1));
            const cantidadFinal = Math.min(total, tope(prev, producto, presentacion));
            if (!(cantidadFinal > 0)) return prev;
            const nuevo = { producto, presentacion, cantidad: cantidadFinal, cualquierMarca: false, grupoEquivalenciaId: producto.grupoEquivalenciaId || null };
            return actual ? prev.map((i) => (mismoClave(i, clave) ? nuevo : i)) : [...prev, nuevo];
        });
    }, []);

    const agregarGrupo = useCallback((grupo, cantidad = 1, presentacion = 'UNIDAD') => {
        const gid = Number(grupo.grupoEquivalenciaId);
        if (!gid) return;
        const clave = `g:${gid}:${presentacion}`;
        // Guardamos el grupo como `producto` sintético con los datos necesarios para el carrito
        const productoGrupo = {
            id: `g-${gid}`,
            grupoEquivalenciaId: gid,
            nombre: grupo.nombre,
            imagen: grupo.imagen || null,
            marca: null,
            categoria: grupo.categoria || null,
            precio: grupo.precio,
            porcentajeIva: grupo.porcentajeIva,
            presentaciones: grupo.presentaciones,
            disponible: grupo.disponible,
        };
        setItems((prev) => {
            const actual = prev.find((i) => mismoClave(i, clave));
            const total = (actual?.cantidad || 0) + Math.max(1, Math.floor(Number(cantidad) || 1));
            const cantidadFinal = Math.min(total, tope(prev, productoGrupo, presentacion));
            if (!(cantidadFinal > 0)) return prev;
            const nuevo = { producto: productoGrupo, presentacion, cantidad: cantidadFinal, cualquierMarca: true, grupoEquivalenciaId: gid };
            return actual ? prev.map((i) => (mismoClave(i, clave) ? nuevo : i)) : [...prev, nuevo];
        });
    }, []);

    const quitar = useCallback((id, presentacion = 'UNIDAD', opts = {}) => {
        const clave = opts.cualquierMarca ? `g:${opts.grupoEquivalenciaId || id}:${presentacion}` : `p:${id}:${presentacion}`;
        setItems((prev) => prev.filter((i) => !mismoClave(i, clave)));
    }, []);
    const vaciar = useCallback(() => setItems([]), []);

    // Mismas reglas que el servidor: cada renglón se cobra por UNIDADES (precio unitario × unidades), redondeado, con el IVA sobre la base
    const renglones = (conIva) => items.map((i) => ({ precioUnitario: i.producto.precio, cantidad: unidadesDe(i), aplicaIva: conIva && i.producto.porcentajeIva > 0, porcentajeIva: i.producto.porcentajeIva }));
    const factura = useMemo(() => (items.length ? calcularFactura({ renglones: renglones(true) }) : null), [items]); // eslint-disable-line react-hooks/exhaustive-deps
    // Nota de entrega: el mismo pedido sin IVA
    const facturaSinIva = useMemo(() => (items.length ? calcularFactura({ renglones: renglones(false) }) : null), [items]); // eslint-disable-line react-hooks/exhaustive-deps

    const valor = useMemo(() => ({
        items, listo, factura, facturaSinIva, agregar, agregarGrupo, fijarCantidad, quitar, vaciar,
        totalArticulos: items.reduce((acc, i) => acc + i.cantidad, 0),
        // Unidades base de este producto específico que ya hay en el carrito
        cantidadDe: (id) => items.filter((i) => !i.cualquierMarca && i.producto.id === id).reduce((a, i) => a + unidadesDe(i), 0),
        // Unidades base de todo un grupo de equivalencia (incluyendo "Mediquir decide" y marcas elegidas de ese grupo)
        cantidadDeGrupo: (gid) => items.filter((i) => Number(i.grupoEquivalenciaId || i.producto?.grupoEquivalenciaId) === Number(gid)).reduce((a, i) => a + unidadesDe(i), 0),
    }), [items, listo, factura, facturaSinIva, agregar, agregarGrupo, fijarCantidad, quitar, vaciar]);

    return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

export const useB2BCart = () => {
    const ctx = useContext(Contexto);
    if (!ctx) throw new Error('useB2BCart debe usarse dentro de B2BCartProvider');
    return ctx;
};
