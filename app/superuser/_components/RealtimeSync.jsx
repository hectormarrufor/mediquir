'use client';

import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/hooks/useAuth';

const CANAL_OPERACION = 'mediquir-operacion';
const DEBOUNCE_MS = 300;

function construirKeysPorEvento(evento, payload = {}) {
    const ventaId = payload?.ventaId ? String(payload.ventaId) : null;
    const clienteId = payload?.clienteId ? String(payload.clienteId) : null;
    const compraId = payload?.compraId ? String(payload.compraId) : null;
    const productoId = payload?.productoId ? String(payload.productoId) : null;
    const presupuestoId = payload?.presupuestoId ? String(payload.presupuestoId) : null;
    const tareaId = payload?.tareaId ?? null;

    switch (evento) {
        case 'ventas:cambio': {
            const keys = [
                ['ventas'],
                ['dashboard'],
                ['vendedor'],
                ['por-aprobar'],
                ['por-aprobar-conteo'],
                ['por-imprimir'],
                ['por-imprimir-conteo'],
                ['ventas-cierre'],
                ['notas'],
                ['numeracion'],
                ['numeros-control'],
                ['correlativos-panel'],
                ['correlativos-pos'],
                ['control-previsto'],
                ['control-orden'],
                ['pago-vincular'],
                ['libros'],
                ['ventas-por-producto'],
                ['ventas-sin-producto'],
                ['anular-factura'],
                ['corregir-factura'],
                ['facturar-notas'],
                ['diferencial'],
            ];
            if (ventaId) {
                keys.push(['pedido-detalle', ventaId], ['notas-venta', ventaId], ['empaque', ventaId]);
            }
            if (payload?.afectaCxc) {
                keys.push(...construirKeysPorEvento('cxc:cambio', payload));
            }
            return keys;
        }
        case 'empaque:cambio': {
            const keys = [
                ['dashboard'],
                ['vendedor'],
                ['ventas', 'despachos-pendientes'],
                ['ventas', 'lista'],
                ['empaque-errores'],
                ['delivery-diferencias'],
                ['choferes-frecuentes'],
            ];
            if (ventaId) {
                keys.push(
                    ['pedido-detalle', ventaId],
                    ['empaque', ventaId],
                    ['empaque-resolver-nc', ventaId],
                );
            }
            return keys;
        }
        case 'cxc:cambio': {
            const keys = [
                ['cxc-libro'],
                ['cxc-grupos'],
                ['cxc-seguimiento'],
                ['cxc-transferencias'],
                ['cxc-buscar-retenciones'],
                ['cxc-recibo-factura'],
                ['cuentas'],
                ['comisiones'],
                ['clientes-de-vendedores'],
                ['clientes-auditoria'],
                ['vendedores-comision'],
                ['categoriasFinancieras'],
                ['recibos'],
                ['correlativos-panel'],
                ['libros'],
                ['pago-vincular'],
                ['dashboard'],
                ['movimientos'],
                ['balance'],
            ];
            if (ventaId) {
                keys.push(['pedido-detalle', ventaId], ['cxc-factura-detalle', ventaId]);
            }
            if (clienteId) {
                keys.push(['cliente', clienteId]);
            }
            return keys;
        }
        case 'tareas:cambio': {
            const keys = [['tareas']];
            if (tareaId !== null && tareaId !== undefined) {
                const numId = Number(tareaId);
                const strId = String(tareaId);
                if (Number.isFinite(numId)) {
                    keys.push(['tarea', numId], ['tarea-comentarios', numId]);
                }
                keys.push(['tarea', strId], ['tarea-comentarios', strId]);
            }
            return keys;
        }
        case 'pagos:cambio':
            return [
                ['pagos-recibidos'],
                ['pagos-intentos'],
                ['pago-vincular'],
                ['dashboard'],
                ['ventas'],
                ['cxc-libro'],
            ];
        case 'compras:cambio': {
            const keys = [
                ['historial-compras'],
                ['compras-pendientes'],
                ['retenciones-compras'],
                ['cuentas'],
                ['compras'],
                ['correlativos-panel'],
                ['proximo-comprobante'],
                ['comprobante-retencion'],
                ['libros'],
                ['dashboard'],
                ['movimientos'],
                ['balance'],
            ];
            if (compraId) keys.push(['compra-detalle', compraId]);
            return keys;
        }
        case 'clientes:cambio': {
            const keys = [['clientes'], ['clientes-pos']];
            if (clienteId) keys.push(['cliente', clienteId]);
            return keys;
        }
        case 'presupuestos:cambio': {
            const keys = [['presupuestos'], ['presupuesto']];
            if (presupuestoId) keys.push(['presupuesto', presupuestoId]);
            return keys;
        }
        case 'inventario:cambio': {
            const keys = [
                ['productos'],
                ['productos-pos'],
                ['productos-compra'],
                ['productos-corregir-factura'],
                ['productos-facturar-notas'],
                ['inventario'],
                ['consultor-precios'],
                ['auditoria-stock'],
                ['codigos-barras'],
                ['salidas-inventario'],
                ['clasificacion'],
                ['ventas-sin-producto'],
                ['productos-sin-producto'],
                ['categorias'],
                ['marcas'],
                ['grupos'],
                ['tags'],
            ];
            if (productoId) {
                keys.push(['producto', productoId], ['cardex-movimientos', productoId]);
            }
            return keys;
        }
        case 'correlativos:cambio':
            return [
                ['correlativos-panel'],
                ['correlativos-pos'],
                ['numeracion'],
                ['numeros-control'],
                ['control-previsto'],
                ['control-orden'],
            ];
        case 'proveedores:cambio':
            return [['proveedores'], ['proveedores-compra']];
        case 'rrhh:cambio':
            return [
                ['rrhh'],
                ['pagos-empleados'],
                ['pagos-empleados-lista'],
                ['personal-asignable'],
                ['tareas-asignables'],
                ['rrhh-departamentos-opciones'],
                ['rrhh-puestos-opciones'],
                ['users-opciones'],
            ];
        case 'config:cambio':
            return [['superuser-permissions'], ['bcv']];
        case 'facturacion:cambio': {
            const keys = [['ventas'], ['dashboard'], ['correlativos-panel'], ['facturacion-digital']];
            if (ventaId) keys.push(['pedido-detalle', ventaId]);
            return keys;
        }
        case 'notificacion:nueva':
            return [['notificaciones']];
        default:
            return [];
    }
}

const EVENTOS = [
    'ventas:cambio',
    'empaque:cambio',
    'cxc:cambio',
    'tareas:cambio',
    'pagos:cambio',
    'compras:cambio',
    'clientes:cambio',
    'presupuestos:cambio',
    'inventario:cambio',
    'correlativos:cambio',
    'proveedores:cambio',
    'rrhh:cambio',
    'config:cambio',
    'facturacion:cambio',
    'notificacion:nueva',
];

// Sincronización silenciosa en tiempo real por dominio para /superuser.
// Invalida únicamente queries activas (refetchType: 'active') de lo que cada usuario tiene en pantalla.
export default function RealtimeSync() {
    const queryClient = useQueryClient();
    const { userId, isAdmin } = useAuth();
    const userIdRef = useRef(userId);
    const isAdminRef = useRef(isAdmin);
    userIdRef.current = userId;
    isAdminRef.current = isAdmin;

    const timersRef = useRef({});
    const pendingKeysRef = useRef({});
    const ocultoDesdeRef = useRef(0);

    useEffect(() => {
        if (typeof window === 'undefined') return undefined;

        const invalidarGrupo = (grupo, queryKeys) => {
            if (!pendingKeysRef.current[grupo]) {
                pendingKeysRef.current[grupo] = new Map();
            }
            for (const qk of queryKeys) {
                pendingKeysRef.current[grupo].set(JSON.stringify(qk), qk);
            }
            if (timersRef.current[grupo]) clearTimeout(timersRef.current[grupo]);
            timersRef.current[grupo] = setTimeout(() => {
                delete timersRef.current[grupo];
                const lista = Array.from(pendingKeysRef.current[grupo]?.values() || []);
                delete pendingKeysRef.current[grupo];
                for (const queryKey of lista) {
                    queryClient.invalidateQueries({ queryKey, refetchType: 'active' });
                }
            }, DEBOUNCE_MS);
        };

        const despacharEvento = (evento, payload) => {
            if (evento === 'tareas:cambio' && payload?.actorId !== undefined && payload?.actorId !== null) {
                const uid = Number(userIdRef.current);
                if (uid && Number(payload.actorId) === uid) return;

                const esAdminTareas = Boolean(isAdminRef.current) || Boolean(queryClient.getQueryData(['tareas'])?.yo?.esAdmin);
                const esGeneral = Boolean(payload.esGeneral) || payload.asignadoAId === null;
                const meAfecta = esAdminTareas
                    || esGeneral
                    || (uid && (
                        Number(payload.asignadoAId) === uid
                        || Number(payload.asignadoAnteriorId) === uid
                        || Number(payload.creadoPorId) === uid
                    ));
                if (!meAfecta) return;

                const esNuevaParaMi = uid && (
                    (payload.motivo === 'creada' && (Number(payload.asignadoAId) === uid || esGeneral))
                    || (payload.motivo === 'editada' && Number(payload.asignadoAId) === uid && Number(payload.asignadoAnteriorId) !== uid)
                );
                if (esNuevaParaMi && payload.tareaId) {
                    window.dispatchEvent(new CustomEvent('mediquir:tarea-nueva', {
                        detail: { tareaId: Number(payload.tareaId), motivo: payload.motivo, esGeneral },
                    }));
                }
            }

            const keys = construirKeysPorEvento(evento, payload);
            if (!keys.length) return;
            invalidarGrupo(evento, keys);
        };

        // Respaldo con mensajes del Service Worker (Web Push existente)
        const alMensajeSw = (event) => {
            if (event.data?.type === 'NUEVA_NOTIFICACION') {
                despacharEvento('notificacion:nueva');
                despacharEvento('empaque:cambio');
                despacharEvento('ventas:cambio');
            }
        };
        const sw = 'serviceWorker' in navigator ? navigator.serviceWorker : null;
        sw?.addEventListener('message', alMensajeSw);

        // Respaldo al regresar a la pestaña después de >15 segundos oculta
        const alCambiarVisibilidad = () => {
            if (document.hidden) {
                ocultoDesdeRef.current = Date.now();
            } else if (ocultoDesdeRef.current && Date.now() - ocultoDesdeRef.current > 15_000) {
                ocultoDesdeRef.current = 0;
                despacharEvento('notificacion:nueva');
                despacharEvento('ventas:cambio', { afectaCxc: true });
                despacharEvento('correlativos:cambio');
                despacharEvento('tareas:cambio');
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
                    for (const ev of EVENTOS) {
                        canal.bind(ev, (payload) => despacharEvento(ev, payload));
                    }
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
            pendingKeysRef.current = {};
            if (canal) {
                canal.unbind_all();
                pusher?.unsubscribe(CANAL_OPERACION);
            }
            pusher?.disconnect();
        };
    }, [queryClient]);

    return null;
}
