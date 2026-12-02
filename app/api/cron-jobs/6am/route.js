import { NextResponse } from 'next/server';
import {
    syncExchangeRates,
    checkHREvents,
    checkCxP, 
    checkCxC,
    liberarOrdenesExpiradas,
    limpiarFotosEmpaque,
    recordarTareas,
    avisarClientesCobro,
    avisarOperacion,
    podarNotificacionesViejas,
    podarEvidenciasBlob
} from './services';
import { notificarCabezas } from '@/app/handlers/notificar'; 

export const dynamic = 'force-dynamic';
export const maxDuration = 60; 

export async function GET(request) {
    const authHeader = request.headers.get('authorization');
    if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    try {
        console.log('--- CRON 6AM START ---');

        // Ejecución en paralelo mapeada
        const [ finanzas, rrhh, cxp, cxc, limpiezaInventario, limpiezaFotos, tareasRecordadas, clientesCobro, operacion, podaNotif, podaBlob ] = await Promise.allSettled([
            syncExchangeRates(),
            checkHREvents(),
            checkCxP(),
            checkCxC(),
            liberarOrdenesExpiradas(),
            limpiarFotosEmpaque(),
            recordarTareas(),
            avisarClientesCobro(),
            avisarOperacion(),
            podarNotificacionesViejas(),
            podarEvidenciasBlob()
        ]);

        const report = [];

        // 1. Finanzas
        if (finanzas.status === 'fulfilled' && finanzas.value.status === 'OK') {
            report.push(`✅ Tasas actualizadas: ${finanzas.value.msg}`);
            if (finanzas.value.msg.includes('OJO')) {
                await notificarCabezas({ title: '⚠️ Tasa BCV sin cambio de fecha', body: finanzas.value.msg, url: '/superuser', tag: `tasa-bcv-fecha-${Date.now()}` });
            }
        } else {
            const motivo = finanzas.status === 'fulfilled' ? finanzas.value.msg : finanzas.reason;
            report.push(`❌ Error Finanzas: ${motivo}`);
            await notificarCabezas({
                title: '🚨 No se pudo traer la tasa BCV de hoy',
                body: `El cron de las 6 a. m. falló tras 3 intentos (${motivo}). Al abrir el POS se intentará traerla de nuevo; si no, revisa la tasa.`,
                url: '/superuser',
                tag: `tasa-bcv-fallo-${Date.now()}`
            });
        }

        // 2. RRHH
        if (rrhh.status === 'fulfilled' && rrhh.value.length > 0) {
            const events = rrhh.value;
            for (const ev of events) {
                await notificarCabezas({
                    title: ev.type === 'CUMPLE' ? '🎂 Cumpleaños' : (ev.type === 'ANIVERSARIO' ? '🏆 Aniversario' : '⚠️ Doc. Empleado'),
                    body: ev.msg,
                    url: `/superuser/rrhh/empleados/${ev.id}`,
                    tag: `hr-${ev.id}-${Date.now()}`
                });
            }
            report.push(`✅ ${events.length} eventos de RRHH reportados.`);
        }

        // 3. Cuentas Por Pagar (CxP)
        if (cxp.status === 'fulfilled' && cxp.value.length > 0) {
            const docs = cxp.value;
            for (const doc of docs) {
                await notificarCabezas({
                    title: `🔴 CxP: ${doc.estadoTiempo}`,
                    body: `Debemos a ${doc.proveedor} (Fact: ${doc.documento})\nSaldo: ${doc.monto} ${doc.moneda}`,
                    url: `/superuser/cxp`,
                    tag: `cxp-${doc.id}-${Date.now()}`
                });
            }
            report.push(`✅ ${docs.length} alertas de CxP enviadas.`);
        }

        // 4. Cuentas Por Cobrar (CxC): resumen único diario en lugar de una notificación por cada factura
        if (cxc.status === 'fulfilled' && cxc.value.length > 0) {
            const docs = cxc.value;
            const vencidas = docs.filter((d) => d.diffDays < 0);
            const vencenHoy = docs.filter((d) => d.diffDays === 0);
            const porVencer = docs.filter((d) => d.diffDays > 0);
            const totalVencidoUsd = vencidas.reduce((acc, d) => {
                const m = Number(d.monto) || 0;
                return acc + (d.moneda === 'BS' ? m / (Number(d.tasaCambio) || 1) : m);
            }, 0);

            const partes = [];
            if (vencidas.length > 0) partes.push(`${vencidas.length} vencida(s) (~$${totalVencidoUsd.toFixed(2)})`);
            if (vencenHoy.length > 0) partes.push(`${vencenHoy.length} vence(n) hoy`);
            if (porVencer.length > 0) partes.push(`${porVencer.length} por vencer en los próximos 3 días`);

            await notificarCabezas({
                title: vencidas.length > 0
                    ? `🔴 CxC: ${vencidas.length} cuenta(s) vencida(s)`
                    : `🟡 CxC: ${docs.length} cuenta(s) por vencer`,
                body: partes.join(' · '),
                url: '/superuser/cxc',
                tipo: vencidas.length > 0 ? 'Alerta' : 'Info',
                tag: `cxc-resumen-${Date.now()}`,
            });
            report.push(`✅ Resumen CxC enviado (${vencidas.length} vencidas, ${vencenHoy.length} hoy, ${porVencer.length} próximas).`);
        }

        // 5. Limpieza de Inventario (Ventas abandonadas)
        if (limpiezaInventario.status === 'fulfilled') {
            const { canceladas, vencidosPorVerificar, esperando } = limpiezaInventario.value;
            if (esperando?.length > 0) {
                await notificarCabezas({
                    title: '🕵️ Pagos por verificar',
                    body: `${esperando.length} pedido(s) de la tienda esperan que confirmes el pago en el banco: ${esperando.slice(0, 5).join(', ')}. A las 72 horas se cancelan solos.`,
                    url: '/superuser/ventas',
                    tag: `pagos-por-verificar-${Date.now()}`
                });
                report.push(`⚠️ ${esperando.length} pedido(s) con pago por verificar (recordatorio enviado).`);
            }
            if (vencidosPorVerificar > 0) report.push(`⚠️ ${vencidosPorVerificar} pedido(s) por verificar se cancelaron por pasar 72 horas sin confirmar el pago.`);
            if (canceladas > 0) {
                await notificarCabezas({
                    title: `🛒 Limpieza Automática de Inventario`,
                    body: `Se anularon ${canceladas} pedido(s) de la tienda vencidos (retiro sin pagar >24h o pago sin verificar >72h). El stock volvió a los anaqueles.`,
                    url: `/superuser/ventas`,
                    tag: `limpieza-inv-${Date.now()}`
                });
                report.push(`✅ ${canceladas} ventas web expiradas canceladas. Stock devuelto.`);
            } else {
                report.push(`✅ Limpieza de inventario ejecutada (0 órdenes expiradas).`);
            }
        } else {
            report.push(`❌ Error en Limpieza Inventario: ${limpiezaInventario.reason}`);
        }

        // 6. Limpieza de fotos de empaque (sin notificación push: es mantenimiento)
        if (limpiezaFotos.status === 'fulfilled') {
            const { borradasVencidas, borradasAbandonadas, errores } = limpiezaFotos.value;
            report.push(`✅ Fotos de empaque borradas: ${borradasVencidas} vencidas, ${borradasAbandonadas} de empaques abandonados${errores ? ` (${errores} pedido(s) con error, se reintenta mañana)` : ''}.`);
        } else {
            report.push(`❌ Error en limpieza de fotos de empaque: ${limpiezaFotos.reason}`);
        }

        // 7-9. Tareas del personal, recordatorios de cobro a clientes del portal y resumen de operación (los avisos los envía cada servicio)
        if (tareasRecordadas.status === 'fulfilled') report.push(`✅ Tareas: ${tareasRecordadas.value.tareas} recordada(s) a ${tareasRecordadas.value.personas} persona(s), ${tareasRecordadas.value.vencidas} vencida(s).`);
        else report.push(`❌ Error recordando tareas: ${tareasRecordadas.reason}`);
        if (clientesCobro.status === 'fulfilled') report.push(`✅ Clientes del portal avisados de vencimientos: ${clientesCobro.value.avisados}.`);
        else report.push(`❌ Error avisando cobros a clientes: ${clientesCobro.reason}`);
        if (operacion.status === 'fulfilled') report.push(`✅ Operación: ${operacion.value.stockBajo} producto(s) bajo mínimo, ${operacion.value.sinAsignar} pedido(s) sin asignar.`);
        else report.push(`❌ Error en resumen de operación: ${operacion.reason}`);
        if (podaNotif.status === 'fulfilled') report.push(`✅ Podado notificaciones >90d: ${podaNotif.value.borradasNotif} notificaciones y ${podaNotif.value.borradasLeidas} lecturas.`);
        else report.push(`❌ Error podando notificaciones: ${podaNotif.reason}`);
        if (podaBlob.status === 'fulfilled') {
            const { firmasBorradas, adjuntosChatBorrados, huerfanosBorrados, errores } = podaBlob.value;
            report.push(`✅ Podado evidencias Blob >90d: ${firmasBorradas} firma(s), ${adjuntosChatBorrados} adjunto(s) chat, ${huerfanosBorrados} huérfano(s)${errores ? ` (${errores} error(es))` : ''}.`);
        } else {
            report.push(`❌ Error podando evidencias Blob: ${podaBlob.reason}`);
        }

        console.log('--- CRON 6AM END ---');
        return NextResponse.json({ success: true, report });

    } catch (error) {
        console.error('CRON CRITICAL ERROR:', error);
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}