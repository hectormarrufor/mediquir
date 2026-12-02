'use client';

import React from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { IconEdit, IconList, IconPlus, IconReceiptTax, IconTruckDelivery } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { armarBorradorVenta, BORRADOR_VENTA } from '@/app/constants/presupuestoAVenta';
import { useTasaBcv } from '@/hooks/useTasaBcv';
import PresupuestoImprimible from '../_components/PresupuestoImprimible';

export default function VerPresupuesto() {
    const params = useParams();
    const router = useRouter();
    const { tasa } = useTasaBcv();
    const { data: presupuesto, error: queryError } = useQuery({
        queryKey: ['presupuesto', String(params.id)],
        queryFn: async ({ signal }) => {
            const res = await fetch(`/api/presupuestos/${params.id}`, { signal });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'No se pudo cargar');
            return data;
        },
        enabled: Boolean(params.id),
    });
    const error = queryError?.message || '';

    // Copia cliente y renglones al formulario de venta (POS) para hacer una factura o una nota de entrega; el presupuesto no se toca
    const pasarA = (tipo) => {
        if (tipo === 'FACTURA' && presupuesto.moneda !== 'BS' && !(tasa > 0)) return notifications.show({ message: 'Todavía no hay tasa BCV: espera un momento e intenta de nuevo', color: 'red' });
        try {
            const previo = JSON.parse(localStorage.getItem(BORRADOR_VENTA) || 'null');
            if (previo && (previo.carrito?.length || previo.cola?.length) && !window.confirm('Ya hay una venta a medias en el formulario de venta: se reemplazará por este presupuesto. ¿Continuar?')) return;
            const borrador = armarBorradorVenta(presupuesto, tipo, tasa);
            localStorage.setItem(BORRADOR_VENTA, JSON.stringify(borrador));
            if (borrador.origen.de > 1) notifications.show({ title: 'Varias facturas', message: `Este presupuesto no cabe en una sola forma libre: se harán ${borrador.origen.de} facturas, una tras otra.`, color: 'blue', autoClose: 8000 });
            router.push('/superuser/ventas?nueva=1');
        } catch { notifications.show({ message: 'No se pudo pasar el presupuesto al formulario de venta', color: 'red' }); }
    };

    if (error) return <div style={{ padding: '2rem', textAlign: 'center', color: '#fff' }}>{error}</div>;
    if (!presupuesto) return <div style={{ padding: '2rem', textAlign: 'center', color: '#fff' }}>Cargando presupuesto…</div>;
    return (
        <PresupuestoImprimible presupuesto={presupuesto} acciones={[
            { clave: 'factura', label: 'Pasar a factura', icono: IconReceiptTax, color: 'indigo', onClick: () => pasarA('FACTURA') },
            { clave: 'nota', label: 'Pasar a nota de entrega', icono: IconTruckDelivery, color: 'grape', onClick: () => pasarA('NOTA') },
            { clave: 'editar', label: 'Modificar', icono: IconEdit, color: 'blue', onClick: () => router.push(`/superuser/presupuestos/${params.id}/editar`) },
            { clave: 'todos', label: 'Ver todos', icono: IconList, color: 'dark', onClick: () => router.push('/superuser/presupuestos') },
            { clave: 'nuevo', label: 'Nuevo presupuesto', icono: IconPlus, color: 'teal', onClick: () => router.push('/superuser/presupuestos/nuevo') },
        ]} />
    );
}
