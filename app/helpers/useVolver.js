'use client';

import { useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { volverInteligente } from './navegacionAtras';

// «Atrás» unificado: primero cierra cualquier modal/drawer abierto; si no hay, regresa dentro del historial de la app o a la ruta padre.
export function useVolver(respaldo = '/superuser') {
    const router = useRouter();
    return useCallback(() => {
        volverInteligente(router, respaldo);
    }, [router, respaldo]);
}
