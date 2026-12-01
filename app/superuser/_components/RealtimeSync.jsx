'use client';

import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';

const CANAL_OPERACION = 'mediquir-operacion';

const KEYS_EMPAQUE = [
    ['dashboard', 'resumen'],
    ['vendedor'],
    ['despachos'],
    ['ventas'],
    ['por-imprimir-conteo'],
    ['por-aprobar-conteo'],
];

// Sincronización silenciosa en tiempo real para /superuser:
// 1. Escucha eventos de Pusher Channels (si NEXT_PUBLIC_PUSHER_KEY está configurado) y reconsulta las queries clave.
// 2. Respaldo nativo: también reconsulta al recibir un push por Service Worker o al volver a la pestaña tras >15s oculta.
export default function RealtimeSync() {
    const queryClient = useQueryClient();
    const timersRef = useRef({});
    const ocultoDesdeRef = useRef(0);

    useEffect(() => {
        if (typeof window === 'undefined') return undefined;

        const invalidarConDebounce = (grupo, queryKeys) => {
            if (timersRef.current[grupo]) clearTimeout(timersRef.current[grupo]);
            timersRef.current[grupo] = setTimeout(() => {
                delete timersRef.current[grupo];
                queryKeys.forEach((queryKey) => {
                    queryClient.invalidateQueries({ queryKey });
                });
            }, 250);
        };

        const refrescarOperacion = () => invalidarConDebounce('empaque', KEYS_EMPAQUE);
        const refrescarNotifs = () => invalidarConDebounce('notifs', [['notificaciones']]);

        // Respaldo con mensajes del Service Worker (Web Push existente)
        const alMensajeSw = (event) => {
            if (event.data?.type === 'NUEVA_NOTIFICACION') {
                refrescarOperacion();
                refrescarNotifs();
            }
        };
        const sw = 'serviceWorker' in navigator ? navigator.serviceWorker : null;
        sw?.addEventListener('message', alMensajeSw);

        // Respaldo al regresar a la pestaña después de >15 segundos
        const alCambiarVisibilidad = () => {
            if (document.hidden) {
                ocultoDesdeRef.current = Date.now();
            } else if (ocultoDesdeRef.current && Date.now() - ocultoDesdeRef.current > 15_000) {
                ocultoDesdeRef.current = 0;
                refrescarOperacion();
                refrescarNotifs();
            }
        };
        document.addEventListener('visibilitychange', alCambiarVisibilidad);

        // Pusher Channels (tiempo real silencioso entre todos los dispositivos)
        let activo = true;
        let pusher = null;
        let canal = null;
        const key = process.env.NEXT_PUBLIC_PUSHER_KEY?.trim();
        const cluster = (process.env.NEXT_PUBLIC_PUSHER_CLUSTER || 'us2').trim();

        if (key) {
            import('pusher-js')
                .then(({ default: Pusher }) => {
                    if (!activo) return;
                    pusher = new Pusher(key, { cluster, forceTLS: true });
                    canal = pusher.subscribe(CANAL_OPERACION);
                    canal.bind('empaque:cambio', refrescarOperacion);
                    canal.bind('notificacion:nueva', refrescarNotifs);
                })
                .catch((err) => {
                    console.error('[realtime] No se pudo iniciar Pusher:', err?.message || err);
                });
        }

        return () => {
            activo = false;
            sw?.removeEventListener('message', alMensajeSw);
            document.removeEventListener('visibilitychange', alCambiarVisibilidad);
            Object.values(timersRef.current).forEach((t) => clearTimeout(t));
            timersRef.current = {};
            if (canal) {
                canal.unbind_all();
                pusher?.unsubscribe(CANAL_OPERACION);
            }
            pusher?.disconnect();
        };
    }, [queryClient]);

    return null;
}
