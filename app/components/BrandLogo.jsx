'use client';

import React from 'react';
import { Box } from '@mantine/core';
import { tenant } from '@/config/tenant';

// Logo de Mediquir en SVG (nítido a cualquier tamaño y densidad de pantalla).
// `tono` elige la versión según el fondo: "oscuro" (header oscuro) o "claro" (fondos blancos).
// El SVG ya trae el bisel y el brillo del logo original, así que NO lleva filtros de contraste.
export default function BrandLogo({ tono = 'oscuro', alto = { base: 42, sm: 50 } }) {
    const src = tono === 'claro' ? tenant.assets.logoClaro : tenant.assets.logoOscuro;

    return (
        <Box
            component="img"
            src={src}
            alt={`Logo ${tenant.name}`}
            fetchPriority="high"
            display="block"
            h={alto}
            w="auto"
        />
    );
}
