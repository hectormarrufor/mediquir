'use client';

import React from 'react';
import { Box } from '@mantine/core';
import { tenant } from '@/config/tenant';
import { useConfiguracion } from '@/hooks/useConfiguracion';

// Logo de Mediquir en SVG (nítido a cualquier tamaño y densidad de pantalla).
// `tono` elige la versión según el fondo: "oscuro" (header oscuro) o "claro" (fondos blancos).
// El SVG ya trae el bisel y el brillo del logo original, así que NO lleva filtros de contraste.
export default function BrandLogo({ tono = 'oscuro', alto = { base: 42, sm: 50 } }) {
    const { modoNavidad } = useConfiguracion();
    const src = tono === 'claro' ? tenant.assets.logoClaro : tenant.assets.logoOscuro;

    return (
        <Box pos="relative" display="inline-flex" style={{ alignItems: 'center' }}>
            <Box
                component="img"
                src={src}
                alt={`Logo ${tenant.name}`}
                fetchPriority="high"
                display="block"
                h={alto}
                w="auto"
            />
            {modoNavidad && (
                <svg
                    viewBox="0 0 64 48"
                    aria-hidden="true"
                    style={{
                        position: 'absolute',
                        top: -10,
                        left: -8,
                        width: 34,
                        height: 26,
                        transform: 'rotate(-18deg)',
                        pointerEvents: 'none',
                        filter: 'drop-shadow(0 2px 3px rgba(0,0,0,0.28))',
                    }}
                >
                    {/* Cuerpo rojo del gorro */}
                    <path
                        d="M12 34 C14 14, 30 6, 48 10 C42 18, 44 26, 46 34 Z"
                        fill="#d62828"
                    />
                    <path
                        d="M14 34 C16 17, 29 10, 44 12 C34 14, 24 22, 20 34 Z"
                        fill="#e63946"
                    />
                    {/* Pompón blanco */}
                    <circle cx="51" cy="12" r="6" fill="#ffffff" />
                    {/* Borde blanco de peluche */}
                    <rect x="8" y="31" width="40" height="10" rx="5" fill="#ffffff" />
                </svg>
            )}
        </Box>
    );
}
