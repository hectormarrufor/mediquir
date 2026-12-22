'use client';

import React, { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import FacturaFormaLibre from '@/app/superuser/ventas/imprimir/[id]/FacturaFormaLibre';
import ControlFiscalPaso from '@/app/superuser/ventas/_components/ControlFiscalPaso';
import ConfirmarFormaControl, { useControlPrevisto } from '@/app/superuser/ventas/_components/ConfirmarFormaControl';
import { useControlFiscal, usePausaListo } from '@/app/superuser/ventas/_lib/useControlFiscal';
import { fechaCaracas } from '@/app/constants/hora';
import { useAuth } from '@/hooks/useAuth';
import { lineasTasaBcv, textoSuperiorNota } from '@/app/constants/notasTexto';
import { CONFIG_FISCAL } from '@/app/constants/empresa';

// Nota de crédito o de débito impresa sobre la misma forma libre preimpresa que las facturas.
// Al imprimirla se le asigna el número de control (el correlativo de la forma libre, compartido con las facturas).
export default function ImprimirNota() {
    const { id } = useParams();
    const { rolUsuario } = useAuth();
    const [nota, setNota] = useState(null);
    const [cargando, setCargando] = useState(true);
    const guia = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('guia') === '1';

    useEffect(() => {
        fetch(`/api/notas/${id}`).then((r) => r.json()).then(setNota).catch(() => setNota(null)).finally(() => setCargando(false));
    }, [id]);

    // Con ?guia=1 solo se revisa cómo cae sobre la forma: no se asigna número de control ni se imprime solo
    const pendiente = Boolean(nota?.aprobacionPendiente); // nota de un vendedor por aprobar: no se imprime todavía
    const necesitaControl = Boolean(nota && !nota.error && nota.origen === 'VENTA' && nota.estado === 'EMITIDA' && !guia && !pendiente);
    // El control se asigna AL IMPRIMIR y solo después de que quien imprime verifica que la forma en la impresora lleva ese mismo número
    const [confirmado, setConfirmado] = useState(null);
    const [decisionHueco, setDecisionHueco] = useState(null); // lo que se decidió ante un número de control hueco
    const previsto = useControlPrevisto(necesitaControl && !nota?.numeroControl);
    const ctl = useControlFiscal({ origen: 'NOTA', id, activo: necesitaControl && confirmado !== null, decision: decisionHueco });
    const listoVisto = usePausaListo(necesitaControl && ctl.estado === 'listo' && ctl.control === confirmado); // «¡Listo! Número de control asignado»
    const controlAVerificar = ctl.estado === 'listo' ? ctl.control : (nota?.numeroControl || previsto);
    const hayQueConfirmar = necesitaControl && (confirmado === null || (ctl.estado === 'listo' && ctl.control !== confirmado));

    useEffect(() => {
        if (!nota || nota.error || cargando || guia || pendiente) return undefined;
        if (necesitaControl && (confirmado === null || ctl.estado !== 'listo' || ctl.control !== confirmado || !listoVisto)) return undefined; // primero se verifica la forma, se asigna el control y se muestra
        const temporizador = setTimeout(() => window.print(), 800);
        return () => clearTimeout(temporizador);
    }, [nota, cargando, guia, pendiente, necesitaControl, ctl.estado, ctl.control, confirmado, listoVisto]);

    if (cargando) return <div style={{ padding: '2rem', textAlign: 'center' }}>Cargando nota para imprimir...</div>;
    if (!nota || nota.error) return <div style={{ padding: '2rem', textAlign: 'center' }}>{nota?.error || 'Nota no encontrada.'}</div>;
    if (nota.origen !== 'VENTA') return <div style={{ padding: '2rem', textAlign: 'center' }}>Solo se imprimen las notas que emite la empresa (las de proveedores se registran, no se imprimen).</div>;
    if (pendiente) return <div style={{ padding: '2rem', textAlign: 'center' }}>Esta nota está por aprobar: se podrá imprimir cuando la apruebe administración.</div>;
    if (nota.estado !== 'EMITIDA') return <div style={{ padding: '2rem', textAlign: 'center' }}>Esta nota está anulada.</div>;
    if (hayQueConfirmar) return <ConfirmarFormaControl tipo={nota.tipo === 'CREDITO' ? 'Nota de crédito' : 'Nota de débito'} documento={nota.numeroDocumento} origen="NOTA" idDocumento={id} control={controlAVerificar} nuevo={!nota.numeroControl} onConfirmar={(c, d) => { setDecisionHueco(d || null); setConfirmado(c); }} onCancelar={() => { if (window.history.length > 1) window.history.back(); else window.close(); }} />;
    if (necesitaControl && ctl.estado !== 'listo') return <ControlFiscalPaso estado={ctl.estado} mensaje={ctl.mensaje} onReintentar={() => ctl.asignar(false)} />;
    if (necesitaControl && !listoVisto) return <ControlFiscalPaso estado="listo" control={ctl.control} nuevo={ctl.nuevo} />;

    const esCredito = nota.tipo === 'CREDITO';
    const control = ctl.control || nota.numeroControl;
    // La forma de la factura espera un documento con estos datos: se arma uno a partir de la nota
    const documento = {
        numeroDocumento: nota.numeroDocumento, numeroControl: control, moneda: nota.moneda, tasaCambio: nota.tasaCambio,
        montoIva: nota.montoIva, totalFinal: nota.totalFinal, condicionPago: 'Contado', fechaVencimiento: null,
        createdAt: `${nota.fecha}T16:00:00Z`, // mediodía de Caracas: así la fecha impresa no se corre un día
        cliente: nota.cliente,
        detalles: (nota.detalles || []).map((d) => ({ producto: { codigo: d.productoCodigo || '', nombre: d.descripcion, marca: d.marcaNombre ? { nombre: d.marcaNombre } : null }, precioUnitario: d.precioUnitario, cantidad: d.cantidad, subtotal: d.subtotal, aplicaIva: d.aplicaIva })),
    };
    // Facturas que afecta (las notas anteriores a las "varias facturas" solo tienen la principal)
    const facturas = nota.facturasAfectadas?.length ? nota.facturasAfectadas : [{ numeroDocumento: nota.venta?.numeroDocumento, fecha: fechaCaracas(nota.venta?.createdAt) }];
    const reasignar = !guia
        ? () => { if (window.confirm('¿La forma libre se dañó? Se toma el siguiente número de control y el actual queda sin usar.')) ctl.asignar(true); }
        : null;

    return (
        <FacturaFormaLibre
            venta={documento}
            guia={guia}
            titulo={esCredito ? 'Nota de Crédito' : 'Nota de Débito'}
            referencia=""
            textoSuperior={textoSuperiorNota({ tipo: nota.tipo, cliente: nota.cliente?.nombre, fecha: nota.fecha, creadaEn: nota.createdAt, facturas, motivo: nota.motivo, estacion: CONFIG_FISCAL.estacion })}
            lineasExtra={lineasTasaBcv(nota)}
            etiquetaCondicion="Motivo"
            condicionTexto={String(nota.motivo || '').slice(0, 90)}
            sinVence
            onReasignarControl={reasignar}
        />
    );
}
