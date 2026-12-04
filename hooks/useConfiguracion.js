'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

const ConfiguracionContext = createContext({
    modoNavidad: false,
    loading: true,
    actualizarModoNavidad: async () => false,
});

export function ConfiguracionProvider({ children }) {
    const [modoNavidad, setModoNavidad] = useState(false);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        let active = true;
        fetch('/api/configuracion')
            .then((res) => (res.ok ? res.json() : { modoNavidad: false }))
            .then((data) => {
                if (active) setModoNavidad(Boolean(data?.modoNavidad));
            })
            .catch(() => {})
            .finally(() => {
                if (active) setLoading(false);
            });
        return () => { active = false; };
    }, []);

    const actualizarModoNavidad = useCallback(async (nuevoValor) => {
        const valor = Boolean(nuevoValor);
        setModoNavidad(valor);
        try {
            const res = await fetch('/api/configuracion', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ modoNavidad: valor }),
            });
            if (!res.ok) throw new Error('Error al guardar');
            const data = await res.json();
            setModoNavidad(Boolean(data?.modoNavidad));
            return true;
        } catch (error) {
            setModoNavidad(!valor);
            throw error;
        }
    }, []);

    return (
        <ConfiguracionContext.Provider value={{ modoNavidad, loading, actualizarModoNavidad }}>
            {children}
        </ConfiguracionContext.Provider>
    );
}

export function useConfiguracion() {
    return useContext(ConfiguracionContext);
}
