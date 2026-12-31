'use client';

import { useQuery } from '@tanstack/react-query';
import { fechaCaracas } from '@/app/constants/hora';

// Tasa BCV del momento (Bs por dólar). Se consulta a /api/bcv, que devuelve la de hoy o la busca si aún no está guardada.
// React Query la comparte entre todos los componentes de la página (una sola petición) y la refresca cada 30 minutos.
export function useTasaBcv() {
    const { data, isLoading, isError } = useQuery({
        queryKey: ['tasa-bcv'],
        queryFn: async () => {
            const res = await fetch('/api/bcv');
            if (!res.ok) throw new Error('No se pudo obtener la tasa BCV');
            const json = await res.json();
            const tasa = Number(json.precio);
            if (!(tasa > 0)) throw new Error('Tasa BCV inválida');
            return tasa;
        },
        staleTime: 30 * 60 * 1000,
        refetchInterval: 30 * 60 * 1000,
        refetchIntervalInBackground: false,
        retry: 1,
    });
    return { tasa: data ?? null, cargando: isLoading, error: isError };
}

// Tasa BCV vigente para una fecha específica (YYYY-MM-DD). Si es hoy, reutiliza useTasaBcv(); si es otra fecha, consulta /api/bcv/obtener-por-fecha.
export function useTasaBcvPorFecha(fecha, { enabled = true } = {}) {
    const hoy = fechaCaracas();
    const fechaVal = String(fecha || '').trim();
    const esFechaValida = /^\d{4}-\d{2}-\d{2}$/.test(fechaVal);
    const esFechaPasada = esFechaValida && fechaVal !== hoy;
    const { tasa: tasaHoy, cargando: cargandoHoy, error: errorHoy } = useTasaBcv();

    const { data, isFetching, isError } = useQuery({
        queryKey: ['bcv-por-fecha', fechaVal],
        enabled: Boolean(enabled && esFechaPasada),
        staleTime: 10 * 60 * 1000,
        retry: 1,
        queryFn: async () => {
            const res = await fetch(`/api/bcv/obtener-por-fecha?fecha=${encodeURIComponent(fechaVal)}`);
            const json = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(json.error || 'No se pudo consultar la tasa BCV');
            return json;
        },
    });

    if (!esFechaPasada) {
        return { tasa: tasaHoy, fechaTasa: hoy, cargando: cargandoHoy, error: errorHoy, esFechaPasada: false };
    }

    const ultimaDia = Array.isArray(data?.data) && data.data.length ? data.data[data.data.length - 1] : null;
    const tasaFecha = Number(data?.vigente?.monto) || Number(ultimaDia?.monto) || null;
    const fechaTasa = data?.vigente?.fecha || ultimaDia?.fecha || null;
    return { tasa: tasaFecha, fechaTasa, cargando: isFetching, error: isError, esFechaPasada: true };
}
