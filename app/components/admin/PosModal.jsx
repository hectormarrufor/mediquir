'use client';

import { nombreConMarca } from '@/app/constants/nombreConMarca';
import React, { useState, useEffect, useMemo, useRef, useDeferredValue } from 'react';
import { 
    Modal, Button, Group, Title, TextInput, NumberInput, 
    Select, Paper, Stack, Grid, Table, ActionIcon, 
    Text, Divider, Badge, Checkbox, Box, ScrollArea, Avatar, ThemeIcon, Textarea,
    Alert, SegmentedControl, SimpleGrid, CloseButton, UnstyledButton, Switch, Tooltip
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { useQuery, useQueryClient } from '@tanstack/react-query'; // 🔥 AÑADIDO useQueryClient
import { useMediaQuery, useViewportSize } from '@mantine/hooks';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import {
    IconTrash, IconPlus, IconMinus, IconExchange,
    IconPackage, IconPackageOff, IconReceiptTax, IconCheck, IconTag,
    IconZoomIn, IconZoomOut, IconEdit, IconArrowBackUp, IconFileInvoice,
    IconSearch, IconShoppingCart, IconChevronRight, IconPrinter, IconSparkles
} from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import PrecioVisual from '../ui/PrecioVisual'; 
import SelectorRetencion, { validarRetencion } from './SelectorRetencion';
import { useAuth } from '@/hooks/useAuth';
import { MEMBRETE_MEDIQUIR } from '@/app/constants/empresa';
import { numeroALetras } from '@/app/utils/numeroALetras';
import { calcularFactura, aBolivares, aDolares, precioPorTarifa } from '@/app/constants/facturacion';
import { CONFIG_FISCAL } from '@/app/constants/empresa';
import { buscarProductos } from '@/app/helpers/busquedaProductos';
import { lineasDeRenglon, repartirEnFacturas } from '@/app/constants/lineasFactura';
import { presentacionesDe, presentacionDe } from '@/app/constants/presentaciones';
import { fechaCaracas, formatearFecha } from '@/app/constants/hora';
import { CONTENIDO_SIN_RELLENO } from '@/app/components/ui/modalMovil';
import CantidadProductoModal from '@/app/components/ui/CantidadProductoModal';
import { esSinRif, formatearIdentificacion } from '@/app/constants/identificacion';
import { accionTrasCerrarOverlay, useOverlayAtras } from '@/app/helpers/navegacionAtras';
import { estaEnFalla, estadoAuditoriaProducto, ETIQUETA_AUDITORIA, COLOR_AUDITORIA } from '@/app/constants/estadoInventario';
import ReportarFallaModal from '@/app/superuser/inventario/_components/ReportarFallaModal';

const ImportarPresupuestoIA = dynamic(() => import('./ImportarPresupuestoIA'), { ssr: false });

function NombreFicticioEditable({ valor, onCommit, compact = false }) {
    const [editando, setEditando] = useState(false);
    const [txt, setTxt] = useState(valor);
    useEffect(() => { setTxt(valor); }, [valor]);

    const confirmar = () => {
        const limpio = String(txt || '').trim();
        setEditando(false);
        if (limpio && limpio !== valor) onCommit(limpio);
        else setTxt(valor);
    };

    if (editando) {
        return (
            <Group gap={4} wrap="nowrap" style={{ flex: 1, minWidth: 140 }}>
                <TextInput
                    size="xs"
                    value={txt}
                    onChange={(e) => setTxt(e.currentTarget.value)}
                    onBlur={confirmar}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') { e.preventDefault(); confirmar(); }
                        if (e.key === 'Escape') { e.preventDefault(); setTxt(valor); setEditando(false); }
                    }}
                    autoFocus
                    onFocus={(e) => e.currentTarget.select()}
                    style={{ flex: 1, minWidth: 0 }}
                    aria-label="Editar nombre del renglón ficticio"
                />
                <ActionIcon
                    size="xs"
                    color="teal"
                    variant="light"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={confirmar}
                    aria-label="Guardar nombre"
                >
                    <IconCheck size={13} />
                </ActionIcon>
            </Group>
        );
    }

    return (
        <UnstyledButton
            onClick={() => setEditando(true)}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4, minWidth: 0, maxWidth: '100%', flex: '0 1 auto' }}
            title="Haz clic para modificar el nombre del renglón ficticio"
        >
            <Text
                fw={compact ? 700 : 600}
                fz={compact ? 12.5 : 'sm'}
                lineClamp={compact ? 2 : 1}
                lh={1.2}
                style={{ minWidth: 0 }}
            >
                {valor}
            </Text>
            <IconEdit size={compact ? 13 : 14} color="var(--mantine-color-grape-6)" style={{ flexShrink: 0 }} />
        </UnstyledButton>
    );
}

// Precio unitario editable de un renglón (solo administración). Se confirma al salir del campo o con Enter; no cambia el precio del producto,
// solo el de esta venta. Resaltado en naranja cuando difiere del precio del sistema.
function PrecioEditable({ valor, simbolo, editado, onCommit, onRestablecer, size = 'xs' }) {
    const [txt, setTxt] = useState(String(valor));
    useEffect(() => { setTxt(String(valor)); }, [valor]);
    const confirmar = () => {
        const n = Number(txt);
        if (n > 0) { if (n !== Number(valor)) onCommit(n); } else setTxt(String(valor));
    };
    return (
        <Group gap={2} wrap="nowrap" justify="flex-end">
            <NumberInput
                size={size} w={size === 'xs' ? 100 : 112} hideControls decimalScale={3} min={0} allowNegative={false} inputMode="decimal" aria-label="Precio unitario" value={txt} onChange={setTxt}
                prefix={simbolo === 'Bs' ? 'Bs ' : '$'} onBlur={confirmar}
                onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                styles={{ input: { textAlign: 'right', fontWeight: 600, ...(editado ? { borderColor: '#f08c00', backgroundColor: '#fff9db' } : {}) } }}
            />
            {editado && (
                <ActionIcon size={size === 'xs' ? 'sm' : 'lg'} variant="subtle" color="orange" title="Volver al precio del sistema" aria-label="Volver al precio del sistema" onClick={onRestablecer}>
                    <IconArrowBackUp size={size === 'xs' ? 14 : 18} />
                </ActionIcon>
            )}
        </Group>
    );
}

// modo="presupuesto": la misma pantalla de venta, pero solo para cotizar (no hay correlativo, pago ni inventario).
// Un presupuesto siempre cuenta el IVA de cada producto y el cliente es opcional.
// controlInicial: número de control con el que se abre (registrar la factura de un número que faltaba en la secuencia de la forma libre)
// presupuestoEditar: presupuesto ya guardado (con modo="presupuesto"): se carga para modificarlo y al guardar se actualiza el mismo número
// Altos del POS en la computadora: los paneles ocupan casi toda la pantalla y el carrito siempre deja lugar a 11 renglones (11 x ~34 px + encabezado)
const ALTO_PANELES = 'calc(100dvh - 108px)'; // pantalla completa: título (~44) + barra de la tasa (~40) + márgenes
const ALTO_CARRITO = 11 * 34 + 40;

export const BORRADOR_PRESUPUESTO = 'mediquir:borrador-presupuesto';
// Borrador de la venta que se está llenando: sobrevive a refrescar la página o cerrar el POS (se borra al asentar la venta o con «Empezar de cero»).
// Si viene de un presupuesto con más líneas de las que caben en una factura, trae `cola` (las facturas que faltan) y `origen` (de qué presupuesto).
export const BORRADOR_VENTA = 'mediquir:borrador-venta';

export default function PosModal({ opened, onClose, tasaBcv = 1, modo = 'venta', controlInicial = null, presupuestoEditar = null }) {
    useOverlayAtras(opened, onClose);
    const esPresupuesto = modo === 'presupuesto';
    const editando = esPresupuesto && presupuestoEditar ? presupuestoEditar : null;
    const queryClient = useQueryClient(); // 🔥 INSTANCIADO PARA INVALIDAR QUERIES
    const [carrito, setCarrito] = useState([]);
    const [cola, setCola] = useState([]); // facturas que faltan por hacer de un mismo presupuesto (cada una es un carrito)
    const [origen, setOrigen] = useState(null); // { numero, parte, de }: el presupuesto del que viene esta venta
    const [busquedaProducto, setBusquedaProducto] = useState('');
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [guardandoPresupuesto, setGuardandoPresupuesto] = useState(false);
    const router = useRouter();
    const [previewAbierto, setPreviewAbierto] = useState(false);
    
    const [modalFicticio, setModalFicticio] = useState(false);
    const [modalImportarIA, setModalImportarIA] = useState(false);
    const [fallaProd, setFallaProd] = useState(null);
    const formFicticio = useForm({
        initialValues: { nombre: 'Producto Genérico', precio: '', cantidad: 1, aplicaIva: true }
    });

    // 🔥 ESTADOS Y FORMULARIO PARA NUEVO CLIENTE EN CALIENTE 🔥
    const [modalCrearCliente, setModalCrearCliente] = useState(false);
    const formNuevoCliente = useForm({
        initialValues: {
            identificacion: '',
            nombre: '',
            telefono: '',
            email: '',
            direccion: '',
            notas: ''
        },
        validate: {
        }
    });

    const [zoomPreview, setZoomPreview] = useState(false); // teléfono: false = hoja completa (achicada), true = tamaño real para leer de cerca
    const [vista, setVista] = useState('productos'); // teléfono: 'productos' | 'carrito' | 'datos'

    const { userId, esVendedor, rolUsuario } = useAuth();
    const puedeEditarPrecio = rolUsuario === 'admin'; // el servidor ya obliga a un vendedor a cobrar por tarifa
    const puedeFijarPrecio = rolUsuario === 'admin' || esVendedor; // el precio de cada renglón se escribe a mano; el de un vendedor lo revisa jolexi antes de aprobar la venta
    // Por debajo de 62em (donde ya no caben las dos columnas) se usa el diseño de teléfono, a pantalla completa.
    // Se lee en el primer render (este componente solo se pinta en el navegador) para que no abra con el diseño de escritorio y salte.
    const isMobile = useMediaQuery('(max-width: 61.99em)', false, { getInitialValueInEffect: false });
    const { width: anchoVentana } = useViewportSize();
    // La vista previa es tamaño carta (8,5 in = 816 px): en el teléfono se achica al ancho de la pantalla
    const escalaHoja = Math.min(1, Math.max(0.3, ((anchoVentana || 816) - 16) / 816));

    const getImageUrl = (path) => {
        if (!path) return null;
        if (path.startsWith('http://') || path.startsWith('https://')) return path;
        const base = process.env.NEXT_PUBLIC_IMG_BASE || '';
        const cleanPath = path.replace(/^\/+/, '');
        const cleanBase = base.replace(/\/+$/, '');
        return `${cleanBase}/${cleanPath}`;
    };

    const fetchSelect = async (url) => {
        const res = await fetch(url);
        if (!res.ok) return [];
        return res.json();
    };

    const { data: productos } = useQuery({ queryKey: ['productos-pos'], queryFn: () => fetchSelect('/api/productos') });
    const { data: clientes } = useQuery({ queryKey: ['clientes-pos'], queryFn: () => fetchSelect('/api/clientes') });
    // Vendedores externos (a comisión): el POS avisa de quién es el cliente elegido y, si es de nadie, ofrece asignarlo
    const { data: datosVendExt } = useQuery({ queryKey: ['vendedores-comision-pos'], queryFn: async () => { const r = await fetch('/api/comisiones/vendedores'); return r.ok ? r.json() : { vendedores: [] }; } });
    const vendedoresExternos = (datosVendExt?.vendedores || []).filter((v) => v.activo);
    const [vendAsignar, setVendAsignar] = useState(null);
    const [asignandoVend, setAsignandoVend] = useState(false);
    const { data: correlativos } = useQuery({ queryKey: ['correlativos-pos'], queryFn: () => fetchSelect('/api/correlativos') });
    // Siguiente número de control libre de la forma libre (un vendedor no ve la numeración: ahí queda el formato de ejemplo)
    const { data: numeracion } = useQuery({ queryKey: ['numeracion-pos'], enabled: !esVendedor && !esPresupuesto, queryFn: async () => { const r = await fetch('/api/numeracion'); return r.ok ? r.json() : null; } });
    const siguienteControl = numeracion?.series?.find((x) => x.clave === 'CONTROL')?.siguiente || null;

    // Última factura de talonario cargada: solo de guía para la siguiente (el número y el control los trae el talonario, nunca se inventan)
    const { data: guiaTalonario } = useQuery({ queryKey: ['talonario-pos'], enabled: !esVendedor && !esPresupuesto, queryFn: async () => { const r = await fetch('/api/ventas/talonario'); return r.ok ? r.json() : null; } });

    const formVenta = useForm({
        initialValues: {
            clienteId: null,
            tipoPrecio: '', // sin tarifa predeterminada: el usuario TIENE que elegirla antes de agregar productos 
            conIva: true, // lo define el documento elegido: Factura = con IVA, Nota de entrega = sin IVA
            tipoDocumento: '', // 'FACTURA' | 'NOTA' — sin opción predeterminada: el operario TIENE que elegir
            condicionPago: '', // sin opción predeterminada: el operario TIENE que elegir Contado o Crédito antes de asentar
            diasCredito: 15, // solo a crédito: arranca con los días del cliente
            metodoPago: '', // sin método predeterminado: el usuario TIENE que elegirlo (cuando la venta es de contado) 
            referencia: '',
            tipoEntrega: '', // sin opción predeterminada: el usuario TIENE que elegir ('sitio' | 'pickup' | 'delivery')
            quienRetira: '',
            costoFlete: '',
            numeroDocumento: '',
            numeroControl: '',
            facturaTalonario: false, // factura hecha a mano en un talonario: su número y su control se escriben (solo administración)
            fechaEmision: '', // vacía = hoy; solo administración (copiar un documento que el sistema anterior emitió otro día)
            validoDias: 15, // solo presupuesto
            notas: ''       // solo presupuesto
        }
    });

    // Borrador: si la página se refresca por accidente (o se cierra el POS), el formulario y el carrito se recuperan.
    // En el presupuesto nuevo se borra al guardar o al salir con «Cerrar»; en la venta, al asentarla o con «Empezar de cero».
    const claveBorrador = esPresupuesto ? BORRADOR_PRESUPUESTO : BORRADOR_VENTA;
    const guardaBorrador = !editando && !controlInicial;
    const [borradorListo, setBorradorListo] = useState(false);
    // Datos de contacto del cliente elegido, editables en el mismo formulario al hacer una factura (se guardan en el cliente al revisar la venta)
    const [datosCli, setDatosCli] = useState({ direccion: '', telefono: '', email: '', identificacion: '' });
    // Cliente sin vendedor externo: hay que decidir (elegir uno de los 5 vendedores a comisión o «No tiene vendedor externo»). 'NINGUNO' = ya se decidió que no tiene.
    const [vendExtDecision, setVendExtDecision] = useState(null);
    useEffect(() => {
        if (!guardaBorrador || !opened) return;
        try {
            const b = JSON.parse(localStorage.getItem(claveBorrador) || 'null');
            if (b) {
                if (b.form) formVenta.setValues({ ...formVenta.values, ...b.form });
                if (Array.isArray(b.carrito)) setCarrito(b.carrito);
                if (Array.isArray(b.cola)) setCola(b.cola);
                if (b.origen) setOrigen(b.origen);
                if (!esPresupuesto && (b.carrito?.length || b.cola?.length)) {
                    notifications.show({
                        title: b.origen ? `Presupuesto ${b.origen.numero}${b.origen.de > 1 ? ` · factura ${b.origen.parte} de ${b.origen.de}` : ''}` : 'Venta recuperada',
                        message: b.origen && !b.form?.clienteId ? 'Elige el cliente a quien se le hace el documento. Puedes cambiar renglones y precios.' : 'Seguías llenando esta venta: sus datos se recuperaron. Para borrarlos usa «Empezar de cero».',
                        color: 'blue', autoClose: 8000,
                    });
                }
            }
        } catch { /* sin borrador legible: se empieza en blanco */ }
        setBorradorListo(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [guardaBorrador, opened]);
    useEffect(() => {
        if (!guardaBorrador || !borradorListo) return;
        try {
            const vacio = esPresupuesto ? (carrito.length === 0 && !formVenta.values.clienteId && !formVenta.values.notas) : (carrito.length === 0 && cola.length === 0);
            if (vacio) localStorage.removeItem(claveBorrador);
            else localStorage.setItem(claveBorrador, JSON.stringify({ form: formVenta.values, carrito, cola, origen }));
        } catch { /* almacenamiento lleno o bloqueado: no pasa nada */ }
    }, [guardaBorrador, borradorListo, carrito, cola, origen, formVenta.values]);

    // Borra el documento que se está llenando y deja la pantalla como nueva
    const hayAlgoQueBorrar = guardaBorrador && (carrito.length > 0 || cola.length > 0 || Boolean(formVenta.values.clienteId) || Boolean(formVenta.values.notas));
    const empezarDeCero = () => {
        if (!window.confirm('¿Empezar de cero? Se borra el carrito y los datos de este documento (no se puede deshacer).')) return;
        try { localStorage.removeItem(claveBorrador); } catch { /* sin almacenamiento */ }
        setCarrito([]); setCola([]); setOrigen(null);
        formVenta.reset();
        setVista('productos');
    };
    const botonCero = hayAlgoQueBorrar && (
        (isMobile && esPresupuesto) ? (
            <ActionIcon size="md" variant="light" color="red" onClick={empezarDeCero} title="Empezar de cero" aria-label="Empezar de cero">
                <IconTrash size={15} />
            </ActionIcon>
        ) : (
            <Button size="compact-sm" variant="light" color="red" leftSection={<IconTrash size={14} />} onClick={empezarDeCero}>Empezar de cero</Button>
        )
    );
    const botonImportarIA = esPresupuesto && (
        <Button
            size={isMobile ? 'xs' : 'compact-sm'}
            variant="light"
            color="indigo"
            leftSection={<IconSparkles size={isMobile ? 14 : 15} />}
            onClick={() => setModalImportarIA(true)}
            style={{ flexShrink: 0 }}
        >
            {isMobile ? 'Importar PDF / Excel' : 'Importar PDF / Excel (IA)'}
        </Button>
    );

    // Abierto desde «Números de control»: es una factura (con IVA) y lleva ese número de control
    useEffect(() => {
        if (!opened || !controlInicial) return;
        formVenta.setFieldValue('conIva', true);
        formVenta.setFieldValue('tipoDocumento', 'FACTURA');
        formVenta.setFieldValue('numeroControl', controlInicial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [opened, controlInicial]);

    // Presupuesto guardado: se cargan sus renglones (precios fijos como estaban, en su moneda), cliente, vigencia y observaciones.
    // Los presupuestos en $ sacados antes con una tarifa en Bs guardaron sus precios en $: se abren con la tarifa equivalente en $.
    useEffect(() => {
        if (!opened || !editando) return;
        const enBs = editando.moneda === 'BS';
        const tarifa = enBs
            ? (['precio4', 'precio5'].includes(editando.tarifa) ? editando.tarifa : 'precio4')
            : ({ precio4: 'precio7', precio5: 'precio6', precio1: 'precio7' }[editando.tarifa] || editando.tarifa || 'precio7');
        formVenta.setValues({ ...formVenta.values, clienteId: editando.clienteId ? String(editando.clienteId) : null, tipoPrecio: tarifa, validoDias: editando.validoDias || 15, notas: editando.notas || '' });
        setCarrito((editando.renglones || []).map((r, i) => {
            const base = { clave: `ed-${i}`, presentacion: 'UNIDAD', unidadesPorPres: 1, cantidadPres: r.cantidad, cantidad: r.cantidad, precio: Number(r.precioUnitario), precioManual: true, simbolo: enBs ? 'Bs' : '$', tieneDescuento: false, afectaInventario: false };
            if (r.productoId) return { ...base, id: r.productoId, nombre: r.nombre, codigo: r.codigo, marcaNombre: r.marca || undefined, porcentajeIva: Number(r.porcentajeIva) || 0, isFicticio: false, afectaInventario: true };
            return { ...base, id: `ficticio-ed-${i}`, nombre: r.nombre, codigo: r.codigo || '1010', aplicaIva: Boolean(r.aplicaIva), isFicticio: true };
        }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [opened, editando?.id]);

    // El documento se ELIGE (Factura o Nota de entrega; al detal, Factura o Venta rápida) y el IVA lo sigue: factura = con IVA, nota = sin IVA.
    const docElegido = formVenta.values.tipoDocumento;
    const faltaDocumento = !esPresupuesto && !docElegido;
    const tipoDocumentoActual = esPresupuesto
        ? 'FACTURA'
        : (docElegido === 'FACTURA' ? 'FACTURA' : (docElegido === 'NOTA' ? 'NOTA DE ENTREGA' : 'SIN ELEGIR'));
    useEffect(() => {
        if (docElegido === 'FACTURA') formVenta.setFieldValue('conIva', true);
        else if (docElegido === 'NOTA') formVenta.setFieldValue('conIva', false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [docElegido]);

    // ---- Tarifa: el precio sobre el que se basa la venta. Se ELIGE (sin opción predeterminada) antes de agregar productos y no se cambia con el carrito lleno,
    //      para que un precio escrito a mano nunca se altere por cambiar de tarifa. Factura: solo P4/P5 (bolívares). Presupuesto y nota de entrega: P7/P6 (dólares) o P4/P5.
    const TARIFAS_FACTURA = ['precio4', 'precio5'];
    const esFactura = tipoDocumentoActual === 'FACTURA';
    const esFacturaDoc = !esPresupuesto && esFactura;
    const talonario = esFacturaDoc && puedeEditarPrecio && Boolean(formVenta.values.facturaTalonario);
    const hoyStr = fechaCaracas();
    const fechaEmisionVal = (!esPresupuesto && puedeEditarPrecio && formVenta.values.fechaEmision) ? String(formVenta.values.fechaEmision).trim() : '';
    const usaFechaAnterior = Boolean(fechaEmisionVal && /^\d{4}-\d{2}-\d{2}$/.test(fechaEmisionVal) && fechaEmisionVal < hoyStr);
    const { data: datosTasaFecha, isFetching: cargandoTasaFecha } = useQuery({
        queryKey: ['bcv-por-fecha', fechaEmisionVal],
        enabled: opened && usaFechaAnterior,
        staleTime: 5 * 60 * 1000,
        queryFn: async () => {
            const r = await fetch(`/api/bcv/obtener-por-fecha?fecha=${encodeURIComponent(fechaEmisionVal)}`);
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error || 'No se pudo consultar la tasa BCV');
            return d;
        },
    });
    const tasaFecha = usaFechaAnterior ? (Number(datosTasaFecha?.vigente?.monto) || 0) : 0;
    const sinTasaFecha = usaFechaAnterior && !cargandoTasaFecha && !(tasaFecha > 0);
    const tasaActiva = usaFechaAnterior ? tasaFecha : Number(tasaBcv || 0);
    const faltaFechaTalonario = talonario && !fechaEmisionVal;

    const tarifasPermitidas = esFacturaDoc ? TARIFAS_FACTURA : ['precio7', 'precio6', 'precio4', 'precio5', ...(puedeEditarPrecio && !esPresupuesto ? ['precio1'] : [])];
    const tarifaActual = formVenta.values.tipoPrecio;
    const faltaTarifa = !tarifaActual || !tarifasPermitidas.includes(tarifaActual);
    const entregaElegida = formVenta.values.tipoEntrega;
    const faltaEntrega = !esPresupuesto && !entregaElegida;
    // El tipo de venta (MAYOR vs DETAL) NO depende de la tarifa de precio:
    // es MAYOR si es a crédito o si requiere empaque y despacho (pickup / delivery).
    // Es DETAL cuando es de contado y entrega inmediata en sitio.
    const tipoVenta = (
        formVenta.values.condicionPago === 'Credito'
        || (entregaElegida && entregaElegida !== 'sitio')
    ) ? 'MAYOR' : 'DETAL';

    const faltantesInicio = !esPresupuesto
        ? [
            faltaDocumento && 'documento (Factura o Nota)',
            faltaFechaTalonario && 'fecha de emisión de la factura manual',
            (usaFechaAnterior && cargandoTasaFecha) && 'esperar la tasa BCV de esa fecha',
            sinTasaFecha && 'una fecha con tasa BCV registrada',
            faltaEntrega && 'método de entrega',
            faltaTarifa && 'tarifa',
        ].filter(Boolean)
        : [faltaTarifa && 'tarifa'].filter(Boolean);
    const motivoSinAgregar = faltantesInicio.length
        ? `Completa primero: ${faltantesInicio.join(', ')} antes de agregar productos`
        : null;
    const tarifaBloqueada = !origen && carrito.length > 0 && !faltaTarifa;
    // Si la tarifa elegida no vale para el documento (p. ej. P7 en una factura) y el carrito está vacío, se borra para que se vuelva a elegir
    useEffect(() => {
        if (tarifaActual && !tarifasPermitidas.includes(tarifaActual) && carrito.length === 0) formVenta.setFieldValue('tipoPrecio', '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tarifaActual, esFacturaDoc, carrito.length]);
    // Cambiar tarifa: si viene de un presupuesto (`origen`), se permite cambiar la tarifa sin vaciar el carrito y se recalculan los renglones
    const cambiarTarifa = (v) => {
        const nueva = v || '';
        if (origen && nueva && nueva !== formVenta.values.tipoPrecio) {
            setCarrito((prev) => prev.map((it) => ({ ...it, precioManual: false })));
            if (cola.length > 0 && productos) {
                const nuevaEsBs = ['precio1', 'precio4', 'precio5'].includes(nueva);
                setCola((prev) => prev.map((grupo) => grupo.map((it) => {
                    if (it.isFicticio) {
                        const nuevoSimbolo = nuevaEsBs ? 'Bs' : '$';
                        const precio = (it.simbolo && it.simbolo !== nuevoSimbolo && tasaActiva > 0)
                            ? (nuevaEsBs ? aBolivares(it.precio, tasaActiva) : aDolares(it.precio, tasaActiva))
                            : it.precio;
                        return { ...it, precio, simbolo: nuevoSimbolo };
                    }
                    const prod = productos.find((p) => p.id === it.id);
                    if (!prod) return { ...it, precioManual: false };
                    const info = calcularPrecioInfo(prod, nueva);
                    return { ...it, precio: info.precio, precioManual: false, simbolo: info.simbolo, tieneDescuento: info.tieneDescuento, porcentajeDescuento: info.porcentajeDescuento };
                })));
            }
        }
        formVenta.setFieldValue('tipoPrecio', nueva);
    };
    // Cambiar de documento: si pasa a ser FACTURA y el carrito ya tiene productos con una tarifa en dólares, no se deja (hay que vaciar el carrito),
    // salvo si viene de un presupuesto (`origen`), en cuyo caso se pasa a su tarifa equivalente en bolívares (P4 o P5).
    const cambiarDocumento = (v) => {
        if (v === 'FACTURA' && tarifaActual && !TARIFAS_FACTURA.includes(tarifaActual)) {
            if (origen) {
                const equivBs = tarifaActual === 'precio6' ? 'precio5' : 'precio4';
                cambiarTarifa(equivBs);
                formVenta.setFieldValue('tipoDocumento', v);
                return;
            }
            if (carrito.length > 0) {
                return notifications.show({ color: 'red', title: 'No se puede cambiar a Factura', message: 'La factura solo usa P4 o P5 (bolívares) y el carrito ya tiene productos con otra tarifa. Vacía el carrito primero.', autoClose: 8000 });
            }
            formVenta.setFieldValue('tipoPrecio', '');
        }
        formVenta.setFieldValue('tipoDocumento', v);
    };

    useEffect(() => {
        // Sin documento elegido no hay correlativo que mostrar
        if (faltaDocumento) { formVenta.setFieldValue('numeroDocumento', ''); return; }
        let prefijo = 'V';
        if (tipoDocumentoActual === 'FACTURA') prefijo = 'F';
        if (tipoDocumentoActual === 'NOTA DE ENTREGA') prefijo = 'NE';

        // Factura de talonario: el número lo trae el talonario, no el correlativo del sistema
        if (tipoDocumentoActual === 'FACTURA' && formVenta.values.facturaTalonario) { formVenta.setFieldValue('numeroDocumento', ''); return; }
        if (correlativos) {
            const corr = correlativos.find(c => c.prefijo === prefijo);
            const num = corr ? corr.siguienteNumero : 1;
            const ceros = corr ? corr.cerosRelleno : 5;
            formVenta.setFieldValue('numeroDocumento', `${prefijo}-${String(num).padStart(ceros, '0')}`);
        } else {
            formVenta.setFieldValue('numeroDocumento', `${prefijo}-00001`);
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tipoDocumentoActual, correlativos, formVenta.values.facturaTalonario, faltaDocumento]);

    const esMonedaBs = ['precio1', 'precio4', 'precio5'].includes(formVenta.values.tipoPrecio);
    const opcionesMetodoPago = esMonedaBs 
        ? ['Punto de Venta Provincial', 'Punto de Venta Banesco', 'Biopago', 'Cashea', 'Pago Móvil', 'Transferencia', 'Efectivo (Bs)'] 
        : ['Punto de Venta Provincial', 'Punto de Venta Banesco', 'Biopago', 'Cashea', 'Pago Móvil', 'Transferencia', 'Efectivo ($)', 'Zelle'];

    useEffect(() => {
        const metodoActual = formVenta.values.metodoPago;
        // El método de pago NO se escoge solo: si el que había ya no sirve para la moneda de la tarifa, se borra y hay que elegir otro
        if (metodoActual && !opcionesMetodoPago.includes(metodoActual)) formVenta.setFieldValue('metodoPago', '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [formVenta.values.tipoPrecio]);

    // ---- Días de crédito: arrancan con los del cliente; solo administración los cambia (de esta factura o también de las futuras del cliente)
    const esCredito = formVenta.values.condicionPago === 'Credito';
    // La forma de cobro siempre se elige (Contado o Crédito), incluso cuando el cliente retira en sitio en el momento.
    const cobroEsEleccion = !esPresupuesto;
    const faltaCobro = cobroEsEleccion && !formVenta.values.condicionPago;
    useEffect(() => {
        const c = clientes?.find((x) => x.id.toString() === formVenta.values.clienteId?.toString());
        setDatosCli({ direccion: c?.direccion || '', telefono: c?.telefono || '', email: c?.email || '', identificacion: esSinRif(c?.identificacion) ? '' : (c?.identificacion || '') });
        setVendExtDecision(null);
        if (c?.agenciaEnvioHabitual && !formVenta.values.quienRetira) {
            formVenta.setFieldValue('quienRetira', c.agenciaEnvioHabitual);
        }
    }, [formVenta.values.clienteId, clientes]); // eslint-disable-line react-hooks/exhaustive-deps
    const clienteDelCredito = clientes?.find((c) => c.id.toString() === formVenta.values.clienteId?.toString());
    const diasDelCliente = Number(clienteDelCredito?.diasCredito) > 0 ? Number(clienteDelCredito.diasCredito) : 15;
    const [alcanceDias, setAlcanceDias] = useState(null); // { valor, alcance: 'factura' | 'cliente' } del cambio ya confirmado
    const [preguntarDias, setPreguntarDias] = useState(null); // valor nuevo pendiente de decidir su alcance
    useEffect(() => {
        formVenta.setFieldValue('diasCredito', diasDelCliente);
        setAlcanceDias(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [formVenta.values.clienteId, formVenta.values.condicionPago, clienteDelCredito?.diasCredito]);
    // La forma de cobro NO se adivina al elegir el cliente: el operario la elige (Contado o Crédito) y sin eso no se puede asentar.
    const clienteTieneCredito = Number(clienteDelCredito?.diasCredito) > 0 && Number(clienteDelCredito?.maxPedidosCredito) > 0;
    const confirmarDias = () => {
        const v = Math.floor(Number(formVenta.values.diasCredito));
        if (!(v >= 0)) { formVenta.setFieldValue('diasCredito', diasDelCliente); setAlcanceDias(null); return; }
        if (v === diasDelCliente) { setAlcanceDias(null); return; }
        if (alcanceDias?.valor === v) return;
        setPreguntarDias(v);
    };

    // Misma función que usa el servidor para cobrarle a un vendedor: el precio que se ve es el que se acepta.
    // Un vendedor no ve costos, así que el Precio 6 faltante nunca se rellena con el costo.
    const calcularPrecioInfo = (producto, tarifa) => {
        const { precio, moneda, descuento } = precioPorTarifa(producto, tarifa, tasaActiva, { sinCosto: esVendedor });
        return {
            precio,
            simbolo: moneda === 'BS' ? 'Bs' : '$',
            tieneDescuento: descuento > 0,
            porcentajeDescuento: descuento,
        };
    };

    useEffect(() => {
        if (!productos || carrito.length === 0 || !formVenta.values.tipoPrecio || !(tasaActiva > 0)) return;
        setCarrito(prevCarrito => prevCarrito.map(item => {
            if (item.isFicticio) {
                const nuevoSimbolo = esMonedaBs ? 'Bs' : '$';
                const precio = (item.simbolo && item.simbolo !== nuevoSimbolo && tasaActiva > 0)
                    ? (esMonedaBs ? aBolivares(item.precio, tasaActiva) : aDolares(item.precio, tasaActiva))
                    : item.precio;
                return { ...item, precio, simbolo: nuevoSimbolo };
            }

            const productoOriginal = productos.find(p => p.id === item.id);
            if (!productoOriginal) return item;
            const info = calcularPrecioInfo(productoOriginal, formVenta.values.tipoPrecio);
            const conservar = item.precioManual && item.simbolo === info.simbolo;
            return { 
                ...item, 
                precio: conservar ? item.precio : info.precio, 
                precioManual: Boolean(conservar),
                simbolo: info.simbolo, 
                tieneDescuento: info.tieneDescuento,
                porcentajeDescuento: info.porcentajeDescuento,
                porcentajeIva: Number(productoOriginal.porcentajeIva) || 0,
                imagen: getImageUrl(productoOriginal.imagen),
                marcaImagen: getImageUrl(productoOriginal.marca?.imagen),
                marcaNombre: productoOriginal.marca?.nombre
            };
        }));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [formVenta.values.tipoPrecio, tasaActiva]);


    // Un renglón por producto Y presentación: 2 cajas + 50 sueltas del mismo producto son dos renglones.
    // `cantidad` siempre son UNIDADES (precio, stock y factura no cambian); `cantidadPres` es lo que se pide (2 cajas).
    // En un presupuesto siempre se pregunta cuánto se agrega (unidades o cajas) y a qué precio. En una venta en la computadora el toque
    // agrega una unidad al instante (el precio se cambia en la tabla); en el teléfono, donde la tarjeta del carrito queda lejos,
    // administración también recibe la pregunta con la caja del precio. Un vendedor cobra siempre la tarifa: a él se le agrega al instante.
    const [preguntar, setPreguntar] = useState(null); // { producto, clave }
    const pedirProducto = (producto, presentacion = 'UNIDAD') => {
        if (motivoSinAgregar) return notifications.show({ color: 'red', title: 'Antes de agregar productos', message: motivoSinAgregar });
        if (!esPresupuesto && estaEnFalla(producto)) {
            return notifications.show({
                color: 'red',
                title: 'Producto en falla (stock 0)',
                message: `"${producto.nombre}" está marcado en falla y no se puede facturar ni vender.`,
            });
        }
        if (esPresupuesto || isMobile) setPreguntar({ producto, clave: presentacion });
        else agregarAlCarrito(producto, presentacion);
    };

    // precioElegido: el que se escribió en la pregunta de cantidad (solo administración); si difiere del de la tarifa, el renglón queda con precio propio
    const agregarAlCarrito = (producto, presentacion = 'UNIDAD', n = 1, precioElegido) => {
        const info = calcularPrecioInfo(producto, formVenta.values.tipoPrecio);
        const pres = presentacionDe(producto, presentacion) || presentacionDe(producto, 'UNIDAD');
        const clave = `${producto.id}:${pres.clave}`;
        const imgProducto = getImageUrl(producto.imagen);
        const imgMarca = getImageUrl(producto.marca?.imagen);
        const conPrecio = puedeFijarPrecio && Number(precioElegido) > 0;
        const manualElegido = conPrecio && Math.abs(Number(precioElegido) - Number(info.precio)) >= 0.0005;

        // Con la función de actualización: dos toques rápidos en el teléfono suman dos (el segundo no pisa al primero)
        setCarrito((prev) => {
            const existe = prev.find(item => item.clave === clave);
            if (existe) return prev.map(item => item.clave === clave ? {
                ...item, cantidadPres: item.cantidadPres + n, cantidad: (item.cantidadPres + n) * pres.unidades,
                precio: conPrecio ? Number(precioElegido) : (item.precioManual ? item.precio : info.precio),
                precioManual: conPrecio ? manualElegido : item.precioManual, simbolo: info.simbolo,
                tieneDescuento: info.tieneDescuento, porcentajeDescuento: info.porcentajeDescuento,
                porcentajeIva: Number(producto.porcentajeIva) || 0,
                imagen: imgProducto, marcaImagen: imgMarca, marcaNombre: producto.marca?.nombre
            } : item);
            return [...prev, {
                id: producto.id, nombre: producto.nombre, codigo: producto.codigo,
                precio: conPrecio ? Number(precioElegido) : info.precio, precioManual: manualElegido, simbolo: info.simbolo,
                tieneDescuento: info.tieneDescuento, porcentajeDescuento: info.porcentajeDescuento,
                porcentajeIva: Number(producto.porcentajeIva) || 0, 
                clave, presentacion: pres.clave, presentacionEtiqueta: pres.etiqueta, unidadesPorPres: pres.unidades, cantidadPres: n, cantidad: n * pres.unidades,
                imagen: imgProducto, marcaImagen: imgMarca, marcaNombre: producto.marca?.nombre,
                isFicticio: false,
                afectaInventario: true
            }];
        });
    };

    const handleAgregarFicticio = (values) => {
        if (motivoSinAgregar) return notifications.show({ color: 'red', title: 'Antes de agregar productos', message: motivoSinAgregar });
        if (!values.precio || Number(values.precio) <= 0) {
            return notifications.show({ message: 'Indica un precio válido', color: 'red' });
        }
        
        setCarrito([...carrito, {
            id: `ficticio-${Date.now()}`,
            clave: `ficticio-${Date.now()}`, presentacion: 'UNIDAD', unidadesPorPres: 1, cantidadPres: Math.max(1, Math.floor(Number(values.cantidad) || 1)),
            isFicticio: true,
            codigo: '1010',
            nombre: values.nombre || 'Producto Genérico',
            precio: Number(values.precio),
            simbolo: esMonedaBs ? 'Bs' : '$',
            cantidad: Math.max(1, Math.floor(Number(values.cantidad) || 1)),
            aplicaIva: values.aplicaIva,
            tieneDescuento: false,
            afectaInventario: false 
        }]);

        setModalFicticio(false);
        formFicticio.reset();
    };

    const cambiarCantidad = (clave, delta) => {
        setCarrito(carrito.map(item => {
            if (item.clave === clave) {
                const nueva = item.cantidadPres + delta;
                return nueva > 0 ? { ...item, cantidadPres: nueva, cantidad: nueva * item.unidadesPorPres } : null;
            }
            return item;
        }).filter(Boolean));
    };

    const setCantidadAbsoluta = (clave, cantidad) => {
        if (cantidad === undefined || cantidad === null || cantidad === '') return;
        const cant = Math.floor(Number(cantidad));
        if (!(cant > 0)) return eliminarItem(clave);
        setCarrito(carrito.map(item => item.clave === clave ? { ...item, cantidadPres: cant, cantidad: cant * item.unidadesPorPres } : item));
    };

    const toggleAfectaInventario = (clave, value) => {
        setCarrito(carrito.map(item => item.clave === clave ? { ...item, afectaInventario: value } : item));
    };

    const fijarNombreFicticio = (clave, nombre) => {
        const limpio = String(nombre || '').trim();
        if (!limpio) return;
        setCarrito((prev) => prev.map((i) => (i.clave === clave && i.isFicticio ? { ...i, nombre: limpio } : i)));
    };

    const aplicarImportacionIA = (renglones = []) => {
        if (!Array.isArray(renglones) || renglones.length === 0) return;
        const tarifaEfectiva = formVenta.values.tipoPrecio || 'precio7';
        if (!formVenta.values.tipoPrecio) {
            formVenta.setFieldValue('tipoPrecio', tarifaEfectiva);
        }
        const esBsEfectiva = ['precio1', 'precio4', 'precio5'].includes(tarifaEfectiva);

        setCarrito((prev) => {
            const lista = [...prev];
            renglones.forEach((r, idx) => {
                if (r.modo === 'catalogo' && r.producto) {
                    const prod = r.producto;
                    const info = calcularPrecioInfo(prod, tarifaEfectiva);
                    const pres = presentacionDe(prod, r.presentacion) || presentacionDe(prod, 'UNIDAD');
                    const clave = `${prod.id}:${pres.clave}`;
                    const imgProducto = getImageUrl(prod.imagen);
                    const imgMarca = getImageUrl(prod.marca?.imagen);
                    const n = Math.max(1, Math.floor(Number(r.cantidad) || 1));
                    const conPrecio = puedeFijarPrecio && Number(r.precioElegido) > 0;
                    const manualElegido = conPrecio && Math.abs(Number(r.precioElegido) - Number(info.precio)) >= 0.0005;
                    const existenteIdx = lista.findIndex((item) => item.clave === clave);
                    if (existenteIdx >= 0) {
                        const actual = lista[existenteIdx];
                        const nuevaCantPres = actual.cantidadPres + n;
                        lista[existenteIdx] = {
                            ...actual,
                            cantidadPres: nuevaCantPres,
                            cantidad: nuevaCantPres * pres.unidades,
                            precio: conPrecio ? Number(r.precioElegido) : (actual.precioManual ? actual.precio : info.precio),
                            precioManual: conPrecio ? manualElegido : actual.precioManual,
                            simbolo: info.simbolo,
                            tieneDescuento: info.tieneDescuento,
                            porcentajeDescuento: info.porcentajeDescuento,
                            porcentajeIva: Number(prod.porcentajeIva) || 0,
                            imagen: imgProducto,
                            marcaImagen: imgMarca,
                            marcaNombre: prod.marca?.nombre,
                        };
                    } else {
                        lista.push({
                            id: prod.id,
                            nombre: prod.nombre,
                            codigo: prod.codigo,
                            precio: conPrecio ? Number(r.precioElegido) : info.precio,
                            precioManual: manualElegido,
                            simbolo: info.simbolo,
                            tieneDescuento: info.tieneDescuento,
                            porcentajeDescuento: info.porcentajeDescuento,
                            porcentajeIva: Number(prod.porcentajeIva) || 0,
                            clave,
                            presentacion: pres.clave,
                            presentacionEtiqueta: pres.etiqueta,
                            unidadesPorPres: pres.unidades,
                            cantidadPres: n,
                            cantidad: n * pres.unidades,
                            imagen: imgProducto,
                            marcaImagen: imgMarca,
                            marcaNombre: prod.marca?.nombre,
                            isFicticio: false,
                            afectaInventario: true,
                        });
                    }
                } else if (r.modo === 'ficticio') {
                    const n = Math.max(1, Math.floor(Number(r.cantidad) || 1));
                    const uniq = `ficticio-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
                    lista.push({
                        id: uniq,
                        clave: uniq,
                        presentacion: 'UNIDAD',
                        unidadesPorPres: 1,
                        cantidadPres: n,
                        isFicticio: true,
                        codigo: '1010',
                        nombre: r.nombre || 'Producto Genérico',
                        precio: Number(r.precio),
                        simbolo: esBsEfectiva ? 'Bs' : '$',
                        cantidad: n,
                        aplicaIva: Boolean(r.aplicaIva),
                        tieneDescuento: false,
                        afectaInventario: false,
                    });
                }
            });
            return lista;
        });

        notifications.show({
            color: 'teal',
            title: 'Importación completada',
            message: `Se agregaron ${renglones.length} ${renglones.length === 1 ? 'renglón' : 'renglones'} al presupuesto.`,
        });
        if (isMobile) setVista('carrito');
    };

    // Precio solo de esta venta: el del producto no cambia
    const fijarPrecio = (clave, valor) => setCarrito((prev) => prev.map((i) => (i.clave === clave ? { ...i, precio: valor, precioManual: true } : i)));
    const restablecerPrecio = (clave) => setCarrito((prev) => prev.map((i) => {
        if (i.clave !== clave || i.isFicticio) return i;
        const p = productos?.find((x) => x.id === i.id);
        if (!p) return i;
        const info = calcularPrecioInfo(p, formVenta.values.tipoPrecio);
        return { ...i, precio: info.precio, simbolo: info.simbolo, precioManual: false };
    }));
    const eliminarItem = (clave) => setCarrito(carrito.filter(item => item.clave !== clave));

    const conIva = esPresupuesto || Boolean(formVenta.values.conIva);
    const llevaIva = (item) => conIva && (item.isFicticio ? Boolean(item.aplicaIva) : item.porcentajeIva > 0);
    const costoFleteNum = Number(formVenta.values.costoFlete) || 0;
    const factura = carrito.length
        ? calcularFactura({
            renglones: carrito.map((item) => ({ precioUnitario: item.precio, cantidad: item.cantidad, aplicaIva: llevaIva(item), porcentajeIva: item.isFicticio ? undefined : item.porcentajeIva })),
            costoFlete: costoFleteNum,
        })
        : { renglones: [], subtotal: 0, exento: 0, baseImponible: 0, montoIva: 0, totalFinal: 0 };
    const { subtotal, montoIva, totalFinal, baseImponible, exento: totalExento } = factura;
    const montoRenglonDe = (idx) => factura.renglones[idx]?.monto ?? 0;
    const simboloMoneda = esMonedaBs ? 'Bs' : '$';

    const handleRevisarVenta = async () => {
        // En el teléfono, si falta algo se abre la parte de la pantalla donde se arregla
        if (carrito.length === 0) { setVista('productos'); return notifications.show({ message: 'El carrito está vacío', color: 'orange' }); }
        if (faltaDocumento) { setVista('datos'); return notifications.show({ title: 'Falta el documento', message: 'Elige si vas a emitir FACTURA o NOTA DE ENTREGA antes de revisar la venta', color: 'red' }); }
        if (faltaFechaTalonario) { setVista('datos'); return notifications.show({ title: 'Falta la fecha de emisión', message: 'La factura de talonario exige su fecha de emisión para tomar la tasa BCV de ese día', color: 'red' }); }
        if (usaFechaAnterior && cargandoTasaFecha) { setVista('datos'); return notifications.show({ title: 'Consultando tasa BCV', message: 'Espera un segundo mientras se consulta la tasa BCV de la fecha elegida', color: 'orange' }); }
        if (sinTasaFecha) { setVista('datos'); return notifications.show({ title: 'Sin tasa BCV', message: `No hay tasa BCV registrada para el ${fechaEmision}`, color: 'red' }); }
        if (!(tasaActiva > 0)) { setVista('datos'); return notifications.show({ title: 'Sin tasa BCV', message: 'No hay tasa BCV disponible para calcular la venta', color: 'red' }); }
        if (faltaEntrega) { setVista('datos'); return notifications.show({ title: 'Falta el método de entrega', message: 'Elige si se entrega en el momento, si el cliente lo va a buscar o si lo retira un chofer', color: 'red' }); }
        if (faltaTarifa) { setVista('datos'); return notifications.show({ title: 'Falta la tarifa', message: 'Elige la tarifa (el precio sobre el que se basa la venta) antes de revisarla', color: 'red' }); }
        if (faltaCliente) { setVista('datos'); return notifications.show({ title: 'Falta el cliente', message: tipoDocumentoActual === 'FACTURA' ? 'La factura necesita el cliente: elígelo o créalo' : 'Debe seleccionar un cliente mayorista', color: 'red' }); }

        if (!formVenta.values.numeroDocumento) { setVista('datos'); return notifications.show({ message: 'El número de documento es obligatorio', color: 'red' }); }
        if (faltaCobro) { setVista('datos'); return notifications.show({ title: 'Falta la forma de cobro', message: 'Elige si la venta es de CONTADO o a CRÉDITO antes de revisarla', color: 'red' }); }
        if (faltaMetodo) { setVista('datos'); return notifications.show({ title: 'Falta el método de pago', message: 'Elige cómo se paga (efectivo, transferencia, pago móvil…) antes de revisarla', color: 'red' }); }
        // Factura: el cliente debe tener dirección (obligatoria); teléfono y correo son opcionales. Lo escrito aquí se guarda de una vez en el cliente.
        if (!esPresupuesto && formVenta.values.clienteId) {
            const c = clientes?.find((x) => x.id.toString() === formVenta.values.clienteId.toString());
            const direccion = datosCli.direccion.trim(), telefono = datosCli.telefono.trim(), email = datosCli.email.trim();
            const idFormateada = formatearIdentificacion(datosCli.identificacion).valor;
            if (exigeDatosFiscales && idProvisional && !idFormateada) { setVista('datos'); return notifications.show({ message: 'La factura necesita el RIF o la cédula del cliente: escríbelo en «Datos del cliente»', color: 'red' }); }
            if (exigeDatosFiscales && !direccion) { setVista('datos'); return notifications.show({ message: 'La factura necesita la dirección del cliente: escríbela en «Datos del cliente»', color: 'red' }); }
            if (email && !/^\S+@\S+\.\S+$/.test(email)) { setVista('datos'); return notifications.show({ message: 'El correo del cliente no es válido', color: 'red' }); }
            const cambios = {};
            if (direccion !== (c?.direccion || '')) cambios.direccion = direccion;
            if (telefono !== (c?.telefono || '')) cambios.telefono = telefono;
            if (email !== (c?.email || '')) cambios.email = email;
            if (idProvisional && idFormateada && idFormateada !== (c?.identificacion || '')) cambios.identificacion = idFormateada;
            if (Object.keys(cambios).length) {
                try {
                    const res = await fetch(`/api/clientes/${formVenta.values.clienteId}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cambios) });
                    const data = await res.json().catch(() => ({}));
                    if (!res.ok) throw new Error(data.error || 'No se pudo guardar');
                    await queryClient.invalidateQueries({ queryKey: ['clientes-pos'] });
                    notifications.show({ color: 'teal', message: 'Datos guardados en el cliente' });
                } catch (e) { setVista('datos'); return notifications.show({ title: 'No se guardaron los datos del cliente', message: e.message, color: 'red' }); }
            }
        }
        if (faltaVendedorExt) { setVista('datos'); return notifications.show({ title: 'Falta el vendedor externo', message: 'Este cliente no tiene vendedor externo: elige uno o marca «No tiene vendedor externo» antes de revisar la venta', color: 'red' }); }
        const textoRenglon = (i) => (i.isFicticio ? i.nombre : nombreConMarca(i.nombre, i.marcaNombre));
        const lineasFactura = carrito.reduce((a, i) => a + lineasDeRenglon(textoRenglon(i)), 0);
        if (tipoDocumentoActual === 'FACTURA' && lineasFactura > CONFIG_FISCAL.maxRenglonesFactura) {
            // No caben en la forma libre: en vez de una sola factura se hacen las que hagan falta, con los renglones en orden.
            // La 1.ª queda en el carrito y las demás en la cola (el POS las va cargando al asentar cada una).
            const grupos = repartirEnFacturas(carrito.map(textoRenglon));
            const carritos = grupos.map((idx) => idx.map((k) => carrito[k]));
            setCarrito(carritos[0]);
            setCola([...carritos.slice(1), ...cola]);
            setOrigen((o) => (o ? { ...o, de: o.de + carritos.length - 1 } : { numero: null, parte: 1, de: carritos.length + cola.length }));
            setVista('carrito');
            return notifications.show({
                title: `Se dividió en ${carritos.length} facturas`,
                message: `Esto ocupa ${lineasFactura} líneas y en la forma libre entran ${CONFIG_FISCAL.maxRenglonesFactura}. Quedó la factura 1 de ${carritos.length} en el carrito (las demás siguen solas al asentar cada una): revísala y asiéntala.`,
                color: 'blue', autoClose: 12000,
            });
        }
        
        // Una venta de un cliente con crédito que quedó de contado se confirma antes de asentar
        if (tipoVenta === 'MAYOR' && clienteTieneCredito && formVenta.values.condicionPago === 'Contado' && !window.confirm('Esta venta al MAYOR quedó DE CONTADO: se registrará el pago ahora, sin cuenta por cobrar. ¿Es correcto? (Aceptar = de contado · Cancelar = volver para cambiarla a Crédito)')) {
            setVista('datos');
            return;
        }
        setZoomPreview(false);
        setPreviewAbierto(true);
    };

    // Presupuesto con lo que hay en el carrito: no es documento fiscal, no usa correlativo ni toca inventario.
    // El cliente es opcional y SIEMPRE cuenta el IVA de cada producto (aunque la venta esté marcada sin IVA).
    // Se guarda en la moneda de la tarifa, tal cual se ve en el carrito: P7/P6 en $, P4/P5 (y P1) en Bs a la tasa del día.
    const guardarPresupuesto = async () => {
        if (carrito.length === 0) return notifications.show({ message: 'El carrito está vacío', color: 'orange' });
        if (faltaTarifa) return notifications.show({ title: 'Falta la tarifa', message: 'Elige la tarifa del presupuesto (P7, P6, P5 o P4)', color: 'red' });
        // El presupuesto muestra también los montos en la otra moneda a la tasa: sin tasa no se puede guardar
        if (!(tasaActiva > 0)) return notifications.show({ message: 'Todavía no hay tasa BCV: espera un momento e intenta de nuevo', color: 'red' });
        const renglones = carrito.map((item) => ({
            productoId: item.isFicticio ? null : item.id,
            codigo: item.codigo,
            nombre: !item.isFicticio && item.presentacion !== 'UNIDAD' ? `${item.nombre} (${item.cantidadPres} ${item.presentacionEtiqueta})` : item.nombre,
            marca: item.isFicticio ? null : (item.marcaNombre || null),
            cantidad: item.cantidad, // siempre en unidades
            precioUnitario: item.precio,
            aplicaIva: item.isFicticio ? Boolean(item.aplicaIva) : item.porcentajeIva > 0,
            porcentajeIva: item.isFicticio ? undefined : item.porcentajeIva,
        }));
        if (costoFleteNum > 0) renglones.push({ codigo: '', nombre: 'Flete', cantidad: 1, precioUnitario: costoFleteNum, aplicaIva: false });

        setGuardandoPresupuesto(true);
        try {
            const res = await fetch(editando ? `/api/presupuestos/${editando.id}` : '/api/presupuestos', {
                method: editando ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    clienteId: clienteSeleccionado?.id || null, clienteNombre: clienteSeleccionado?.nombre || '',
                    tarifa: formVenta.values.tipoPrecio, moneda: esMonedaBs ? 'BS' : 'USD', tasaCambio: tasaActiva, renglones,
                    ...(esPresupuesto ? { validoDias: formVenta.values.validoDias, notas: formVenta.values.notas } : {}),
                }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'No se pudo guardar el presupuesto');
            notifications.show({ color: 'teal', title: editando ? 'Presupuesto modificado' : 'Presupuesto guardado', message: data.numero });
            try { localStorage.removeItem(BORRADOR_PRESUPUESTO); } catch { /* */ }
            setCarrito([]);
            formVenta.reset();
            // En modo presupuesto esta pantalla ES la página de nuevo presupuesto (su onClose vuelve a la lista):
            // se reemplaza por el presupuesto guardado. Desde una venta se cierra el POS y se abre el presupuesto.
            if (esPresupuesto) return router.replace(`/superuser/presupuestos/${data.id}`);
            // Cierra el POS por el historial y después navega: si se cierra y navega a la vez, el retroceso
            // de limpieza del modal cancela el cambio de pantalla (el botón parecería no hacer nada).
            accionTrasCerrarOverlay(() => {
                onClose();
                router.push(`/superuser/presupuestos/${data.id}`);
            });
        } catch (error) {
            notifications.show({ title: 'Error', message: error.message, color: 'red' });
        } finally {
            setGuardandoPresupuesto(false);
        }
    };

    // imprimir=true: «Asentar e imprimir». La ventana se abre YA (con el toque del botón) porque el navegador bloquea las que se abren después de esperar al servidor
    const handleProcesarVenta = async (imprimir = false) => {
        if (faltaDocumento) { setPreviewAbierto(false); setVista('datos'); return notifications.show({ title: 'Falta el documento', message: 'Elige si vas a emitir FACTURA o NOTA DE ENTREGA antes de asentar', color: 'red' }); }
        if (faltaFechaTalonario) { setPreviewAbierto(false); setVista('datos'); return notifications.show({ title: 'Falta la fecha de emisión', message: 'La factura de talonario exige su fecha de emisión para tomar la tasa BCV de ese día', color: 'red' }); }
        if (usaFechaAnterior && cargandoTasaFecha) { setPreviewAbierto(false); setVista('datos'); return notifications.show({ title: 'Consultando tasa BCV', message: 'Espera un segundo mientras se consulta la tasa BCV de la fecha elegida', color: 'orange' }); }
        if (sinTasaFecha) { setPreviewAbierto(false); setVista('datos'); return notifications.show({ title: 'Sin tasa BCV', message: `No hay tasa BCV registrada para el ${fechaEmision}`, color: 'red' }); }
        if (!(tasaActiva > 0)) { setPreviewAbierto(false); setVista('datos'); return notifications.show({ title: 'Sin tasa BCV', message: 'No hay tasa BCV disponible para asentar la venta', color: 'red' }); }
        if (faltaEntrega) { setPreviewAbierto(false); setVista('datos'); return notifications.show({ title: 'Falta el método de entrega', message: 'Elige el método de entrega antes de asentar', color: 'red' }); }
        if (faltaTarifa) { setPreviewAbierto(false); setVista('datos'); return notifications.show({ title: 'Falta la tarifa', message: 'Elige la tarifa antes de asentar', color: 'red' }); }
        if (faltaCliente) { setPreviewAbierto(false); setVista('datos'); return notifications.show({ title: 'Falta el cliente', message: 'Elige el cliente antes de asentar', color: 'red' }); }
        if (faltaMetodo) { setPreviewAbierto(false); setVista('datos'); return notifications.show({ title: 'Falta el método de pago', message: 'Elige el método de pago antes de asentar', color: 'red' }); }
        if (!esPresupuesto && !formVenta.values.condicionPago) { setPreviewAbierto(false); setVista('datos'); return notifications.show({ title: 'Falta la forma de cobro', message: 'Elige si la venta es de CONTADO o a CRÉDITO antes de asentarla', color: 'red' }); }
        setIsSubmitting(true);
        const ventana = imprimir ? window.open('', '_blank') : null;
        try {
            const payload = {
                vendedorId: userId,
                tipoPrecio: formVenta.values.tipoPrecio, // el servidor recalcula el precio de un vendedor con esta tarifa
                tipoVenta,
                tipoDocumento: tipoDocumentoActual === 'NOTA DE ENTREGA' ? 'NOTA_ENTREGA' : 'FACTURA',
                numeroDocumentoManual: formVenta.values.numeroDocumento,
                // El control de la forma libre NO se asigna al asentar: sale al imprimir. Solo se manda el del talonario o el de un hueco que se registra.
                numeroControl: tipoDocumentoActual === 'FACTURA' && (formVenta.values.facturaTalonario || controlInicial) ? formVenta.values.numeroControl : null,
                huecoControl: controlInicial ? true : undefined, // solo al registrar un hueco desde «Números de control»
                facturaTalonario: tipoDocumentoActual === 'FACTURA' && puedeEditarPrecio && formVenta.values.facturaTalonario ? true : undefined,
                fechaEmision: puedeEditarPrecio && fechaEmisionVal ? fechaEmisionVal : undefined,
                clienteId: formVenta.values.clienteId ? Number(formVenta.values.clienteId) : null,
                moneda: simboloMoneda === 'Bs' ? 'BS' : 'USD',
                tasaCambio: tasaActiva,
                condicionPago: formVenta.values.condicionPago,
                ...(esCredito ? { diasCredito: Math.floor(Number(formVenta.values.diasCredito)), actualizarDiasCliente: alcanceDias?.alcance === 'cliente' && alcanceDias.valor === Math.floor(Number(formVenta.values.diasCredito)) } : {}),
                metodoPago: formVenta.values.condicionPago === 'Contado' ? formVenta.values.metodoPago : null,
                referencia: formVenta.values.condicionPago === 'Contado' ? (formVenta.values.referencia || null) : null,
                tipoEntrega: formVenta.values.tipoEntrega || (tipoVenta === 'DETAL' ? 'sitio' : 'pickup'),
                quienRetira: formVenta.values.quienRetira || null, 
                costoFlete: costoFleteNum,                         
                subtotal, montoIva, totalFinal,
                detalles: carrito.map(item => ({
                    productoId: item.isFicticio ? null : item.id, 
                    isFicticio: item.isFicticio || false,
                    nombreFicticio: item.isFicticio ? item.nombre : null,
                    cantidad: item.cantidad, // siempre en unidades
                    presentacionPedida: item.isFicticio ? null : item.presentacion,
                    cantidadPresentacion: item.isFicticio ? null : item.cantidadPres,
                    precioUnitario: item.precio, 
                    subtotal: montoRenglonDe(carrito.indexOf(item)),
                    aplicaIva: formVenta.values.conIva ? (item.isFicticio ? item.aplicaIva : item.porcentajeIva > 0) : false,
                    afectaInventario: item.afectaInventario 
                }))
            };

            const res = await fetch('/api/ventas', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Error al procesar la venta');

            if (ventana) { if (data.porAprobar) ventana.close(); else ventana.location.href = `/superuser/ventas/imprimir/${data.ventaId}`; }
            // Se ofrece imprimir de una vez. Va en un aviso con botón (y no se abre sola) porque el navegador bloquea ventanas que no vienen de un toque;
            // el aviso sobrevive al cierre de esta pantalla
            notifications.show({
                id: `venta-${data.ventaId}`, color: 'green', autoClose: 20000, withCloseButton: true,
                title: `Venta registrada: ${data.numeroDocumento}`,
                message: data.porAprobar ? 'La factura quedó por aprobar: administración la revisa, la aprueba y la imprime.' : (
                    <Group gap="sm" mt={4}>
                        <Button size="xs" color="blue.8" leftSection={<IconPrinter size={14} />}
                            onClick={() => { window.open(`/superuser/ventas/imprimir/${data.ventaId}`, '_blank'); notifications.hide(`venta-${data.ventaId}`); }}>
                            Imprimir ahora
                        </Button>
                    </Group>
                ),
            });
            // El número que salió no es el que se veía (o se reutilizó un hueco): se avisa siempre
            if (data.avisoNumero) notifications.show({ color: 'orange', title: 'Aviso sobre el número', message: data.avisoNumero, autoClose: 20000, withCloseButton: true });
            // El próximo número de documento y el stock cambiaron: la siguiente venta debe verlos al día
            queryClient.invalidateQueries({ queryKey: ['correlativos-pos'] });
            queryClient.invalidateQueries({ queryKey: ['numeracion-pos'] });
            queryClient.invalidateQueries({ queryKey: ['talonario-pos'] });
            queryClient.invalidateQueries({ queryKey: ['clientes-pos'] }); // por si cambiaron los días de crédito del cliente
            queryClient.invalidateQueries({ queryKey: ['productos-pos'] });
            queryClient.invalidateQueries({ queryKey: ['ventas'] });

            setPreviewAbierto(false);
            if (cola.length > 0) {
                // Quedan facturas del mismo presupuesto: se sigue con la siguiente, con el mismo cliente y condiciones
                const { clienteId, tipoPrecio, conIva, tipoDocumento, tipoEntrega, quienRetira, condicionPago, diasCredito } = formVenta.values;
                const [siguiente, ...resto] = cola;
                formVenta.reset();
                formVenta.setValues({ ...formVenta.values, clienteId, tipoPrecio, conIva, tipoDocumento, tipoEntrega, quienRetira, condicionPago, diasCredito });
                setCarrito(siguiente);
                setCola(resto);
                setOrigen((o) => (o ? { ...o, parte: o.parte + 1 } : o));
                setVista('carrito');
                notifications.show({ title: 'Siguiente factura del presupuesto', message: `Sigue la factura ${(origen?.parte || 1) + 1} de ${origen?.de || cola.length + 1}: revísala y asiéntala.`, color: 'blue', autoClose: 9000 });
                return;
            }
            try { localStorage.removeItem(BORRADOR_VENTA); } catch { /* sin almacenamiento */ }
            setCarrito([]); setOrigen(null);
            formVenta.reset();
            onClose();

        } catch (error) {
            ventana?.close();
            notifications.show({ title: 'Error', message: error.message, color: 'red' });
        } finally {
            setIsSubmitting(false);
        }
    };

    // Stock total sumado por grupo de equivalencia (solo lectura visual en el selector)
    const stockPorGrupo = useMemo(() => {
        const m = new Map();
        (productos || []).forEach((p) => {
            const gid = p.grupoEquivalenciaId;
            if (!gid) return;
            const s = estaEnFalla(p) ? 0 : (Number(p.stockAlmacen) || 0);
            m.set(gid, (m.get(gid) || 0) + s);
        });
        return m;
    }, [productos]);
    // La búsqueda difusa recorre todo el catálogo: se calcula solo cuando cambia el texto, no en cada cambio del formulario o del carrito
    const busquedaDiferida = useDeferredValue(busquedaProducto);
    const productosFiltrados = useMemo(() => {
        const res = buscarProductos(productos, busquedaDiferida);
        if (esPresupuesto) return res.slice(0, 20);
        return [...res].sort((a, b) => Number(estaEnFalla(a)) - Number(estaEnFalla(b))).slice(0, 20);
    }, [productos, busquedaDiferida, esPresupuesto]);
    // Unidades de cada producto que ya están en el carrito: la lista las marca para que se vea que el toque sirvió
    const unidadesEnCarrito = useMemo(() => {
        const m = new Map();
        carrito.forEach((i) => { if (!i.isFicticio) m.set(i.id, (m.get(i.id) || 0) + i.cantidad); });
        return m;
    }, [carrito]);
    const opcionesClientes = useMemo(
        () => clientes?.map(c => ({ value: c.id.toString(), label: `${c.nombre} (${tipoVenta === 'MAYOR' ? 'RIF' : 'C.I./RIF'}: ${c.identificacion})` })) || [],
        [clientes, tipoVenta]
    );

    const tituloDocumento = tipoDocumentoActual === 'FACTURA' ? 'Factura' : (tipoDocumentoActual === 'NOTA DE ENTREGA' ? 'Nota de Entrega' : 'Recibo de Venta');
    
    const aBs = (v) => (esMonedaBs ? v : (tasaActiva > 0 ? aBolivares(v, tasaActiva) : 0));
    const aUsd = (v) => (esMonedaBs ? (tasaActiva > 0 ? aDolares(v, tasaActiva) : 0) : v);
    // Nota de entrega y venta rápida no cobran IVA, pero la hoja se ve como una factura (es para facturar a futuro): IVA referencial y total con IVA, como al imprimirla
    const referencial = !conIva && tipoDocumentoActual !== 'FACTURA' && carrito.length > 0;
    const facturaPrev = referencial
        ? calcularFactura({
            renglones: carrito.map((item) => ({ precioUnitario: item.precio, cantidad: item.cantidad, aplicaIva: item.isFicticio ? Boolean(item.aplicaIva) : item.porcentajeIva > 0, porcentajeIva: item.isFicticio ? undefined : item.porcentajeIva })),
            costoFlete: costoFleteNum,
        })
        : factura;
    const mostrarIvaPrev = conIva || referencial;
    const prevTotalBs = aBs(facturaPrev.totalFinal);
    const prevTotalUsd = aUsd(facturaPrev.totalFinal);
    const prevIvaBs = aBs(facturaPrev.montoIva);
    const prevIvaUsd = aUsd(facturaPrev.montoIva);
    const prevExentoBs = aBs(facturaPrev.exento);
    const prevExentoUsd = aUsd(facturaPrev.exento);
    const prevBaseBs = aBs(facturaPrev.baseImponible);
    const prevBaseUsd = aUsd(facturaPrev.baseImponible);
    
    const clienteSeleccionado = clientes?.find(c => c.id.toString() === formVenta.values.clienteId?.toString());
    // ---- Lo que hay que completar antes de asentar (cada uno se marca con borde rojo) ----
    // Cliente: opcional solo en una nota de entrega al detal; en la factura y en toda venta al mayor es obligatorio
    const requiereCliente = !esPresupuesto && (tipoVenta === 'MAYOR' || tipoDocumentoActual === 'FACTURA');
    const faltaCliente = requiereCliente && !formVenta.values.clienteId;
    const idClienteBD = clienteSeleccionado?.identificacion || '';
    const idProvisional = Boolean(clienteSeleccionado) && (!idClienteBD || esSinRif(idClienteBD)); // sin RIF/cédula real en la base: hay que escribirla
    const exigeDatosFiscales = !esPresupuesto && tipoDocumentoActual === 'FACTURA'; // la factura exige dirección y RIF/cédula del cliente
    const faltaDireccionCli = exigeDatosFiscales && Boolean(clienteSeleccionado) && !datosCli.direccion.trim();
    const faltaIdCli = exigeDatosFiscales && idProvisional && !formatearIdentificacion(datosCli.identificacion).valor;
    // Un cliente sin vendedor externo obliga a decidir (administración): elegir uno de los vendedores a comisión o «No tiene vendedor externo»
    const faltaVendedorExt = !esPresupuesto && !esVendedor && Boolean(clienteSeleccionado) && !clienteSeleccionado.vendedorComisionId && !vendExtDecision;
    const faltaMetodo = !esPresupuesto && formVenta.values.condicionPago === 'Contado' && !formVenta.values.metodoPago;
    const formatoNumero = (num) => new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(num || 0);
    const fechaEmisionDate = fechaEmisionVal ? new Date(`${fechaEmisionVal}T12:00:00-04:00`) : new Date();
    const fechaEmision = formatearFecha(fechaEmisionDate);

    const limiteMediaCarta = 8;
    const cantidadArticulos = carrito.length || 0;
    const altoPapel = cantidadArticulos <= limiteMediaCarta ? '5.5in' : '10.5in';

    // ---------------- Piezas de la pantalla (las mismas en el teléfono y en la computadora) ----------------
    const tamCampo = (isMobile && !esPresupuesto) ? 'md' : 'sm'; // en venta móvil campos altos; en presupuesto compacto para ver más renglones
    // Los vendedores, al VENDER, solo trabajan y ven bolívares (tarifas P4/P5); los dólares son solo de los presupuestos y de administración.
    // (la nota de entrega y la venta rápida sí pueden ir en dólares; la restricción es de la factura y, por derivar de ella, de sus notas de crédito y débito)
    const soloBs = esVendedor && !esPresupuesto && esFactura;
    // Todas las tarifas; abajo se dejan solo las que vale el documento (factura: P4/P5)
    const TODAS_LAS_TARIFAS = [
        { value: 'precio7', label: 'P7 (Detal USD)' },
        { value: 'precio6', label: 'P6 (Mayor USD)' },
        // P4/P5: P7/P6 en Bs a la tasa del día (el presupuesto en Bs se guarda en Bs y muestra el equivalente en $)
        { value: 'precio4', label: 'P4 (P7 en Bs)' },
        { value: 'precio5', label: 'P5 (P6 en Bs)' },
        { value: 'precio1', label: 'P1 (35% en Bs)' }, // deriva del costo: solo administración y solo en notas de entrega (ver tarifasPermitidas)
    ];
    const opcionesTarifa = TODAS_LAS_TARIFAS.filter((o) => tarifasPermitidas.includes(o.value));
    const etiquetaTarifa = opcionesTarifa.find((o) => o.value === formVenta.values.tipoPrecio)?.label || '';

    // Precio que se propone al preguntar la cantidad: el de la tarifa, con botones para los otros precios del producto en la misma moneda
    // (P7/P6 en $, P4/P5 en Bs) y el total del renglón también en la otra moneda a la tasa del día
    const CORTO_TARIFA = { precio7: 'P7 Detal', precio6: 'P6 Mayor', precio4: 'P4 Detal', precio5: 'P5 Mayor', precio1: 'P1' };
    const precioPregunta = (producto) => {
        const tarifa = formVenta.values.tipoPrecio;
        const info = calcularPrecioInfo(producto, tarifa);
        const mismas = (esMonedaBs ? ['precio4', 'precio5', 'precio1'] : ['precio7', 'precio6']).filter((t) => opcionesTarifa.some((o) => o.value === t));
        return {
            valor: info.precio, simbolo: info.simbolo, editable: puedeFijarPrecio, etiqueta: etiquetaTarifa,
            opciones: mismas.map((t) => ({ etiqueta: CORTO_TARIFA[t], valor: calcularPrecioInfo(producto, t).precio })),
            // el vendedor cobra en Bs pero ve también el precio en $ (P7/P6)
            equivalente: tasaActiva > 0 ? (v) => (esMonedaBs ? `≈ $${formatoNumero(aDolares(v, tasaActiva))}` : `≈ Bs ${formatoNumero(aBolivares(v, tasaActiva))}`) : null,
        };
    };
    const esEfectivo = ['Efectivo ($)', 'Efectivo (Bs)'].includes(formVenta.values.metodoPago);
    const unidadesCarrito = carrito.reduce((a, i) => a + i.cantidad, 0);
    // Lo que se cobra en la otra moneda (a la tasa de la fecha del documento): la persona en caja lo ve sin hacer la cuenta
    const equivalenteTotal = tasaActiva > 0 && totalFinal > 0 ? (esMonedaBs ? `≈ $${formatoNumero(prevTotalUsd)}` : `≈ Bs ${formatoNumero(prevTotalBs)}`) : null;
    const esExento = (item) => (item.isFicticio ? !item.aplicaIva : item.porcentajeIva === 0);

    const buscador = (
        <>
            {isMobile && esPresupuesto ? (
                <Stack gap={6} mb={4}>
                    <TextInput
                        style={{ width: '100%' }} size="xs" placeholder="Buscar producto, código o marca…" inputMode="search" enterKeyHint="search" autoComplete="off"
                        leftSection={<IconSearch size={15} />} value={busquedaProducto} onChange={(e) => setBusquedaProducto(e.currentTarget.value)}
                        rightSectionPointerEvents="all"
                        rightSection={busquedaProducto ? <CloseButton size="xs" onClick={() => setBusquedaProducto('')} aria-label="Borrar la búsqueda" /> : null}
                    />
                    <SimpleGrid cols={2} spacing={6}>
                        <Button color="grape" variant="light" size="xs" leftSection={<IconPlus size={14} />} onClick={() => setModalFicticio(true)} title="Agregar ítem ficticio (1010)">
                            Ficticio (1010)
                        </Button>
                        {botonImportarIA}
                    </SimpleGrid>
                    {motivoSinAgregar && (
                        <Text fz={11} c="red.7" fw={700} ta="center">Toca una tarifa arriba para habilitar los precios</Text>
                    )}
                </Stack>
            ) : (
                <>
                    <Group wrap="nowrap" gap={6} mb={isMobile ? 2 : 'sm'}>
                        <TextInput
                            style={{ flex: 1, minWidth: 0 }} size={isMobile ? 'sm' : tamCampo} placeholder="Buscar producto…" inputMode="search" enterKeyHint="search" autoComplete="off"
                            leftSection={<IconSearch size={16} />} value={busquedaProducto} onChange={(e) => setBusquedaProducto(e.currentTarget.value)}
                            rightSectionPointerEvents="all"
                            rightSection={busquedaProducto ? <CloseButton size="sm" onClick={() => setBusquedaProducto('')} aria-label="Borrar la búsqueda" /> : null}
                            // En el teléfono no se enfoca solo: el teclado taparía media pantalla apenas se abre la venta
                            data-autofocus={isMobile ? undefined : true}
                        />
                        {/* El producto genérico (precio escrito a mano): también lo agrega un vendedor; Jolexi lo revisa al aprobar la factura */}
                        <Button color="grape" variant="light" size={isMobile ? 'sm' : tamCampo} px={isMobile ? 'xs' : 'sm'} onClick={() => setModalFicticio(true)} title="Agregar ítem ficticio (1010)" style={{ flexShrink: 0 }}>
                            + Ficticio
                        </Button>
                    </Group>
                    {/* No se agrega nada hasta elegir el documento, el método de entrega y la tarifa */}
                    {motivoSinAgregar && (
                        <Alert
                            color="red"
                            variant="light"
                            p="xs"
                            mb={isMobile ? 0 : 'sm'}
                            mt={isMobile ? 6 : 0}
                            onClick={isMobile ? () => setVista('datos') : undefined}
                            style={isMobile ? { cursor: 'pointer' } : undefined}
                        >
                            <Group justify="space-between" wrap="nowrap" gap="xs">
                                <Text size="xs" fw={700}>{motivoSinAgregar}.</Text>
                                {isMobile && <Text size="xs" fw={800} c="red.9" style={{ flexShrink: 0 }}>Ir a datos →</Text>}
                            </Group>
                        </Alert>
                    )}
                </>
            )}
        </>
    );

    const filaProducto = (prod) => {
        const compactoPres = isMobile && esPresupuesto;
        const info = calcularPrecioInfo(prod, formVenta.values.tipoPrecio);
        const imgFinal = getImageUrl(prod.imagen) || getImageUrl(prod.marca?.imagen);
        const enCarrito = unidadesEnCarrito.get(prod.id) || 0;
        const enFalla = estaEnFalla(prod);
        const estAud = estadoAuditoriaProducto(prod);
        const bloqueadoFalla = enFalla && !esPresupuesto;
        const stockProd = enFalla ? 0 : (Number(prod.stockAlmacen) || 0);
        const stockGrupo = prod.grupoEquivalenciaId ? (stockPorGrupo.get(prod.grupoEquivalenciaId) ?? prod.stockGrupo ?? null) : null;
        const botonesPresentacion = presentacionesDe(prod).filter((p) => p.clave !== 'UNIDAD').map((p) => (
            <Button key={p.clave} size={isMobile ? 'compact-sm' : 'compact-xs'} color="grape" variant="light" disabled={bloqueadoFalla} onClick={(e) => { e.stopPropagation(); pedirProducto(prod, p.clave); }}>
                + {p.etiqueta}
            </Button>
        ));
        return (
            <Paper
                key={prod.id} p={compactoPres ? '5px 8px' : (isMobile ? 6 : 'sm')} withBorder radius={isMobile ? 'sm' : 'md'} role="button" tabIndex={0}
                onClick={() => pedirProducto(prod)} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) pedirProducto(prod); }}
                style={{
                    cursor: (motivoSinAgregar || bloqueadoFalla) ? 'not-allowed' : 'pointer',
                    opacity: bloqueadoFalla ? 0.55 : (motivoSinAgregar ? 0.6 : 1),
                    ...(enFalla ? { borderLeft: '3px solid var(--mantine-color-red-6)', background: 'var(--mantine-color-red-0)' } : {}),
                    ...(enCarrito ? { borderColor: 'var(--mantine-color-blue-4)', background: 'var(--mantine-color-blue-0)' } : {}),
                }}
            >
                <Group wrap="nowrap" justify="space-between" gap={compactoPres ? 6 : (isMobile ? 8 : 'sm')} align="center">
                    <Group wrap="nowrap" gap={compactoPres ? 6 : (isMobile ? 8 : 'sm')} style={{ minWidth: 0, flex: 1 }}>
                        <Avatar src={imgFinal} size={compactoPres ? 30 : (isMobile ? 36 : 'md')} radius="sm" color="blue">
                            <IconPackage size={compactoPres ? 13 : (isMobile ? 14 : 16)} />
                        </Avatar>
                        <Box style={{ minWidth: 0 }}>
                            <Group gap={4} wrap="nowrap" align="flex-start">
                                <Text fw={600} fz={compactoPres ? 12.5 : (isMobile ? 13 : 'sm')} lineClamp={2} lh={1.2}>{prod.nombre}</Text>
                                {info.tieneDescuento && <IconTag size={13} color="#FF6B6B" style={{ flexShrink: 0, marginTop: 2 }} />}
                            </Group>
                            <Group gap={5} wrap="wrap" mt={1}>
                                <Text fz={11} c="dimmed" lineClamp={1}>
                                    {prod.codigo}{prod.marca?.nombre ? ` · ${prod.marca.nombre}` : ''}
                                    {compactoPres && (
                                        <Text span fw={600} c={enFalla ? 'red.7' : (stockProd > 0 ? 'teal.7' : 'red.6')}>
                                            {` · Disp: ${stockProd}`}
                                        </Text>
                                    )}
                                </Text>
                                <Badge size="xs" color={COLOR_AUDITORIA[estAud]} variant={enFalla ? 'filled' : 'light'} tt="none" style={{ flexShrink: 0 }}>
                                    {enFalla ? 'En falla (0)' : ETIQUETA_AUDITORIA[estAud]}
                                </Badge>
                                {stockGrupo !== null && (
                                    <Text fz={10.5} c="dimmed" fw={600}>Grupo: {stockGrupo}</Text>
                                )}
                                {enCarrito > 0 && <Badge size="xs" color="blue" variant="filled" tt="none" style={{ flexShrink: 0 }}>{enCarrito} und</Badge>}
                            </Group>
                        </Box>
                    </Group>

                    <Stack gap={4} align="flex-end" style={{ flexShrink: 0 }}>
                        <Group gap={4} wrap="nowrap">
                            {!esPresupuesto && !enFalla && (
                                <Tooltip label="Reportar falla (stock 0)">
                                    <ActionIcon
                                        size={compactoPres ? 'xs' : 'sm'}
                                        color="red"
                                        variant="subtle"
                                        aria-label="Reportar falla"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            setFallaProd({
                                                id: prod.id,
                                                nombre: prod.nombre,
                                                marca: prod.marca?.nombre || null,
                                                grupoEquivalenciaId: prod.grupoEquivalenciaId || null,
                                                grupoNombre: prod.grupoEquivalencia?.nombre || null,
                                            });
                                        }}
                                    >
                                        <IconPackageOff size={14} />
                                    </ActionIcon>
                                </Tooltip>
                            )}
                            {faltaTarifa ? (
                                <Badge color="gray" variant="light" size={compactoPres ? 'sm' : (isMobile ? 'md' : 'lg')} px={6} tt="none">Elige tarifa</Badge>
                            ) : (
                                <Badge color={info.simbolo === 'Bs' ? 'teal' : 'blue'} variant="light" size={compactoPres ? 'sm' : (isMobile ? 'md' : 'lg')} px={6}>
                                    <PrecioVisual valor={info.precio} simbolo={info.simbolo} size={isMobile ? 'xs' : 'sm'} fw={700} />
                                </Badge>
                            )}
                        </Group>
                        {!isMobile && botonesPresentacion}
                    </Stack>
                </Group>
            </Paper>
        );
    };

    const sinResultados = productos && !productosFiltrados.length && (
        <Text c="dimmed" ta="center" size="sm" py="lg">{busquedaProducto.trim() ? `No hay productos que coincidan con «${busquedaProducto.trim()}».` : 'No hay productos.'}</Text>
    );

    const selectorDocumento = !esPresupuesto && (
        <Box>
            <Text size={isMobile ? 'sm' : 'xs'} fw={700} mb={2}>Documento a emitir <Text span c="red.7" fw={800}>*</Text></Text>
            <SegmentedControl
                size={isMobile ? 'md' : 'xs'} fullWidth={isMobile} w={isMobile ? undefined : 360}
                value={formVenta.values.tipoDocumento} onChange={cambiarDocumento}
                style={faltaDocumento ? { outline: '2px solid #e03131', outlineOffset: 1 } : undefined}
                color={docElegido === 'FACTURA' ? 'red.7' : 'blue.7'}
                data={[
                    { value: 'FACTURA', label: 'Factura (con IVA 16%)' },
                    { value: 'NOTA', label: 'Nota de entrega (sin IVA)' },
                ]}
            />
        </Box>
    );

    const bloqueDocumento = esPresupuesto ? (
        <Paper p={isMobile ? '6px 8px' : 'sm'} mb={isMobile ? 6 : 'sm'} bg="teal.0" radius={isMobile ? 'sm' : 'md'} withBorder>
            <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
                <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
                    <ThemeIcon size={isMobile ? 'sm' : 'lg'} variant="light" color="teal"><IconFileInvoice size={isMobile ? 15 : 20} /></ThemeIcon>
                    <Box style={{ minWidth: 0 }}>
                        <Text size={isMobile ? 'sm' : 'lg'} fw={800} c="teal.9">PRESUPUESTO</Text>
                        <Text fz={isMobile ? 10.5 : 'xs'} c="dimmed" lh={1.2}>Con IVA · no es documento fiscal ni toca el inventario</Text>
                    </Box>
                </Group>
                <NumberInput label="Válido (días)" size={isMobile ? 'xs' : tamCampo} w={isMobile ? 82 : 110} min={1} max={365} allowDecimal={false} allowNegative={false} inputMode="numeric" style={{ flexShrink: 0 }} {...formVenta.getInputProps('validoDias')} />
            </Group>
        </Paper>
    ) : (
        <Paper p="xs" mb="xs" bg={esFactura ? 'red.0' : 'gray.1'} radius="md" withBorder>
            <Box mb="xs">{selectorDocumento}</Box>
            {faltaDocumento && <Text size="xs" fw={600} c="red.8" mb="xs">Elige FACTURA o NOTA DE ENTREGA: es obligatorio antes de asentar.</Text>}
            <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
                <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
                    <ThemeIcon size={isMobile ? 'md' : 'lg'} variant="light" color={esFactura ? 'red' : 'blue'}>
                        <IconReceiptTax size={isMobile ? 16 : 20} />
                    </ThemeIcon>
                    <Box style={{ minWidth: 0 }}>
                        <Text size="xs" c="dimmed" tt="uppercase" fw={700}>Emitir:</Text>
                        <Text size={isMobile ? 'md' : 'lg'} fw={800} lh={1.2} c={esFactura ? 'red.9' : 'blue.9'}>{tipoDocumentoActual}</Text>
                    </Box>
                </Group>
                {talonario ? (
                    <TextInput label="N° de factura (talonario)" placeholder="0123" size={tamCampo} w={isMobile ? 128 : 150} fw={700} autoComplete="off" style={{ flexShrink: 0 }} {...formVenta.getInputProps('numeroDocumento')} />
                ) : (!faltaDocumento && (
                    <Box ta="right" style={{ flexShrink: 0 }}>
                        <Text fz={10} c="dimmed" fw={700} tt="uppercase" lh={1.2}>Se registrará como</Text>
                        <Text fw={900} fz={isMobile ? 20 : 24} lh={1.1} c={esFactura ? 'red.9' : 'blue.9'}>{formVenta.values.numeroDocumento}</Text>
                        {esVendedor && <Text fz={10} c="dimmed" lh={1.2}>El sistema confirma el número al asentar</Text>}
                    </Box>
                ))}
            </Group>
            {esFactura && puedeEditarPrecio && (
                <Switch mt="xs" color="grape" size="sm" label="Factura de talonario (hecha a mano)" description="Se carga con el número y el control que trae el talonario (serie FM-). No usa el correlativo ni el control de la forma libre."
                    checked={Boolean(formVenta.values.facturaTalonario)} onChange={(e) => formVenta.setFieldValue('facturaTalonario', e.currentTarget.checked)} />
            )}
            {/* En la computadora van lado a lado (la explicación debajo del campo) para que el carrito tenga espacio */}
            {(esFactura || puedeEditarPrecio) && (
                <SimpleGrid cols={!isMobile && esFactura && puedeEditarPrecio ? 2 : 1} spacing="xs" mt="xs">
                    {esFactura && (talonario || controlInicial) && (
                        <TextInput label={talonario ? 'N° de control del talonario' : 'N° de control'} withAsterisk={talonario} placeholder={talonario ? (guiaTalonario?.controlSugerido || '00-0000000') : (siguienteControl || '00-000000')} description={talonario ? `Escribe el control impreso en esta factura del talonario (distinto al de la forma libre).${guiaTalonario?.ultima ? ` La última cargada fue ${guiaTalonario.ultima.numero}, control ${guiaTalonario.ultima.control}.` : ''}` : (siguienteControl ? `Vacío = toma el siguiente: ${siguienteControl}. Si la forma que vas a imprimir trae otro, escríbelo.` : undefined)} size={tamCampo} autoComplete="off" {...formVenta.getInputProps('numeroControl')} />
                    )}
                    {puedeEditarPrecio && (
                        <TextInput type="date" label="Fecha de emisión" withAsterisk={talonario}
                            description={talonario ? 'Obligatoria en factura manual (toma la tasa BCV de ese día).' : 'Vacía = hoy. Si copias una factura o nota de otro día, elige esa fecha (toma la tasa BCV de ese día).'}
                            inputWrapperOrder={isMobile ? undefined : ['label', 'input', 'description', 'error']}
                            styles={(faltaFechaTalonario || sinTasaFecha) ? { input: { border: '2px solid #e03131' } } : undefined}
                            error={faltaFechaTalonario ? 'La factura manual exige su fecha' : (sinTasaFecha ? 'No hay tasa BCV registrada para esta fecha' : null)}
                            size={tamCampo} max={fechaCaracas()} {...formVenta.getInputProps('fechaEmision')} />
                    )}
                </SimpleGrid>
            )}
        </Paper>
    );

    // Al mayor el cliente es obligatorio; al detal es opcional (venta sola, sin cliente) y se puede crear uno nuevo con cédula, nombre y teléfono
    const selectClienteFila = (
        <Group wrap="nowrap" gap="xs" align="flex-end">
            <Select
                style={{ flex: 1, minWidth: 0 }} size={tamCampo}
                label={esPresupuesto ? 'Cliente (opcional)' : (tipoVenta === 'MAYOR' ? 'Cliente mayorista' : (requiereCliente ? 'Cliente' : 'Cliente (opcional, solo nota de entrega)'))}
                placeholder={requiereCliente ? 'Seleccione…' : 'Sin cliente'}
                withAsterisk={requiereCliente}
                searchable
                clearable={!requiereCliente}
                nothingFoundMessage="No hay coincidencias: crea uno con el botón +"
                data={opcionesClientes}
                styles={faltaCliente ? { input: { border: '2px solid #e03131' } } : undefined}
                {...formVenta.getInputProps('clienteId')}
            />
            <ActionIcon size={isMobile ? 42 : 36} radius="md" variant="light" color="grape" onClick={() => setModalCrearCliente(true)} title="Crear cliente nuevo" aria-label="Crear cliente nuevo">
                <IconPlus size={20} />
            </ActionIcon>
        </Group>
    );

    // Elegir vendedor externo para un cliente que no tiene (solo administración): asigna al cliente (y a la venta le genera comisión) o deja constancia de que no tiene
    const elegirVendedorExterno = async (v) => {
        if (!v) return;
        if (v === 'NINGUNO') { setVendExtDecision('NINGUNO'); return; }
        const vend = vendedoresExternos.find((x) => String(x.id) === v);
        if (!window.confirm(`¿Asignar a ${clienteSeleccionado?.nombre} como cliente de ${vend?.nombre}? Esta venta y sus cuentas por cobrar pendientes le generarán comisión a ${vend?.nombre}.`)) return;
        setAsignandoVend(true);
        try {
            const r = await fetch(`/api/clientes/${clienteSeleccionado.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ vendedorComisionId: Number(v) }) });
            const c = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(c.error || 'No se pudo asignar');
            const a = c.comisionesAsociadas;
            notifications.show({ color: 'teal', message: `${clienteSeleccionado.nombre} ahora es cliente de ${vend?.nombre}${a?.facturas ? `. Se asociaron ${a.facturas} cuenta(s) por cobrar pendientes (comisión $${Number(a.comisionUsd).toFixed(2)})` : ''}`, autoClose: 9000 });
            await queryClient.invalidateQueries({ queryKey: ['clientes-pos'] });
        } catch (e) { notifications.show({ color: 'red', title: 'No se asignó', message: e.message }); } finally { setAsignandoVend(false); }
    };

    const extrasCliente = (
        <>
        {/* Datos del cliente elegido: documento, dirección, teléfono y correo (se guardan en su ficha). En la factura, dirección y RIF/cédula son obligatorios. */}
        {clienteSeleccionado && !esPresupuesto && (
            <Paper withBorder p="xs" radius="md" style={(faltaDireccionCli || faltaIdCli) ? { border: '2px solid #e03131' } : undefined}>
                <Text size="xs" fw={700} mb={4}>
                    Datos del cliente {exigeDatosFiscales ? '(la dirección y el RIF o cédula son obligatorios en la factura)' : '(en la nota de entrega no son obligatorios, pero conviene tenerlos)'}
                </Text>
                <Stack gap={6}>
                    <Group gap="xs" align="flex-start" wrap={isMobile ? 'wrap' : 'nowrap'} grow>
                        {idProvisional ? (
                            <TextInput size={isMobile ? 'md' : 'xs'} label="RIF o cédula" withAsterisk={exigeDatosFiscales} placeholder="J-12345678-9 o V-12345678" value={datosCli.identificacion}
                                onChange={(e) => { const v = e.currentTarget.value; setDatosCli((d) => ({ ...d, identificacion: v })); }} error={faltaIdCli ? 'Falta el RIF o la cédula (este cliente no lo tiene registrado)' : null} />
                        ) : (
                            <Box>
                                <Text fz={isMobile ? 'sm' : 'xs'} fw={500}>RIF o cédula</Text>
                                <Text fw={800} size="sm" lh={1.6}>{idClienteBD}</Text>
                            </Box>
                        )}
                        <TextInput size={isMobile ? 'md' : 'xs'} type="tel" inputMode="tel" label="Teléfono" placeholder="(opcional)" value={datosCli.telefono} onChange={(e) => { const v = e.currentTarget.value; setDatosCli((d) => ({ ...d, telefono: v })); }} />
                        <TextInput size={isMobile ? 'md' : 'xs'} type="email" label="Correo" placeholder="(opcional)" value={datosCli.email} onChange={(e) => { const v = e.currentTarget.value; setDatosCli((d) => ({ ...d, email: v })); }} />
                    </Group>
                    <TextInput size={isMobile ? 'md' : 'xs'} label="Dirección" withAsterisk={exigeDatosFiscales} placeholder={exigeDatosFiscales ? 'Obligatoria en la factura' : 'Recomendable'} value={datosCli.direccion}
                        onChange={(e) => { const v = e.currentTarget.value; setDatosCli((d) => ({ ...d, direccion: v })); }} error={faltaDireccionCli ? 'Falta la dirección' : null} />
                </Stack>
            </Paper>
        )}
        {/* Vendedor externo: si el cliente ya es de uno, se avisa; si no, administración tiene que decidir */}
        {clienteSeleccionado && !esPresupuesto && (() => {
            const duenoExt = vendedoresExternos.find((v) => String(v.id) === String(clienteSeleccionado.vendedorComisionId));
            const documento = tipoDocumentoActual === 'FACTURA' ? 'factura' : 'nota de entrega';
            if (clienteSeleccionado.vendedorComisionId) {
                const nombre = duenoExt?.nombre || datosVendExt?.vendedores?.find((v) => String(v.id) === String(clienteSeleccionado.vendedorComisionId))?.nombre || 'un vendedor externo';
                return (
                    <Alert color="grape" variant="light" p={isMobile ? 'xs' : 6} title={isMobile ? `Cliente del vendedor ${nombre}` : undefined}>
                        <Text size="xs">Esta {documento} generará comisión para <b>{nombre}</b>{duenoExt?.porcentaje ? ` (${Number(duenoExt.porcentaje)} %)` : ''}.</Text>
                    </Alert>
                );
            }
            if (esVendedor) {
                return (
                    <Alert color="yellow" variant="light" p={isMobile ? 'xs' : 6}>
                        <Text size="xs"><b>Cliente sin vendedor externo.</b> Esta {documento} no generará comisión. Si es de un vendedor, pídele a administración que se lo asigne.</Text>
                    </Alert>
                );
            }
            return (
                <Paper withBorder p="xs" radius="md" style={faltaVendedorExt ? { border: '2px solid #e03131' } : undefined}>
                    <Select
                        size={isMobile ? 'md' : 'xs'} label="Vendedor externo (comisión)" withAsterisk allowDeselect={false} placeholder="Elige una opción"
                        description="Este cliente no tiene vendedor externo. Elige uno (queda como su vendedor y esta venta le genera comisión) o «No tiene vendedor externo»."
                        error={faltaVendedorExt ? 'Elige una opción antes de asentar' : null}
                        data={[{ value: 'NINGUNO', label: 'No tiene vendedor externo' }, ...vendedoresExternos.map((v) => ({ value: String(v.id), label: `${v.nombre} (${Number(v.porcentaje)} %)` }))]}
                        value={vendExtDecision} onChange={elegirVendedorExterno} disabled={asignandoVend}
                    />
                </Paper>
            );
        })()}
        </>
    );

    const campoCliente = (
        <Stack gap="xs">
            {selectClienteFila}
            {extrasCliente}
        </Stack>
    );

    const campoTarifa = (
        <Select
            label="Tarifa (precio base de la venta)" size={tamCampo} data={opcionesTarifa} allowDeselect={false} withAsterisk
            placeholder="Elige la tarifa" value={formVenta.values.tipoPrecio || null} onChange={cambiarTarifa}
            disabled={tarifaBloqueada} styles={faltaTarifa ? { input: { border: '2px solid #e03131' } } : undefined}
            description={tarifaBloqueada ? 'Para cambiar la tarifa vacía el carrito' : (esFacturaDoc ? 'Factura: solo P4 o P5 (bolívares)' : undefined)}
            error={faltaTarifa && !(!esPresupuesto && faltaDocumento) ? 'Elige la tarifa antes de agregar productos' : null}
        />
    );

    // «Forma de cobro»: grande y a la vista, porque de ella depende que la factura registre el pago (contado) o quede una cuenta por cobrar (crédito)
    const selectorCobro = !esPresupuesto && cobroEsEleccion && (
        <Box mb="xs">
            <Text size="sm" fw={700} mb={2}>Forma de cobro <Text span c="red.7" fw={800}>*</Text></Text>
            <SegmentedControl fullWidth size={isMobile ? 'md' : 'sm'} value={formVenta.values.condicionPago} onChange={(v) => formVenta.setFieldValue('condicionPago', v)}
                style={faltaCobro ? { outline: '2px solid #e03131', outlineOffset: 1 } : undefined}
                color={formVenta.values.condicionPago === 'Credito' ? 'orange.7' : 'green.7'}
                data={[{ value: 'Contado', label: 'Contado (cobra ahora)' }, { value: 'Credito', label: 'Crédito (queda por cobrar)' }]} />
            <Text size="xs" mt={4} fw={600} c={faltaCobro ? 'red.8' : (formVenta.values.condicionPago === 'Credito' ? 'orange.8' : 'green.8')}>
                {faltaCobro ? `Elige CONTADO o CRÉDITO: es obligatorio antes de asentar.${clienteTieneCredito ? ' Este cliente tiene crédito habilitado.' : ''}` : formVenta.values.condicionPago === 'Credito'
                    ? `Esta venta saldrá A CRÉDITO${formVenta.values.clienteId ? ` a ${Number(formVenta.values.diasCredito) || diasDelCliente} días` : ' (elige el cliente)'}: no se registra pago, queda en Cuentas por cobrar.`
                    : 'Esta venta saldrá DE CONTADO: se registra el pago ahora.'}
            </Text>
        </Box>
    );

    const filaIvaCondicion = !esPresupuesto && (
        <>
            <Text size="xs" fw={700} mb="xs" c={conIva ? 'red.8' : 'dimmed'}>{faltaDocumento ? 'IVA: lo define el documento que elijas' : (conIva ? 'Con IVA (16%): es una factura' : 'Sin IVA: es una nota de entrega')}</Text>
            {selectorCobro}
        </>
    );

    const filaCredito = !esPresupuesto && esCredito && (
        <Box mb="sm">
            <NumberInput label="Días de crédito" size={tamCampo} min={0} max={365} allowDecimal={false} allowNegative={false} inputMode="numeric" w={isMobile ? '100%' : 180}
                readOnly={!puedeEditarPrecio} disabled={!formVenta.values.clienteId}
                description={!formVenta.values.clienteId ? 'Elige el cliente' : `El cliente tiene ${diasDelCliente} días${puedeEditarPrecio ? '' : ' (solo administración los cambia)'}`}
                {...formVenta.getInputProps('diasCredito')} onBlur={confirmarDias} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); confirmarDias(); } }} />
            {alcanceDias && <Text size="xs" c="dimmed" mt={2}>{alcanceDias.alcance === 'cliente' ? `Se guardará también como los días de crédito de ${clienteDelCredito?.nombre || 'este cliente'}.` : 'Solo para esta factura.'}</Text>}
        </Box>
    );

    const filaPago = !esPresupuesto && formVenta.values.condicionPago === 'Contado' && (
        <SimpleGrid cols={isMobile && esEfectivo ? 1 : 2} spacing="sm" mb="sm">
            <Select label="Método de pago" size={tamCampo} data={opcionesMetodoPago} allowDeselect={false} withAsterisk placeholder={faltaTarifa ? 'Elige primero la tarifa' : 'Elige cómo se paga'}
                value={formVenta.values.metodoPago || null} onChange={(v) => formVenta.setFieldValue('metodoPago', v || '')} disabled={faltaTarifa}
                styles={faltaMetodo ? { input: { border: '2px solid #e03131' } } : undefined} error={faltaMetodo && !faltaTarifa ? 'Elige el método de pago' : null} />
            {!esEfectivo && formVenta.values.metodoPago ? (
                <TextInput label="Referencia" placeholder="Últimos 6 dígitos" size={tamCampo} autoComplete="off" {...formVenta.getInputProps('referencia')} />
            ) : (!isMobile && <Box />)}
        </SimpleGrid>
    );

    const OPCIONES_ENTREGA_POS = [
        { value: 'sitio', label: 'Entrega en el momento (cliente en sitio · sin empaque)' },
        { value: 'pickup', label: 'El cliente lo va a buscar (hay que empacar)' },
        { value: 'delivery', label: 'Lo va a buscar un chofer o agencia (hay que empacar)' },
    ];
    const ETIQUETA_ENTREGA_CORTA = {
        sitio: 'En el momento',
        pickup: 'Retira cliente (empacar)',
        delivery: 'Retira chofer (empacar)',
    };
    const entregaActual = formVenta.values.tipoEntrega || '';
    const etiquetaEntregaCorta = ETIQUETA_ENTREGA_CORTA[entregaActual] || '';

    const campoEntrega = !esPresupuesto && (
        <SimpleGrid cols={isMobile ? 1 : (entregaActual === 'delivery' ? 3 : 1)} spacing={isMobile ? 'xs' : 'sm'}>
            <Select
                label="Método de entrega"
                size={isMobile ? tamCampo : 'xs'}
                withAsterisk
                allowDeselect={false}
                placeholder="Elige cómo se entrega el pedido…"
                data={OPCIONES_ENTREGA_POS}
                value={entregaActual || null}
                onChange={(v) => formVenta.setFieldValue('tipoEntrega', v || '')}
                styles={faltaEntrega ? { input: { border: '2px solid #e03131' } } : undefined}
                error={faltaEntrega ? 'Elige el método de entrega antes de agregar productos' : null}
            />
            {entregaActual === 'delivery' && (
                <>
                    <TextInput placeholder="(Opcional: se confirma al despachar)" label="¿Chofer o agencia que retira?" size={isMobile ? tamCampo : 'xs'} {...formVenta.getInputProps('quienRetira')} />
                    <NumberInput placeholder="(Opcional)" label={`Flete (${simboloMoneda})`} size={isMobile ? tamCampo : 'xs'} decimalScale={2} min={0} allowNegative={false} inputMode="decimal" hideControls {...formVenta.getInputProps('costoFlete')} />
                </>
            )}
        </SimpleGrid>
    );

    const campoObservaciones = esPresupuesto && (
        <Textarea mb="sm" size={tamCampo} label="Observaciones (opcional, salen en el presupuesto)" autosize minRows={isMobile ? 2 : 1} maxRows={4} {...formVenta.getInputProps('notas')} />
    );

    const etiquetasRenglon = (item) => (
        <>
            {item.tieneDescuento && <Badge size="xs" color="red" variant="filled">-{item.porcentajeDescuento}%</Badge>}
            {esExento(item) && conIva && <Badge size="xs" color="gray" variant="light">EXENTO</Badge>}
        </>
    );

    // Carrito del teléfono: tarjetas compactas con botones táctiles claros (más compactas en Presupuestos)
    const tarjetasCarrito = (
        <Stack gap={4}>
            {carrito.map((item, idxItem) => (
                <Paper
                    key={item.clave}
                    withBorder
                    radius="sm"
                    p={esPresupuesto ? '6px 8px' : 8}
                    bg="white"
                    style={{ borderLeft: `3px solid ${item.isFicticio ? '#ae3ec9' : (item.presentacion !== 'UNIDAD' ? '#7048e8' : '#1971c2')}` }}
                >
                    <Group wrap="nowrap" align="flex-start" gap={6}>
                        {!esPresupuesto && (
                            item.isFicticio
                                ? <Avatar color="grape" size={32} radius="sm"><IconEdit size={14} /></Avatar>
                                : <Avatar src={item.imagen || item.marcaImagen} size={32} radius="sm"><IconPackage size={14} /></Avatar>
                        )}
                        <Box style={{ flex: 1, minWidth: 0 }}>
                            {item.isFicticio ? (
                                <NombreFicticioEditable valor={item.nombre} compact onCommit={(n) => fijarNombreFicticio(item.clave, n)} />
                            ) : (
                                <Text fw={700} fz={esPresupuesto ? 12.5 : 13} lineClamp={2} lh={1.2}>{item.nombre}</Text>
                            )}
                            <Group gap={4} mt={2} wrap="wrap">
                                {etiquetasRenglon(item)}
                                {!item.isFicticio && item.presentacion !== 'UNIDAD' && <Badge size="xs" color="grape.7" variant="filled" tt="none">{item.presentacionEtiqueta} · {item.cantidad} und</Badge>}
                                {item.isFicticio && <Badge size="xs" color="grape" variant="light">Ficticio 1010</Badge>}
                                {!item.isFicticio && item.marcaNombre && <Text fz={11} c="dimmed">{item.marcaNombre}</Text>}
                            </Group>
                        </Box>
                        <ActionIcon size={esPresupuesto ? 'xs' : 'sm'} color="red" variant="subtle" onClick={() => eliminarItem(item.clave)} aria-label="Quitar del carrito">
                            <IconTrash size={esPresupuesto ? 15 : 16} />
                        </ActionIcon>
                    </Group>
                    <Group justify="space-between" align="center" mt={esPresupuesto ? 4 : 6} wrap="nowrap" gap={6}>
                        <Group gap={esPresupuesto ? 3 : 4} wrap="nowrap">
                            <ActionIcon size={esPresupuesto ? 26 : 32} radius="sm" color="gray" variant="light" onClick={() => cambiarCantidad(item.clave, -1)} aria-label="Uno menos">
                                <IconMinus size={esPresupuesto ? 13 : 15} />
                            </ActionIcon>
                            <NumberInput
                                value={item.cantidadPres}
                                onChange={(val) => setCantidadAbsoluta(item.clave, val)}
                                min={1} allowDecimal={false} allowNegative={false} size="xs" w={esPresupuesto ? 44 : 52} hideControls inputMode="numeric"
                                aria-label="Cantidad"
                                styles={{ input: { textAlign: 'center', fontWeight: 900, color: '#1971c2', backgroundColor: '#f8f9fa', paddingInline: 2, ...(esPresupuesto ? { height: 26, minHeight: 26 } : {}) } }}
                            />
                            <ActionIcon size={esPresupuesto ? 26 : 32} radius="sm" color="blue" variant="light" onClick={() => cambiarCantidad(item.clave, 1)} aria-label="Uno más">
                                <IconPlus size={esPresupuesto ? 13 : 15} />
                            </ActionIcon>
                        </Group>
                        {esPresupuesto ? (
                            <Group gap={6} align="center" wrap="nowrap" style={{ minWidth: 0 }}>
                                {puedeFijarPrecio ? (
                                    <PrecioEditable valor={item.precio} simbolo={item.simbolo} editado={Boolean(item.precioManual)} size="xs" onCommit={(n) => fijarPrecio(item.clave, n)} onRestablecer={() => restablecerPrecio(item.clave)} />
                                ) : (
                                    <Text fz={11} c="dimmed"><PrecioVisual valor={item.precio} simbolo={item.simbolo} size="xs" fw={600} /></Text>
                                )}
                                <PrecioVisual valor={montoRenglonDe(idxItem)} simbolo={item.simbolo} size="sm" fw={800} />
                            </Group>
                        ) : (
                            <Box ta="right" style={{ minWidth: 0 }}>
                                {puedeFijarPrecio ? (
                                    <PrecioEditable valor={item.precio} simbolo={item.simbolo} editado={Boolean(item.precioManual)} size="xs" onCommit={(n) => fijarPrecio(item.clave, n)} onRestablecer={() => restablecerPrecio(item.clave)} />
                                ) : (
                                    <Text fz={11} c="dimmed">c/u <PrecioVisual valor={item.precio} simbolo={item.simbolo} size="xs" fw={600} /></Text>
                                )}
                                <PrecioVisual valor={montoRenglonDe(idxItem)} simbolo={item.simbolo} size="md" fw={800} />
                            </Box>
                        )}
                    </Group>
                    {!item.isFicticio && !esPresupuesto && (
                        <Checkbox size="xs" mt={6} color="teal" label="Afectar inventario" checked={item.afectaInventario} onChange={(e) => toggleAfectaInventario(item.clave, e.currentTarget.checked)} />
                    )}
                </Paper>
            ))}
        </Stack>
    );

    // Renglones compactos (una sola línea, ~34 px): el carrito tiene que mostrar al menos 11 sin desplazarse
    const tablaCarrito = (
        <Table striped highlightOnHover verticalSpacing={3} horizontalSpacing={6} stickyHeader fz="sm" style={{ tableLayout: 'fixed' }}>
            <Table.Thead style={{ background: '#fff', zIndex: 2 }}>
                <Table.Tr>
                    <Table.Th>Producto</Table.Th>
                    <Table.Th style={{ width: 150, textAlign: 'center' }}>Cantidad</Table.Th>
                    <Table.Th style={{ width: puedeFijarPrecio ? 150 : 110, textAlign: 'right' }}>Unit.</Table.Th>
                    <Table.Th style={{ width: 110, textAlign: 'right' }}>Total</Table.Th>
                    {!esPresupuesto && <Table.Th style={{ width: 40, textAlign: 'center' }} title="Afectar inventario">Inv.</Table.Th>}
                    <Table.Th style={{ width: 34 }}></Table.Th>
                </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
                {carrito.map((item, idxItem) => (
                    <Table.Tr key={item.clave}>
                        <Table.Td>
                            <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
                                {item.isFicticio ? (
                                    <Avatar color="grape" size={24} radius="sm"><IconEdit size={13} /></Avatar>
                                ) : (
                                    <Avatar src={item.imagen || item.marcaImagen} size={24} radius="sm"><IconPackage size={13} /></Avatar>
                                )}
                                {item.isFicticio ? (
                                    <NombreFicticioEditable valor={item.nombre} onCommit={(n) => fijarNombreFicticio(item.clave, n)} />
                                ) : (
                                    <Text fw={600} size="sm" lineClamp={1} title={item.nombre} style={{ minWidth: 0, flex: '0 1 auto' }}>{item.nombre}</Text>
                                )}
                                {etiquetasRenglon(item)}
                                {!item.isFicticio && item.presentacion !== 'UNIDAD' && (
                                    <Badge size="xs" color="grape" variant="filled" tt="none" style={{ flexShrink: 0 }}>{item.presentacionEtiqueta} · {item.cantidad} und</Badge>
                                )}
                                {item.isFicticio
                                    ? <Text size="xs" c="dimmed" style={{ flexShrink: 0 }}>1010</Text>
                                    : item.marcaNombre && <Text size="xs" c="dimmed" lineClamp={1} style={{ flexShrink: 1, minWidth: 0 }}>{item.marcaNombre}</Text>}
                            </Group>
                        </Table.Td>

                        <Table.Td>
                            <Group gap={4} wrap="nowrap" justify="center">
                                <ActionIcon size="sm" color="gray" variant="light" onClick={() => cambiarCantidad(item.clave, -1)} aria-label="Uno menos">
                                    <IconMinus size={14} />
                                </ActionIcon>
                                <NumberInput
                                    value={item.cantidadPres}
                                    onChange={(val) => setCantidadAbsoluta(item.clave, val)}
                                    min={1} allowDecimal={false} allowNegative={false} size="xs" w={60} hideControls aria-label="Cantidad"
                                    styles={{ input: { textAlign: 'center', fontWeight: 900, fontSize: '0.95rem', color: '#1971c2', backgroundColor: '#f8f9fa', height: 26, minHeight: 26 } }}
                                />
                                <ActionIcon size="sm" color="blue" variant="light" onClick={() => cambiarCantidad(item.clave, 1)} aria-label="Uno más">
                                    <IconPlus size={14} />
                                </ActionIcon>
                            </Group>
                        </Table.Td>

                        <Table.Td style={{ textAlign: 'right' }}>
                            {puedeFijarPrecio ? (
                                <PrecioEditable
                                    valor={item.precio} simbolo={item.simbolo} editado={Boolean(item.precioManual)}
                                    onCommit={(n) => fijarPrecio(item.clave, n)} onRestablecer={() => restablecerPrecio(item.clave)}
                                />
                            ) : (
                                <PrecioVisual valor={item.precio} simbolo={item.simbolo} size="sm" fw={500} />
                            )}
                        </Table.Td>
                        <Table.Td style={{ textAlign: 'right' }}>
                            <PrecioVisual valor={montoRenglonDe(idxItem)} simbolo={item.simbolo} size="sm" fw={800} />
                        </Table.Td>
                        {!esPresupuesto && (
                            <Table.Td style={{ textAlign: 'center' }}>
                                {!item.isFicticio && (
                                    <Checkbox
                                        size="xs" color="teal" aria-label={`Afectar inventario: ${item.nombre}`} title="Afectar inventario"
                                        checked={item.afectaInventario}
                                        onChange={(e) => toggleAfectaInventario(item.clave, e.currentTarget.checked)}
                                        styles={{ root: { display: 'flex', justifyContent: 'center' } }}
                                    />
                                )}
                            </Table.Td>
                        )}
                        <Table.Td style={{ textAlign: 'right' }}>
                            <ActionIcon size="sm" color="red" variant="subtle" onClick={() => eliminarItem(item.clave)} aria-label="Quitar del carrito">
                                <IconTrash size={16} />
                            </ActionIcon>
                        </Table.Td>
                    </Table.Tr>
                ))}
            </Table.Tbody>
        </Table>
    );

    // ---------------- Computadora: filas compactas (el carrito es lo que importa, así que lo de arriba ocupa lo mínimo) ----------------
    const ayudaDocEscritorio = faltaDocumento ? 'Elige FACTURA o NOTA DE ENTREGA: es obligatorio antes de asentar. Factura = con IVA; nota de entrega = sin IVA. El número de control se asigna al imprimir.' : [
        talonario ? `Control del talonario (distinto al de la forma libre).${guiaTalonario?.ultima ? ` Última cargada: ${guiaTalonario.ultima.numero}, control ${guiaTalonario.ultima.control}.` : ''}` : (esFactura && siguienteControl ? `Control vacío = toma el siguiente (${siguienteControl}).` : ''),
        puedeEditarPrecio ? (talonario ? 'Fecha obligatoria en factura manual (toma la tasa BCV de ese día).' : 'Fecha vacía = hoy; si copias un documento de otro día, elige esa fecha (toma la tasa BCV de ese día).') : '',
    ].filter(Boolean).join(' ');
    const colorAyudaDoc = faltaDocumento ? 'red.8' : 'dimmed';
    const docEscritorio = esPresupuesto ? bloqueDocumento : (
        <Paper p={6} bg={esFactura ? 'red.0' : 'gray.1'} radius="md" withBorder>
            <Group gap="sm" align="flex-end" wrap="wrap">
                {selectorDocumento}
                {!faltaDocumento && (talonario
                    ? <TextInput label="N° de factura (talonario)" placeholder="0123" size="xs" w={160} autoComplete="off" {...formVenta.getInputProps('numeroDocumento')} />
                    : (
                        <Box>
                            <Text fz={10} c="dimmed" fw={700} tt="uppercase" lh={1.2}>{esFactura ? 'Se registrará como factura' : 'Se registrará como nota de entrega'}</Text>
                            <Text fw={900} fz={22} lh={1.15} c={esFactura ? 'red.9' : 'blue.9'}>{formVenta.values.numeroDocumento}</Text>
                            {esVendedor && <Text fz={10} c="dimmed" lh={1.2}>El sistema confirma el número al asentar</Text>}
                        </Box>
                    ))}
                {esFactura && (talonario || controlInicial) && (
                    <TextInput label={talonario ? 'N° de control del talonario' : 'N° de control'} withAsterisk={talonario} placeholder={talonario ? (guiaTalonario?.controlSugerido || '00-0000000') : (siguienteControl || '00-000000')} size="xs" w={170} autoComplete="off" {...formVenta.getInputProps('numeroControl')} />
                )}
                {puedeEditarPrecio && (
                    <TextInput type="date" label="Fecha de emisión" withAsterisk={talonario} size="xs" w={155} max={fechaCaracas()}
                        styles={(faltaFechaTalonario || sinTasaFecha) ? { input: { border: '2px solid #e03131' } } : undefined}
                        {...formVenta.getInputProps('fechaEmision')} />
                )}
                {esFactura && puedeEditarPrecio && (
                    <Switch color="grape" size="xs" pb={6} label="Factura de talonario (hecha a mano)" checked={Boolean(formVenta.values.facturaTalonario)} onChange={(e) => formVenta.setFieldValue('facturaTalonario', e.currentTarget.checked)} />
                )}
            </Group>
            {ayudaDocEscritorio && <Text size="xs" c={colorAyudaDoc} fw={faltaDocumento ? 600 : undefined} mt={4} lh={1.25}>{ayudaDocEscritorio}</Text>}
        </Paper>
    );

    // Cliente, tarifa e IVA en la misma fila
    const filaClienteEscritorio = (
        <Group gap="xs" align="flex-end" wrap="nowrap">
            <Box style={{ flex: 1, minWidth: 0 }}>{selectClienteFila}</Box>
            <Box w={210} style={{ flexShrink: 0 }}>{campoTarifa}</Box>
            {!esPresupuesto && !faltaDocumento && (
                <Badge size="lg" mb={4} variant="light" color={conIva ? 'red' : 'gray'} style={{ flexShrink: 0 }}>{conIva ? 'Con IVA 16%' : 'Sin IVA'}</Badge>
            )}
        </Group>
    );

    // Forma de cobro, días de crédito o método de pago, y el aviso de lo que va a pasar, todo en una fila
    const mensajeCobro = faltaCobro
        ? `Elige CONTADO o CRÉDITO: es obligatorio antes de asentar.${clienteTieneCredito ? ' Este cliente tiene crédito habilitado.' : ''}`
        : formVenta.values.condicionPago === 'Credito'
        ? `Saldrá A CRÉDITO${formVenta.values.clienteId ? ` a ${Number(formVenta.values.diasCredito) || diasDelCliente} días` : ' (elige el cliente)'}: no se registra pago, queda en Cuentas por cobrar.`
        : 'Saldrá DE CONTADO: se registra el pago ahora.';
    const filaCobroEscritorio = !esPresupuesto && (
        <Group gap="sm" align="flex-end" wrap="wrap">
            {cobroEsEleccion && (
                <Box>
                    <Text size="xs" fw={700} mb={2}>Forma de cobro <Text span c="red.7" fw={800}>*</Text></Text>
                    <SegmentedControl size="xs" w={320} value={formVenta.values.condicionPago} onChange={(v) => formVenta.setFieldValue('condicionPago', v)}
                        style={faltaCobro ? { outline: '2px solid #e03131', outlineOffset: 1 } : undefined}
                        color={formVenta.values.condicionPago === 'Credito' ? 'orange.7' : 'green.7'}
                        data={[{ value: 'Contado', label: 'Contado (cobra ahora)' }, { value: 'Credito', label: 'Crédito (por cobrar)' }]} />
                </Box>
            )}
            {esCredito && (
                <NumberInput label="Días de crédito" size="xs" w={110} min={0} max={365} allowDecimal={false} allowNegative={false} inputMode="numeric"
                    readOnly={!puedeEditarPrecio} disabled={!formVenta.values.clienteId}
                    {...formVenta.getInputProps('diasCredito')} onBlur={confirmarDias} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); confirmarDias(); } }} />
            )}
            {formVenta.values.condicionPago === 'Contado' && (
                <>
                    <Select label="Método de pago" size="xs" w={190} data={opcionesMetodoPago} allowDeselect={false} withAsterisk placeholder={faltaTarifa ? 'Elige primero la tarifa' : 'Elige cómo se paga'}
                        value={formVenta.values.metodoPago || null} onChange={(v) => formVenta.setFieldValue('metodoPago', v || '')} disabled={faltaTarifa}
                        styles={faltaMetodo ? { input: { border: '2px solid #e03131' } } : undefined} error={faltaMetodo && !faltaTarifa ? 'Elige el método de pago' : null} />
                    {!esEfectivo && formVenta.values.metodoPago && <TextInput label="Referencia" placeholder="Últimos 6 dígitos" size="xs" w={150} autoComplete="off" {...formVenta.getInputProps('referencia')} />}
                </>
            )}
            <Text size="xs" fw={600} pb={6} style={{ flex: 1, minWidth: 220 }} c={faltaCobro ? 'red.8' : (formVenta.values.condicionPago === 'Credito' ? 'orange.8' : 'green.8')}>
                {mensajeCobro}{esCredito && alcanceDias ? (alcanceDias.alcance === 'cliente' ? ` Se guardará también como los días de crédito de ${clienteDelCredito?.nombre || 'este cliente'}.` : ' Solo para esta factura.') : ''}
            </Text>
        </Group>
    );

    // ---------------- Computadora: productos a la izquierda, documento y carrito a la derecha ----------------
    const contenidoEscritorio = (
        <>
            <Paper px="xs" py={4} mb={6} bg={sinTasaFecha ? 'red.0' : (usaFechaAnterior ? 'grape.0' : 'blue.0')} radius="md">
                <Group gap="xs" justify="space-between">
                    <Group gap="xs">
                        <IconExchange size={20} color={sinTasaFecha ? '#e03131' : (usaFechaAnterior ? '#7048e8' : '#1971C2')} />
                        <Text fw={600} c={sinTasaFecha ? 'red.9' : (usaFechaAnterior ? 'grape.9' : 'blue.9')}>
                            Tasa BCV{usaFechaAnterior ? ` (${fechaEmision})` : ''}:
                        </Text>
                        <Badge size="md" color={sinTasaFecha ? 'red' : (usaFechaAnterior ? 'grape' : 'blue')} variant="filled">
                            {cargandoTasaFecha ? 'Cargando…' : (sinTasaFecha ? 'Sin tasa registrada' : `${tasaActiva} Bs/$`)}
                        </Badge>
                        {origen && <Badge size="lg" color="teal" variant="light">{origen.numero ? `Presupuesto ${origen.numero}` : 'Venta dividida'}{origen.de > 1 ? ` · factura ${origen.parte} de ${origen.de}` : ''}</Badge>}
                    </Group>
                    <Group gap="xs">{botonImportarIA}{botonCero}</Group>
                </Group>
            </Paper>

            <Grid gutter="sm" m={0}>
                <Grid.Col span={{ base: 5, xl: 4 }} p={0} pr="sm">
                    <Paper withBorder p="sm" radius="md" h={ALTO_PANELES} style={{ display: 'flex', flexDirection: 'column' }}>
                        {buscador}
                        <ScrollArea style={{ flex: 1 }} type="auto">
                            <Stack gap="xs">
                                {productosFiltrados.map(filaProducto)}
                                {sinResultados}
                            </Stack>
                        </ScrollArea>
                    </Paper>
                </Grid.Col>

                <Grid.Col span={{ base: 7, xl: 8 }} p={0}>
                    {/* Si la pantalla es baja, el panel se desplaza entero en vez de achicar el carrito (que siempre deja lugar para 11 renglones) */}
                    <Paper withBorder p="sm" radius="md" h={ALTO_PANELES} style={{ display: 'flex', flexDirection: 'column', overflowY: 'auto' }}>
                        {/* Datos del documento: todo lo requerido arriba antes de agregar productos */}
                        <Stack gap={6} mb="xs">
                            {docEscritorio}
                            {campoEntrega}
                            {filaClienteEscritorio}
                            {extrasCliente}
                            {filaCobroEscritorio}
                        </Stack>

                        <Group justify="space-between" mb={4}>
                            <Text size="sm" fw={800} c="blue.9">{carrito.length} {carrito.length === 1 ? "renglón agregado" : "renglones agregados"} · {unidadesCarrito} und</Text>
                        </Group>
                        <ScrollArea style={{ flex: `1 0 ${ALTO_CARRITO}px` }} offsetScrollbars type="auto" mb="xs">
                            {carrito.length ? tablaCarrito : <Text c="dimmed" ta="center" size="sm" py="xl">Haz clic en un producto de la lista para agregarlo.</Text>}
                        </ScrollArea>

                        {campoObservaciones}

                        <Divider mb="xs" />

                        <Group justify="space-between" align="flex-end">
                            <Stack gap={2}>
                                <Group gap="xs">
                                    <Text size="xs" c="dimmed">Subtotal:</Text>
                                    <PrecioVisual valor={subtotal} simbolo={simboloMoneda} size="xs" c="dimmed" />
                                </Group>
                                <Group gap="xs">
                                    <Text size="xs" c="dimmed">IVA (16%):</Text>
                                    <PrecioVisual valor={montoIva} simbolo={simboloMoneda} size="xs" c="dimmed" />
                                </Group>
                                {costoFleteNum > 0 && (
                                    <Group gap="xs">
                                        <Text size="xs" c="dimmed">Flete:</Text>
                                        <PrecioVisual valor={costoFleteNum} simbolo={simboloMoneda} size="xs" c="dimmed" />
                                    </Group>
                                )}
                                <Group gap="xs" mt={2}>
                                    <Text fw={900} size="md" c="blue.9">Total a Pagar:</Text>
                                    <PrecioVisual valor={totalFinal} simbolo={simboloMoneda} size="lg" fw={900} c="blue.9" />
                                    {equivalenteTotal && <Text size="xs" c="dimmed">{equivalenteTotal}</Text>}
                                </Group>
                            </Stack>

                            {esPresupuesto ? (
                                <Button size="md" color="teal" leftSection={<IconFileInvoice size={20} />} onClick={guardarPresupuesto} loading={guardandoPresupuesto} disabled={carrito.length === 0}>
                                    {editando ? 'Guardar cambios' : 'Guardar presupuesto'}
                                </Button>
                            ) : (
                                <Group gap="xs">
                                    <Button size="md" variant="light" color="teal" leftSection={<IconFileInvoice size={20} />} onClick={guardarPresupuesto} loading={guardandoPresupuesto} disabled={carrito.length === 0} title="Guarda el carrito como presupuesto (con IVA, cliente opcional) sin registrar la venta">
                                        Presupuesto
                                    </Button>
                                    <Button size="md" color="blue.8" leftSection={<IconReceiptTax size={20} />} onClick={handleRevisarVenta} disabled={carrito.length === 0}>
                                        Revisar
                                    </Button>
                                </Group>
                            )}
                        </Group>
                    </Paper>
                </Grid.Col>
            </Grid>
        </>
    );

    // ---------------- Teléfono: pantalla completa en tres partes (productos, carrito, datos) y el total siempre abajo ----------------

    const contenidoTelefono = (
        <Box style={{ minHeight: 'var(--vv-height, 100dvh)', display: 'flex', flexDirection: 'column', background: '#f1f3f7' }}>
            <Box style={{
                position: 'sticky',
                top: 0,
                zIndex: 20,
                background: '#fff',
                borderBottom: '1px solid #e3e7ee',
                padding: esPresupuesto ? 'calc(4px + env(safe-area-inset-top, 0px)) 8px 5px' : 'calc(6px + env(safe-area-inset-top, 0px)) 8px 6px',
                boxShadow: '0 4px 12px -8px rgba(0,0,0,0.25)',
            }}>
                {esPresupuesto ? (
                    <Group justify="space-between" wrap="nowrap" gap={6} mb={5}>
                        <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
                            <Text fw={800} size="sm" c="blue.9" lh={1.1} truncate="end">
                                {editando ? `Modif. ${editando.numero}` : 'Nuevo presupuesto'}
                            </Text>
                            <Badge size="xs" color={sinTasaFecha ? 'red' : 'blue'} variant="light" style={{ flexShrink: 0 }}>
                                {cargandoTasaFecha ? '…' : (sinTasaFecha ? 'Sin BCV' : (tasaActiva ? `${tasaActiva} Bs` : 'BCV…'))}
                            </Badge>
                        </Group>
                        <Group gap={4} wrap="nowrap" style={{ flexShrink: 0 }}>
                            {botonCero}
                            <CloseButton size="md" onClick={onClose} aria-label="Cerrar" />
                        </Group>
                    </Group>
                ) : (
                    <Group justify="space-between" wrap="nowrap" gap="xs" mb={6}>
                        <Box style={{ minWidth: 0 }}>
                            <Text fw={800} size="md" c="blue.9" lh={1.15} truncate="end">Nueva venta</Text>
                            <Group gap={4} wrap="nowrap">
                                <IconExchange size={13} color={sinTasaFecha ? '#e03131' : (usaFechaAnterior ? '#7048e8' : '#1971C2')} />
                                <Text size="xs" c={sinTasaFecha ? 'red.8' : (usaFechaAnterior ? 'grape.8' : 'dimmed')} lh={1.15}>
                                    BCV{usaFechaAnterior ? ` (${fechaEmision})` : ''}: <b>{cargandoTasaFecha ? 'Cargando…' : (sinTasaFecha ? 'Sin tasa' : (tasaActiva ? `${tasaActiva} Bs/$` : '…'))}</b>
                                </Text>
                            </Group>
                        </Box>
                        <Group gap={4} wrap="nowrap">{botonCero}<CloseButton size="lg" onClick={onClose} aria-label="Cerrar" /></Group>
                    </Group>
                )}
                <SegmentedControl
                    fullWidth size="xs" value={vista} onChange={setVista} color="blue.8"
                    data={[
                        { value: 'productos', label: esPresupuesto ? 'Buscar' : 'Productos' },
                        { value: 'carrito', label: carrito.length ? `Carrito (${carrito.length})` : 'Carrito' },
                        { value: 'datos', label: esPresupuesto ? 'Datos' : 'Datos y pago' },
                    ]}
                />
            </Box>

            <Box p={6} style={{ flex: 1 }}>
                {vista === 'productos' && (
                    <Stack gap={esPresupuesto ? 6 : 4}>
                        {esPresupuesto ? (
                            <Paper withBorder p={6} radius="sm" bg="white">
                                <Group justify="space-between" wrap="nowrap" gap={6} mb={5}>
                                    <UnstyledButton onClick={() => setVista('datos')} style={{ minWidth: 0, flex: 1 }}>
                                        <Text fz={11} truncate="end" lh={1.2}>
                                            Cliente: <b>{clienteSeleccionado ? clienteSeleccionado.nombre : 'Sin cliente'}</b>{' '}
                                            <Text span c="blue.7" fw={700}>· Cambiar →</Text>
                                        </Text>
                                    </UnstyledButton>
                                    <Badge size="xs" color="teal" variant="light" style={{ flexShrink: 0 }}>
                                        {formVenta.values.validoDias || 15}d
                                    </Badge>
                                </Group>
                                {tarifaBloqueada ? (
                                    <Group justify="space-between" gap={6} wrap="nowrap">
                                        <Badge size="sm" color={esMonedaBs ? 'teal' : 'blue'} variant="light">{etiquetaTarifa}</Badge>
                                        <Text fz={10.5} c="dimmed" truncate="end">Vacía carrito para cambiar tarifa</Text>
                                    </Group>
                                ) : (
                                    <SegmentedControl
                                        fullWidth
                                        size="xs"
                                        color={esMonedaBs ? 'teal' : 'blue'}
                                        value={formVenta.values.tipoPrecio || ''}
                                        onChange={cambiarTarifa}
                                        style={faltaTarifa ? { outline: '2px solid #e03131', outlineOffset: 1, borderRadius: 4 } : undefined}
                                        data={opcionesTarifa.map((o) => ({
                                            value: o.value,
                                            label: { precio7: 'P7 $', precio6: 'P6 $', precio4: 'P4 Bs', precio5: 'P5 Bs', precio1: 'P1 Bs' }[o.value] || o.label,
                                        }))}
                                    />
                                )}
                            </Paper>
                        ) : (
                            /* Qué se va a emitir, método de entrega y cliente: se cambia en «Datos y pago» */
                            <UnstyledButton onClick={() => setVista('datos')} px={8} py={6} bg="white" style={{ borderRadius: 6, border: `1px solid ${(faltaDocumento || faltaEntrega || faltaTarifa || faltaCliente) ? 'var(--mantine-color-red-4)' : '#dee2e6'}` }}>
                                <Group justify="space-between" wrap="nowrap" gap="xs">
                                    <Box style={{ minWidth: 0 }}>
                                        <Text size="xs" fw={700} lh={1.25} truncate="end">
                                            {faltaDocumento ? 'Falta documento' : `${tipoDocumentoActual} ${formVenta.values.numeroDocumento}`} · {etiquetaTarifa || 'Falta tarifa'}
                                        </Text>
                                        <Text fz={11} lh={1.25} c={(faltaEntrega || faltaCliente) ? 'red.7' : 'dimmed'} fw={(faltaEntrega || faltaCliente) ? 700 : 400} truncate="end">
                                            {`${etiquetaEntregaCorta || 'Falta método de entrega'} · `}{clienteSeleccionado ? clienteSeleccionado.nombre : (faltaCliente ? 'Falta elegir el cliente' : 'Sin cliente')}
                                        </Text>
                                    </Box>
                                    <Group gap={2} wrap="nowrap" style={{ flexShrink: 0 }}>
                                        <Text size="xs" fw={700} c="blue.7">Cambiar</Text>
                                        <IconChevronRight size={15} color="var(--mantine-color-blue-7)" />
                                    </Group>
                                </Group>
                            </UnstyledButton>
                        )}
                        {buscador}
                        {!productos && <Text c="dimmed" ta="center" size="sm" py="lg">Cargando productos…</Text>}
                        {productosFiltrados.map(filaProducto)}
                        {sinResultados}
                    </Stack>
                )}

                {vista === 'carrito' && (
                    carrito.length === 0 ? (
                        <Stack align="center" gap="sm" py={32}>
                            <ThemeIcon size={46} radius="xl" variant="light" color="blue"><IconShoppingCart size={24} /></ThemeIcon>
                            <Text fw={700}>El carrito está vacío</Text>
                            <Group gap="xs" justify="center" wrap="wrap">
                                <Button size="sm" variant="light" onClick={() => setVista('productos')}>Agregar productos</Button>
                                {botonImportarIA}
                            </Group>
                        </Stack>
                    ) : (
                        <Stack gap={6}>
                            <Group justify="space-between" px={2}>
                                <Text size="xs" fw={700} c="blue.9">{carrito.length} {carrito.length === 1 ? 'producto' : 'productos'} · {unidadesCarrito} und</Text>
                                {botonImportarIA}
                            </Group>
                            {tarjetasCarrito}
                            <Button fullWidth size="sm" variant="light" color="blue" leftSection={<IconPlus size={16} />} onClick={() => setVista('productos')}>
                                Agregar otro renglón
                            </Button>
                        </Stack>
                    )
                )}

                {vista === 'datos' && (
                    <Stack gap={0}>
                        {bloqueDocumento}
                        <Paper withBorder radius="sm" p="xs" mb={6} bg="white">
                            <Stack gap="xs">
                                {campoEntrega}
                                {campoCliente}
                                {campoTarifa}
                            </Stack>
                        </Paper>
                        {!esPresupuesto && (
                            <Paper withBorder radius="sm" p="xs" mb={6} bg="white">
                                <Text size="xs" c="dimmed" fw={700} tt="uppercase" mb={4}>Cobro</Text>
                                {filaIvaCondicion}
                                {filaPago}
                                {filaCredito}
                                {formVenta.values.condicionPago === 'Credito' && <Text size="xs" c="dimmed">A crédito: el cliente queda debiendo y los abonos se registran después en Cuentas por cobrar.</Text>}
                            </Paper>
                        )}
                        {campoObservaciones}
                    </Stack>
                )}
            </Box>

            {/* Total y botones siempre a la vista */}
            <Box className="pie-fijo-movil" style={{
                position: 'sticky',
                bottom: 0,
                zIndex: 15,
                background: '#fff',
                padding: esPresupuesto ? '6px 8px calc(6px + env(safe-area-inset-bottom, 0px))' : '6px 8px calc(8px + env(safe-area-inset-bottom, 0px))',
                boxShadow: '0 -6px 16px rgba(0,0,0,0.12)',
                borderTop: '1px solid #e9ecef',
            }}>
                {esPresupuesto ? (
                    <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
                        <Box style={{ minWidth: 0 }}>
                            <Group gap={6} align="baseline" wrap="nowrap">
                                <Text fz={10} fw={800} c="blue.9" tt="uppercase">Total</Text>
                                <PrecioVisual valor={totalFinal} simbolo={simboloMoneda} size="md" fw={900} c="blue.9" />
                            </Group>
                            <Text fz={10} c="dimmed" lh={1.15} truncate="end">
                                Subt. {simboloMoneda}{formatoNumero(subtotal)} · IVA {simboloMoneda}{formatoNumero(montoIva)}{equivalenteTotal ? ` · ${equivalenteTotal}` : ''}
                            </Text>
                        </Box>
                        <Button
                            size="sm"
                            h={36}
                            color="teal"
                            leftSection={<IconFileInvoice size={16} />}
                            onClick={guardarPresupuesto}
                            loading={guardandoPresupuesto}
                            disabled={carrito.length === 0}
                            style={{ flexShrink: 0 }}
                        >
                            {editando ? 'Actualizar' : 'Guardar'}
                        </Button>
                    </Group>
                ) : (
                    <>
                        <Group justify="space-between" align="flex-end" wrap="nowrap" gap="xs" mb={6}>
                            <Box style={{ minWidth: 0 }}>
                                <Text fz={11} c="dimmed" lh={1.25}>Subt. <PrecioVisual valor={subtotal} simbolo={simboloMoneda} size="xs" c="dimmed" fw={600} /></Text>
                                <Text fz={11} c="dimmed" lh={1.25}>IVA <PrecioVisual valor={montoIva} simbolo={simboloMoneda} size="xs" c="dimmed" fw={600} />{costoFleteNum > 0 && <> · Flete <PrecioVisual valor={costoFleteNum} simbolo={simboloMoneda} size="xs" c="dimmed" fw={600} /></>}</Text>
                            </Box>
                            <Box ta="right" style={{ flexShrink: 0 }}>
                                <Text fz={10} fw={800} c="blue.9" tt="uppercase" lh={1}>Total</Text>
                                <PrecioVisual valor={totalFinal} simbolo={simboloMoneda} size="lg" fw={900} c="blue.9" />
                                {equivalenteTotal && <Text fz={11} c="dimmed" lh={1.1}>{equivalenteTotal}</Text>}
                            </Box>
                        </Group>
                        <Group gap={6} wrap="nowrap">
                            <Button size="sm" h={40} px="sm" variant="light" color="teal" onClick={guardarPresupuesto} loading={guardandoPresupuesto} disabled={carrito.length === 0}
                                title="Guarda el carrito como presupuesto (con IVA, cliente opcional) sin registrar la venta" style={{ flexShrink: 0 }}>
                                Presupuesto
                            </Button>
                            <Button size="sm" h={40} style={{ flex: 1 }} color="blue.8" leftSection={<IconReceiptTax size={17} />} onClick={handleRevisarVenta} disabled={carrito.length === 0}>
                                Revisar venta
                            </Button>
                        </Group>
                    </>
                )}
            </Box>
        </Box>
    );

    return (
        <>
            {isMobile ? (
                <Modal data-atras-gestionado="true" opened={opened} onClose={onClose} fullScreen withCloseButton={false} classNames={{ content: CONTENIDO_SIN_RELLENO }} transitionProps={{ transition: 'fade', duration: 120 }}
                    styles={{ body: { padding: 0 }, content: { background: '#f1f3f7' } }}>
                    {contenidoTelefono}
                </Modal>
            ) : (
                <Modal
                    data-atras-gestionado="true"
                    opened={opened} onClose={onClose} fullScreen
                    title={<Title order={4} c="blue.9" component="div">{esPresupuesto ? (editando ? `Modificar ${editando.numero}` : 'Nuevo presupuesto') : 'Terminal POS - Nueva Venta'}</Title>}
                    styles={{ content: { borderRadius: 0, overflow: 'hidden' }, body: { padding: '4px 12px 8px' }, header: { padding: '6px 12px', minHeight: 44 } }}
                >
                    {contenidoEscritorio}
                </Modal>
            )}

            {/* MODAL SECUNDARIO: CREAR CLIENTE EN CALIENTE */}
            <Modal opened={modalCrearCliente} onClose={() => setModalCrearCliente(false)} size="lg" fullScreen={isMobile} classNames={isMobile ? { content: CONTENIDO_SIN_RELLENO } : undefined} title={<Title order={4} c="grape" component="div">{(tipoVenta === 'MAYOR' || esFactura) ? 'Registrar Nuevo Cliente' : 'Cliente nuevo al detal'}</Title>} centered zIndex={2000}>
                <form onSubmit={formNuevoCliente.onSubmit(async (values) => {
                    try {
                        if (!String(values.identificacion || '').trim() || !String(values.nombre || '').trim()) throw new Error('La cédula y el nombre son obligatorios');
                        const res = await fetch('/api/clientes', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify((tipoVenta === 'MAYOR' || esFactura) ? { ...values } : { identificacion: values.identificacion.trim(), nombre: values.nombre.trim(), telefono: values.telefono?.trim() || null })
                        });
                        const data = await res.json();
                        if (!res.ok) throw new Error(data.error);

                        notifications.show({ title: 'Cliente Creado', message: 'El cliente ha sido guardado y seleccionado exitosamente.', color: 'green' });
                        await queryClient.invalidateQueries({ queryKey: ['clientes-pos'] });
                        formVenta.setFieldValue('clienteId', String(data.id));
                        setModalCrearCliente(false);
                        formNuevoCliente.reset();
                    } catch (err) {
                        notifications.show({ title: 'Error', message: err.message, color: 'red' });
                    }
                })}>
                    <Stack gap="sm">
                        <TextInput size="md" label={(tipoVenta === 'MAYOR' || esFactura) ? 'RIF / Cédula' : 'Cédula'} placeholder={(tipoVenta === 'MAYOR' || esFactura) ? 'Ej: J-12345678-9 o V-12345678' : 'Ej: V-12345678'} withAsterisk autoComplete="off" data-autofocus {...formNuevoCliente.getInputProps('identificacion')} />
                        <TextInput size="md" label={(tipoVenta === 'MAYOR' || esFactura) ? 'Razón Social / Nombre' : 'Nombre'} placeholder={(tipoVenta === 'MAYOR' || esFactura) ? 'Ej: Farmacia San Pedro' : 'Ej: María Pérez'} withAsterisk autoComplete="off" {...formNuevoCliente.getInputProps('nombre')} />
                        <TextInput size="md" type="tel" inputMode="tel" label="Teléfono" placeholder="Ej: 0414-1234567 (opcional)" {...formNuevoCliente.getInputProps('telefono')} />
                        {(tipoVenta === 'MAYOR' || esFactura) && (
                            <>
                                <TextInput size="md" type="email" inputMode="email" label="Correo Electrónico" placeholder="contacto@cliente.com" {...formNuevoCliente.getInputProps('email')} />
                                <TextInput size="md" label="Dirección Fiscal" placeholder="Ej: Av. Principal, Local 4..." {...formNuevoCliente.getInputProps('direccion')} />
                                <TextInput size="md" label="Notas Adicionales" placeholder="(Opcional)" {...formNuevoCliente.getInputProps('notas')} />
                            </>
                        )}
                        <Button size="md" type="submit" color="grape" mt="md" loading={formNuevoCliente.submitting}>Guardar y Seleccionar Cliente</Button>
                    </Stack>
                </form>
            </Modal>

            {/* PRODUCTO FICTICIO (1010): descripción y precio escritos a mano */}
            {preguntar && (
                <CantidadProductoModal opened onClose={() => setPreguntar(null)} zIndex={3000} nombre={preguntar.producto.nombre} presentaciones={presentacionesDe(preguntar.producto)}
                    claveInicial={preguntar.clave} precio={precioPregunta(preguntar.producto)} onConfirmar={(clave, n, precio) => agregarAlCarrito(preguntar.producto, clave, n, precio)} />
            )}

            <Modal opened={modalFicticio} onClose={() => setModalFicticio(false)} fullScreen={isMobile} classNames={isMobile ? { content: CONTENIDO_SIN_RELLENO } : undefined} title={<Title order={4} c="grape" component="div">Agregar Ítem Ficticio (1010)</Title>} centered zIndex={2000}>
                <form onSubmit={formFicticio.onSubmit(handleAgregarFicticio)}>
                    <Stack gap="md">
                        <TextInput size={tamCampo} label="Descripción del artículo" withAsterisk autoComplete="off" {...formFicticio.getInputProps('nombre')} />
                        <NumberInput
                            size={tamCampo}
                            label={`Precio Unitario (${esMonedaBs ? 'Bs' : 'USD'})`}
                            withAsterisk decimalScale={3} min={0} allowNegative={false} inputMode="decimal" hideControls={isMobile}
                            description="Ingresa el precio en la moneda seleccionada."
                            data-autofocus
                            {...formFicticio.getInputProps('precio')}
                        />
                        <NumberInput size={tamCampo} label="Cantidad" withAsterisk min={1} allowDecimal={false} allowNegative={false} inputMode="numeric" {...formFicticio.getInputProps('cantidad')} />
                        <Checkbox
                            size={isMobile ? 'md' : 'sm'}
                            label={<Text fw={600}>Lleva IVA (16%)</Text>}
                            description="Si desmarcas, será EXENTO."
                            color="grape"
                            {...formFicticio.getInputProps('aplicaIva', { type: 'checkbox' })}
                        />
                        <Button type="submit" fullWidth size={tamCampo} color="grape" mt="sm">Agregar al carrito</Button>
                    </Stack>
                </form>
            </Modal>

            {/* VISTA PREVIA: la hoja tal como saldrá, para confirmar antes de asentar */}
            <Modal opened={preguntarDias !== null} onClose={() => { setPreguntarDias(null); formVenta.setFieldValue('diasCredito', alcanceDias?.valor ?? diasDelCliente); }} centered zIndex={3000} title={<Text fw={800}>Días de crédito: {preguntarDias}</Text>}>
                <Stack gap="sm">
                    <Text size="sm">{clienteDelCredito?.nombre} tiene {diasDelCliente} días de crédito. ¿Los {preguntarDias} días son solo para esta factura o también para las futuras de este cliente?</Text>
                    <Button onClick={() => { setAlcanceDias({ valor: preguntarDias, alcance: 'factura' }); setPreguntarDias(null); }}>Solo esta factura</Button>
                    <Button variant="light" onClick={() => { setAlcanceDias({ valor: preguntarDias, alcance: 'cliente' }); setPreguntarDias(null); }}>Esta y las futuras del cliente</Button>
                    <Button variant="default" onClick={() => { setPreguntarDias(null); formVenta.setFieldValue('diasCredito', diasDelCliente); setAlcanceDias(null); }}>Cancelar</Button>
                </Stack>
            </Modal>
            <Modal
                opened={previewAbierto} onClose={() => setPreviewAbierto(false)} size="1000px" fullScreen={isMobile} classNames={isMobile ? { content: CONTENIDO_SIN_RELLENO } : undefined}
                title={<Title order={4} c="blue.9" component="div">Confirme el Documento</Title>}
                centered zIndex={2000}
                styles={{
                    inner: { padding: isMobile ? 0 : '16px' }, content: { borderRadius: isMobile ? 0 : '8px', margin: 0, ...(isMobile ? { display: 'flex', flexDirection: 'column', overflow: 'hidden' } : {}) },
                    body: { padding: 0, display: 'flex', flexDirection: 'column', ...(isMobile ? { flex: 1, minHeight: 0 } : {}) },
                    header: { padding: isMobile ? '10px 12px' : '20px', ...(isMobile ? { minHeight: 52, flexShrink: 0 } : {}) }
                }}
            >
                {isMobile && (
                    <Box p="sm" bg="#f1f3f5" style={{ borderBottom: '1px solid #ddd', flexShrink: 0 }}>
                        {/* La hoja es tamaño carta: en el teléfono se ve achicada, así que lo importante se repite arriba en grande */}
                        <Group justify="space-between" wrap="nowrap" gap="xs" mb={8}>
                            <Box style={{ minWidth: 0 }}>
                                <Text size="sm" fw={800} c={esFactura ? 'red.9' : 'blue.9'} lh={1.2}>{tituloDocumento} {formVenta.values.numeroDocumento}</Text>
                                <Text size="xs" lh={1.3} truncate="end">{clienteSeleccionado?.nombre || 'Sin cliente'}</Text>
                                <Text size="xs" c="dimmed" lh={1.3}>{formVenta.values.condicionPago === 'Contado' ? `Contado · ${formVenta.values.metodoPago}` : 'Crédito'}</Text>
                            </Box>
                            <Box ta="right" style={{ flexShrink: 0 }}>
                                <PrecioVisual valor={totalFinal} simbolo={simboloMoneda} size="lg" fw={900} c="blue.9" />
                                {equivalenteTotal && <Text size="xs" c="dimmed">{equivalenteTotal}</Text>}
                            </Box>
                        </Group>
                        <Button
                            variant="light" color={zoomPreview ? 'blue' : 'gray'} fullWidth size="sm"
                            leftSection={zoomPreview ? <IconZoomOut size={18} /> : <IconZoomIn size={18} />}
                            onClick={() => setZoomPreview(!zoomPreview)}
                        >
                            {zoomPreview ? 'Ver la hoja completa' : 'Acercar para leer'}
                        </Button>
                    </Box>
                )}

                <Box className="preview-scale-wrapper" bg={isMobile ? '#e9ecef' : '#525659'} style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: isMobile ? 8 : 20 }}>
                    {/* En el teléfono la hoja se encoge (zoom) al ancho de la pantalla o se ve a tamaño real para leerla de cerca */}
                    <div className="print-preview-container" style={isMobile ? { zoom: zoomPreview ? 1 : escalaHoja } : undefined}>

                        <img src={MEMBRETE_MEDIQUIR?.logoVector || "/tenants/mediquir/logo-claro.svg"} alt="Fondo Mediquir" className="watermark" />

                        <header className="header-grid">
                            <div className="logo-section"><img src={MEMBRETE_MEDIQUIR?.logoVector || "/tenants/mediquir/logo-claro.svg"} alt="Logo" className="logo" /></div>
                            <div className="membrete-section">
                                <h3>{MEMBRETE_MEDIQUIR?.nombre}</h3>
                                <p className="rif">RIF.: {MEMBRETE_MEDIQUIR?.rif}</p>
                                <p className="direccion">{MEMBRETE_MEDIQUIR?.direccion}</p>
                                <p className="telefonos">TELF.: {MEMBRETE_MEDIQUIR?.telefonos}, E-mail: {MEMBRETE_MEDIQUIR?.email}</p>
                            </div>
                        </header>

                        <section className="info-grid">
                            <div className="cliente-box">
                                <div className="line-item"><span className="label-red">CLIENTE:</span><span className="value-line">{clienteSeleccionado?.nombre || 'Cliente Genérico (Detal)'}</span></div>
                                <div className="line-item"><span className="label-red">RIF:</span><span className="value-line">{clienteSeleccionado?.identificacion || 'N/A'}</span></div>
                                <div className="line-item"><span className="label-red">DOMICILIO FISCAL:</span><span className="value-line">{clienteSeleccionado?.direccion || 'N/A'}</span></div>
                            </div>
                            <div className="doc-box">
                                <h2 className="doc-title">{tituloDocumento}</h2>
                                <h1 className="doc-number">{formVenta.values.numeroDocumento}</h1>
                                <table className="doc-meta">
                                    <tbody>
                                        <tr><td className="text-right fw-bold" style={{ width: '60%' }}>ORDEN DE COMPRA</td><td>Emisión: {fechaEmision}</td></tr>
                                        <tr><td className="text-right">Condiciones de la Transacción<br/><strong>{formVenta.values.condicionPago === 'Credito' ? 'Crédito' : formVenta.values.condicionPago}</strong></td><td className="valign-bottom">Vence: {esCredito ? formatearFecha(new Date(fechaEmisionDate.getTime() + (Number(formVenta.values.diasCredito) || 0) * 86400000)) : fechaEmision}</td></tr>
                                    </tbody>
                                </table>
                            </div>
                        </section>

                        <table className="items-table">
                            <thead>
                                <tr>
                                    <th style={{width: '10%'}}>CÓDIGO</th>
                                    <th style={{width: '50%', textAlign: 'left'}}>NOMBRE DEL ARTÍCULO</th>
                                    <th style={{width: '15%', textAlign: 'right'}}>PRECIO UNIT ({simboloMoneda})</th>
                                    <th style={{width: '10%', textAlign: 'center'}}>CANTIDAD</th>
                                    <th style={{width: '15%', textAlign: 'right'}}>TOTAL NETO ({simboloMoneda})</th>
                                </tr>
                            </thead>
                            <tbody>
                                {carrito.map((d, index) => (
                                    <tr key={d.clave}>
                                        <td>{d.codigo || 'S/C'}</td>
                                        <td style={{textAlign: 'left'}}>
                                            {d.isFicticio ? d.nombre : nombreConMarca(d.nombre, d.marcaNombre)}
                                            {esExento(d) && formVenta.values.conIva && (
                                                <span style={{fontSize: '8px', color: '#666', marginLeft: 4}}>(E)</span>
                                            )}
                                        </td>
                                        <td style={{textAlign: 'right'}}>{formatoNumero(d.precio)}</td>
                                        <td style={{textAlign: 'center'}}>{formatoNumero(d.cantidad)}</td>
                                        <td style={{textAlign: 'right'}}>{formatoNumero(montoRenglonDe(index))}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>

                        <footer className="footer-section">
                            <table className="totals-table">
                                <tbody>
                                    <tr>
                                        <td className="total-cell border-right text-center">
                                            {mostrarIvaPrev ? (
                                                <>
                                                    <span className="label-red">TOTAL IMPUESTO: 16%</span><br/>
                                                    <div className="monto-split">
                                                        <strong>{formatoNumero(prevIvaBs)} <span className="label-red">Bs.</span></strong>
                                                        <strong>{formatoNumero(prevIvaUsd)} <span className="label-red">USD</span></strong>
                                                    </div>
                                                </>
                                            ) : (
                                                <span className="label-red">OPERACIÓN NO GRAVADA (SIN IVA)</span>
                                            )}
                                        </td>
                                        <td className="total-cell border-right text-center">
                                            <span className="label-red">TOTAL EXENTO:</span><br/>
                                            <div className="monto-split">
                                                <strong>{formatoNumero(prevExentoBs)} <span className="label-red">Bs.</span></strong>
                                                <strong>{formatoNumero(prevExentoUsd)} <span className="label-red">USD</span></strong>
                                            </div>
                                        </td>
                                        <td className="total-cell text-center" style={{ backgroundColor: '#f9f9f9' }}>
                                            <span className="label-red">TOTAL GENERAL Bs.</span><br/>
                                            <strong style={{fontSize: '1.1rem'}}>{formatoNumero(prevTotalBs)}</strong>
                                        </td>
                                    </tr>
                                    <tr>
                                        <td className="total-cell border-right text-center">
                                            {mostrarIvaPrev ? (
                                                <>
                                                    <span className="label-red">BASE IMPONIBLE:</span><br/>
                                                    <div className="monto-split">
                                                        <strong>{formatoNumero(prevBaseBs)} <span className="label-red">Bs.</span></strong>
                                                        <strong>{formatoNumero(prevBaseUsd)} <span className="label-red">USD</span></strong>
                                                    </div>
                                                </>
                                            ) : (
                                                <span>-</span>
                                            )}
                                        </td>
                                        <td className="total-cell border-right text-center">
                                            <span className="text-black">Monto Operación segun Tasa BCV</span><br/>
                                            <strong>{formatoNumero(tasaActiva)} <span className="label-red">Bs.</span></strong>
                                        </td>
                                        <td className="total-cell text-center" style={{ backgroundColor: '#f9f9f9' }}>
                                            <span className="label-red">TOTAL GENERAL USD$</span><br/>
                                            <strong style={{fontSize: '1.1rem'}}>{formatoNumero(prevTotalUsd)}</strong>
                                        </td>
                                    </tr>
                                </tbody>
                            </table>

                            <div className="monto-letras"><span className="label-blue">Son: Bs. </span><span className="text-black">{numeroALetras(prevTotalBs)}</span></div>
                            {referencial && <div className="label-red text-center" style={{ fontWeight: 700, letterSpacing: 1 }}>{tipoDocumentoActual === 'NOTA DE ENTREGA' ? 'DOCUMENTO NO FISCAL' : 'COMPROBANTE NO FISCAL'}</div>}
                            <div className="original-label label-red text-center">VISTA PREVIA DE CONFIRMACIÓN</div>
                        </footer>
                    </div>
                </Box>

                {!esPresupuesto && (
                    <Alert color={esCredito ? 'orange' : 'green'} variant="filled" radius={0} py={8} style={{ flexShrink: 0 }}>
                        <Text fw={800} size={isMobile ? 'sm' : 'md'} c="white" ta="center">
                            {esCredito
                                ? `ESTA FACTURA SALDRÁ A CRÉDITO${formVenta.values.clienteId ? ` · ${Number(formVenta.values.diasCredito) || diasDelCliente} días · ${clienteSeleccionado?.nombre || ''}` : ''}: queda por cobrar, no se registra pago`
                                : `ESTA VENTA SALDRÁ DE CONTADO: se registra el pago ahora (${formVenta.values.metodoPago})`}
                        </Text>
                        <Text fw={600} size="xs" c="white" ta="center" mt={2} opacity={0.95}>
                            {carrito.length} {carrito.length === 1 ? 'producto' : 'productos'} ({unidadesCarrito} und.) · Entrega:{' '}
                            {entregaActual === 'sitio'
                                ? 'En el momento (en sitio)'
                                : entregaActual === 'pickup'
                                    ? 'Retira el cliente en tienda (empacar)'
                                    : `Por agencia / chofer${formVenta.values.quienRetira ? ` (${formVenta.values.quienRetira})` : ''} (empacar)`}
                        </Text>
                    </Alert>
                )}
                <Group justify="flex-end" gap="sm" wrap="nowrap" bg="gray.1"
                    style={{ borderTop: '1px solid #ddd', flexShrink: 0, padding: isMobile ? '10px 12px calc(10px + env(safe-area-inset-bottom, 0px))' : 'var(--mantine-spacing-md)' }}>
                    <Button variant="outline" color="gray" onClick={() => setPreviewAbierto(false)} size={isMobile ? 'sm' : 'md'} h={isMobile ? 46 : undefined} style={isMobile ? { flex: 1 } : undefined}>
                        {isMobile ? 'Editar' : 'Volver a Editar'}
                    </Button>
                    <Button color="green.8" leftSection={<IconCheck size={20} />} onClick={() => handleProcesarVenta(false)} loading={isSubmitting} size={isMobile ? 'sm' : 'md'} h={isMobile ? 46 : undefined} style={isMobile ? { flex: 2 } : undefined}>
                        {esPresupuesto ? 'Asentar venta' : (esCredito ? 'Asentar A CRÉDITO' : 'Asentar DE CONTADO')}
                    </Button>
                    {!esPresupuesto && (
                        <Button color="blue.8" variant="filled" leftSection={<IconPrinter size={20} />} onClick={() => handleProcesarVenta(true)} loading={isSubmitting} size={isMobile ? 'sm' : 'md'} h={isMobile ? 46 : undefined} style={isMobile ? { flex: 2 } : undefined}>
                            {isMobile ? 'Asentar e imprimir' : 'Asentar e imprimir'}
                        </Button>
                    )}
                </Group>

                <style dangerouslySetInnerHTML={{ __html: `
                    .preview-scale-wrapper { display: flex; justify-content: center; align-items: flex-start; width: 100%; }
                    .print-preview-container * { box-sizing: border-box; }
                    .print-preview-container { background: white; color: black; width: 8.5in; flex-shrink: 0; min-height: ${altoPapel}; height: max-content; padding: 0.2in 0.3in; position: relative; font-family: Arial, Helvetica, sans-serif; font-size: 11px; display: flex; flex-direction: column; box-shadow: 0 0 8px rgba(0,0,0,.25); }
                    @media (max-width: 61.99em) { .preview-scale-wrapper { justify-content: flex-start; } }
                    .label-red { color: #d32f2f !important; font-weight: bold; }
                    .label-blue { color: #1976d2 !important; font-weight: bold; }
                    .text-black { color: #000 !important; }
                    .text-right { text-align: right; }
                    .text-center { text-align: center; }
                    .fw-bold { font-weight: bold; }
                    .valign-bottom { vertical-align: bottom; }
                    .watermark { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); width: 50%; opacity: 0.08; z-index: 0; pointer-events: none; }
                    .header-grid, .info-grid, .items-table, .footer-section { position: relative; z-index: 1; }
                    .header-grid { display: grid; grid-template-columns: 25% 75%; align-items: center; border-bottom: 2px solid #ccc; padding-bottom: 2px; margin-bottom: 2px; }
                    .logo { padding: 0; margin-left: 15px; max-width: 100%; max-height: 100px; object-fit: contain; }
                    .membrete-section { text-align: left; padding-left: 0px; margin-left: 0px; }
                    .membrete-section h3 { color: #1976d2 !important; margin: 0 0 2px 0; font-size: 13px; }
                    .membrete-section p { margin: 0; font-size: 8.5px; font-weight: bold; }
                    .info-grid { display: grid; grid-template-columns: 60% 40%; margin-bottom: 5px; }
                    .cliente-box { padding-right: 15px; }
                    .line-item { margin-bottom: 2px; display: flex; align-items: flex-end; border-bottom: 1px solid #000; padding-bottom: 2px; }
                    .line-item .label-red { width: 120px; flex-shrink: 0; }
                    .value-line { flex-grow: 1; font-weight: bold; font-size: 11px; }
                    .doc-box { text-align: right; }
                    .doc-title { font-size: 16px; margin: 0; font-weight: 900; color: #222; text-transform: uppercase; }
                    .doc-number { color: #d32f2f !important; font-size: 14px; margin: 0 0 2px 0; letter-spacing: 1px; }
                    .doc-meta { width: 100%; font-size: 9.5px; }
                    .doc-meta td { padding: 1px 4px; }
                    .items-table { width: 100%; border-collapse: collapse; margin-bottom: 5px; }
                    .items-table th { border-top: 2px solid #000; border-bottom: 2px solid #000; padding: 3px 2px; font-size: 9.5px; }
                    .items-table td { padding: 3px 2px; font-size: 9.5px; vertical-align: top; border-bottom: 1px dashed #eee; }
                    .footer-section { margin-top: auto; position: relative; }
                    .totals-table { width: 100%; border-collapse: collapse; border: 1.5px solid #000; margin-bottom: 5px; }
                    .totals-table td { padding: 2px; border-bottom: 1px solid #000; font-size: 9.5px; }
                    .border-right { border-right: 1px solid #000; }
                    .monto-split { display: flex; justify-content: space-around; margin-top: 2px; font-size: 10px; }
                    .monto-letras { font-size: 9px; margin-bottom: 4px; padding-left: 5px; }
                    .original-label { font-size: 10px; margin-bottom: 2px; font-weight: bold;}
                `}} />
            </Modal>

            {esPresupuesto && modalImportarIA && (
                <ImportarPresupuestoIA
                    opened={modalImportarIA}
                    onClose={() => setModalImportarIA(false)}
                    productos={productos || []}
                    clientes={clientes || []}
                    tarifaActual={formVenta.values.tipoPrecio}
                    opcionesTarifa={opcionesTarifa}
                    tarifaBloqueada={tarifaBloqueada}
                    onCambiarTarifa={cambiarTarifa}
                    calcularPrecioInfo={calcularPrecioInfo}
                    esMonedaBs={esMonedaBs}
                    tasaActiva={tasaActiva}
                    isMobile={isMobile}
                    clienteActualId={formVenta.values.clienteId}
                    onSeleccionarCliente={(id) => formVenta.setFieldValue('clienteId', String(id))}
                    onAplicar={(renglones, meta) => {
                        aplicarImportacionIA(renglones);
                        if (!formVenta.values.notas && meta?.notasGenerales) {
                            formVenta.setFieldValue('notas', meta.notasGenerales);
                        }
                    }}
                />
            )}

            <ReportarFallaModal
                producto={fallaProd}
                onClose={() => setFallaProd(null)}
                onListo={() => {
                    queryClient.invalidateQueries({ queryKey: ['productos-pos'] });
                    queryClient.invalidateQueries({ queryKey: ['productos'] });
                }}
            />
        </>
    );
}
