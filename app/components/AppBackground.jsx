'use client';

import React, { useEffect } from 'react';
import { Box } from '@mantine/core';
import { usePathname } from 'next/navigation';
import { tenant } from '@/config/tenant';
import { useConfiguracion } from '@/hooks/useConfiguracion';

// Rutas de trabajo (panel admin y gráfico BCV) conservan un fondo oscuro, sobre el que ya están
// pensadas sus tarjetas translúcidas. Todo lo demás (landing, tienda, login) usa la variante clara.
const DARK_ROUTES = ['/superuser', '/bcv'];

const COPOS = Array.from({ length: 28 }, (_, i) => ({
    id: i,
    left: `${(i * 37) % 100}%`,
    size: 4 + (i % 5) * 1.5,
    duration: `${9 + (i % 7) * 2.2}s`,
    delay: `${-((i * 1.7) % 12)}s`,
    opacity: 0.35 + (i % 4) * 0.15,
}));

export default function AppBackground() {
    const pathname = usePathname() || '/';
    const { modoNavidad } = useConfiguracion();
    const variant = DARK_ROUTES.some((r) => pathname.startsWith(r)) ? 'dark' : 'light';
    useEffect(() => {
        document.documentElement.dataset.appDark = String(variant === 'dark');
        return () => { delete document.documentElement.dataset.appDark; };
    }, [variant]);

    return (
        <Box className="app-bg" data-variant={variant} data-navidad={modoNavidad ? 'true' : undefined} aria-hidden="true">
            {variant === 'dark' && (
                <Box className="app-bg__photo" style={{ backgroundImage: `url(${tenant.assets.fondoGlobal})` }} />
            )}
            {/* Solo se ve en el teléfono (ver global.css): ilustración vertical propia, más liviana que la malla de escritorio */}
            <Box className="app-bg__movil" />
            <Box className="app-bg__blob app-bg__blob--a" />
            <Box className="app-bg__blob app-bg__blob--b" />
            <Box className="app-bg__blob app-bg__blob--c" />
            <Box className="app-bg__grid" />
            {modoNavidad && (
                <Box className="app-bg__snow">
                    {COPOS.map((c) => (
                        <span
                            key={c.id}
                            className="app-bg__flake"
                            style={{
                                left: c.left,
                                width: c.size,
                                height: c.size,
                                opacity: c.opacity,
                                animationDuration: c.duration,
                                animationDelay: c.delay,
                            }}
                        />
                    ))}
                </Box>
            )}
        </Box>
    );
}
