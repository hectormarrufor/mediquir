'use client';

import { useEffect } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/hooks/useAuth';

const KEY = ['notificaciones'];
const KEY_CONTEO = [...KEY, 'conteo'];
const KEY_LISTA = [...KEY, 'lista'];
const KEY_ULTIMAS = [...KEY, 'ultimas'];

async function getJson(url, options) {
    const res = await fetch(url, options);
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.success) throw new Error(json.error || 'Error de red');
    return json;
}

// Contador de no leídas: una consulta barata que se refresca cada 3 min (solo con la pestaña visible)
export function useUnreadCount() {
    const { isAuthenticated } = useAuth();
    return useQuery({
        queryKey: KEY_CONTEO,
        enabled: Boolean(isAuthenticated),
        staleTime: 60_000,
        refetchInterval: 180_000,
        refetchIntervalInBackground: false,
        queryFn: async () => (await getJson('/api/notificaciones?soloConteo=1')).unreadCount,
    });
}

// Últimas N notificaciones para el tablero principal: se actualiza en tiempo real al llegar push o volver a la pestaña
export function useUltimasNotificaciones(limit = 50, { filtro = 'todas', priorizarNoLeidas = true } = {}) {
    const { isAuthenticated } = useAuth();
    const queryClient = useQueryClient();

    useEffect(() => {
        if (!isAuthenticated || typeof window === 'undefined') return undefined;
        const refrescar = () => queryClient.invalidateQueries({ queryKey: KEY_ULTIMAS });

        const alRecibirPush = (event) => {
            if (event.data?.type === 'NUEVA_NOTIFICACION') {
                queryClient.invalidateQueries({ queryKey: KEY });
            }
        };
        const alVolverVisible = () => {
            if (!document.hidden) refrescar();
        };

        const sw = 'serviceWorker' in navigator ? navigator.serviceWorker : null;
        sw?.addEventListener('message', alRecibirPush);
        document.addEventListener('visibilitychange', alVolverVisible);
        return () => {
            sw?.removeEventListener('message', alRecibirPush);
            document.removeEventListener('visibilitychange', alVolverVisible);
        };
    }, [isAuthenticated, queryClient]);

    return useQuery({
        queryKey: [...KEY_ULTIMAS, limit, filtro, priorizarNoLeidas],
        enabled: Boolean(isAuthenticated),
        staleTime: 30_000,
        refetchInterval: 120_000,
        refetchIntervalInBackground: false,
        queryFn: async () => {
            const params = new URLSearchParams({ limit: String(limit) });
            if (filtro === 'no-leidas') params.set('filtro', 'no-leidas');
            else if (priorizarNoLeidas) params.set('priorizarNoLeidas', '1');

            const res = await getJson(`/api/notificaciones?${params}`);
            if (typeof res.unreadCount === 'number') {
                queryClient.setQueryData(KEY_CONTEO, res.unreadCount);
            }
            return { data: res.data || [], unreadCount: res.unreadCount ?? 0 };
        },
    });
}

// Lista paginada por cursor: cada página trae `limit` notificaciones y el id desde el que continuar
export function useNotificacionesLista({ filtro = 'todas', enabled = true, limit = 15 } = {}) {
    return useInfiniteQuery({
        queryKey: [...KEY_LISTA, filtro],
        enabled,
        staleTime: 15_000,
        initialPageParam: null,
        queryFn: ({ pageParam }) => {
            const params = new URLSearchParams({ limit: String(limit) });
            if (filtro === 'no-leidas') params.set('filtro', 'no-leidas');
            if (pageParam) params.set('cursor', String(pageParam));
            return getJson(`/api/notificaciones?${params}`);
        },
        getNextPageParam: (ultima) => ultima.nextCursor ?? undefined,
    });
}

// Aplana las páginas en un solo arreglo
export const aplanar = (data) => data?.pages.flatMap((p) => p.data) ?? [];

// Marca como leídas (o no leídas) una lista de ids, o todas. Actualiza la UI al instante.
export function useMarcarLeidas() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: ({ ids, todas, leida = true }) =>
            getJson('/api/notificaciones/leer', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ids, todas, leida }),
            }),

        onMutate: async ({ ids = [], todas, leida = true }) => {
            await queryClient.cancelQueries({ queryKey: KEY });
            const previas = queryClient.getQueriesData({ queryKey: KEY_LISTA });
            const previasUltimas = queryClient.getQueriesData({ queryKey: KEY_ULTIMAS });
            const previoConteo = queryClient.getQueryData(KEY_CONTEO);

            let nuevasLeidasEnUltimas = 0;

            queryClient.setQueriesData({ queryKey: KEY_LISTA }, (old) => old && ({
                ...old,
                pages: old.pages.map((p) => ({
                    ...p,
                    data: p.data.map((n) => (todas || ids.includes(n.id) ? { ...n, leida } : n)),
                })),
            }));

            queryClient.setQueriesData({ queryKey: KEY_ULTIMAS }, (old) => {
                if (!old) return old;
                const dataActualizada = (old.data || []).map((n) => {
                    const coincide = todas || ids.includes(n.id);
                    if (coincide && leida && !n.leida) nuevasLeidasEnUltimas += 1;
                    return coincide ? { ...n, leida } : n;
                });
                const nuevoConteo = todas
                    ? (leida ? 0 : old.unreadCount)
                    : Math.max(0, (old.unreadCount ?? 0) + (leida ? -nuevasLeidasEnUltimas : ids.length));
                return { ...old, data: dataActualizada, unreadCount: nuevoConteo };
            });

            if (todas && leida) {
                queryClient.setQueryData(KEY_CONTEO, 0);
            } else if (leida && typeof previoConteo === 'number' && nuevasLeidasEnUltimas > 0) {
                queryClient.setQueryData(KEY_CONTEO, Math.max(0, previoConteo - nuevasLeidasEnUltimas));
            }

            return { previas, previasUltimas, previoConteo };
        },

        onError: (_err, _vars, contexto) => {
            contexto?.previas.forEach(([key, data]) => queryClient.setQueryData(key, data));
            contexto?.previasUltimas.forEach(([key, data]) => queryClient.setQueryData(key, data));
            if (contexto?.previoConteo !== undefined) {
                queryClient.setQueryData(KEY_CONTEO, contexto.previoConteo);
            }
        },

        onSuccess: (respuesta) => {
            queryClient.setQueryData(KEY_CONTEO, respuesta.unreadCount);
            queryClient.setQueriesData({ queryKey: KEY_ULTIMAS }, (old) =>
                old ? { ...old, unreadCount: respuesta.unreadCount } : old
            );
        },
        // Refresca "sin leer" y "últimas" tras marcar lecturas
        onSettled: () => {
            queryClient.invalidateQueries({ queryKey: [...KEY_LISTA, 'no-leidas'] });
            queryClient.invalidateQueries({ queryKey: KEY_ULTIMAS });
        },
    });
}

// Tras borrar una notificación (admin) refresca lista y contador
export function useInvalidarNotificaciones() {
    const queryClient = useQueryClient();
    return () => queryClient.invalidateQueries({ queryKey: KEY });
}
