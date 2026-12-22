'use client';

import { notifications } from '@mantine/notifications';

/**
 * Genera (o reutiliza si ya existe) el recibo de pago de una nota de débito
 * y lo abre en una pestaña nueva lista para imprimir.
 */
export async function abrirReciboNota(notaId) {
    // Abrir la pestaña en el mismo clic evita que el navegador la bloquee.
    const ventana = window.open('', '_blank');
    try {
        const res = await fetch('/api/finanzas/cxc/recibo', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ notaId }),
        });
        const cuerpo = await res.json().catch(() => null);
        if (!res.ok) throw new Error(cuerpo?.error || 'No se pudo generar el recibo');
        const url = `/superuser/recibos/${cuerpo.id}`;
        if (ventana) ventana.location.href = url;
        else window.open(url, '_blank');
        notifications.show({
            color: 'teal',
            message: cuerpo.yaExistia ? `Recibo N.º ${cuerpo.numero} (ya existía)` : `Recibo N.º ${cuerpo.numero} generado`,
        });
    } catch (e) {
        if (ventana) ventana.close();
        notifications.show({ color: 'red', title: 'No se generó el recibo', message: e.message });
    }
}
