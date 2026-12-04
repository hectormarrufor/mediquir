'use client';

// Solicitud de comprobantes de retención de IVA, en PDF (A4 vertical) con el membrete de Mediquir.
//   construirPdf(...)      -> parte pura: dibuja el documento
//   crearSolicitudPdf(...) -> baja el logo y arma el PDF con jsPDF + autotable
//   compartirSolicitud(...)-> comparte el PDF por WhatsApp (Web Share) o lo descarga y abre WhatsApp con el mensaje
// Uso: cuentas por cobrar › Retenciones y seguimiento › (por cliente) «Pedir comprobantes».
import { MEMBRETE_MEDIQUIR } from '@/app/constants/empresa';

const AZUL_OSCURO = [11, 27, 61];
const AZUL = [0, 90, 170];
const AZUL_CLARO = [230, 241, 252];
const FONDO_MEMBRETE = [236, 244, 252];
const TEXTO_MEMBRETE = [40, 55, 80];
const GRIS = [110, 120, 135];
const GRIS_LINEA = [222, 228, 236];
const MORADO = [112, 36, 143]; // el mismo morado con el que la pantalla marca las retenciones

const nf = (v) => new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v) || 0);
const fechaCorta = (f) => (f ? `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}` : '');
const iso = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Caracas' }).format(d || new Date());

// Teléfono venezolano listo para wa.me: 0414-1680773 -> 584141680773
export function telefonoWhatsApp(tel) {
    const d = String(tel || '').replace(/\D/g, '');
    if (!d) return '';
    if (d.startsWith('58')) return d;
    if (d.startsWith('0')) return `58${d.slice(1)}`;
    if (d.length === 10) return `58${d}`;
    return d;
}

export function nombreArchivo(cliente, hoy) {
    const limpio = String(cliente || 'cliente').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 40);
    return `solicitud-retenciones-${limpio || 'cliente'}-${hoy}.pdf`;
}

// Mensaje que viaja con el PDF (el cliente lo lee en WhatsApp). Acepta el nombre o el objeto del cliente.
export function mensajeSugerido({ cliente, items, hoy }) {
    const nombre = typeof cliente === 'string' ? cliente : (cliente?.nombre || 'cliente');
    const facturas = items.map((i) => i.documento).filter(Boolean);
    const lista = facturas.length <= 6
        ? facturas.join(', ')
        : `${facturas.slice(0, 6).join(', ')} y ${facturas.length - 6} más`;
    const total = items.reduce((a, i) => a + (Number(i.ivaRetenidoBs) || 0), 0);
    return `Hola ${nombre}. Le escribimos de ${MEMBRETE_MEDIQUIR.nombre} (RIF ${MEMBRETE_MEDIQUIR.rif}). `
        + `Le adjuntamos la solicitud de los comprobantes de retención de IVA de ${items.length === 1 ? 'la factura' : `${items.length} facturas`} ${lista}, `
        + `por Bs ${nf(total)} de IVA retenido. `
        + `Nos hace falta registrar el número y la fecha de cada comprobante en el libro de ventas. `
        + `Puede enviarlos por este chat o a ${MEMBRETE_MEDIQUIR.email}. ¡Gracias!`;
}

// ------------------------------------------------------------------ dibujo
export function construirPdf({ jsPDF, autoTable, datos, logo, generado }) {
    const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
    const ANCHO = doc.internal.pageSize.getWidth();
    const ALTO = doc.internal.pageSize.getHeight();
    const M = 14;
    const CAB = 30;
    const { cliente, items, hoy } = datos;

    const totalBase = items.reduce((a, i) => a + (Number(i.baseImponible) || 0), 0);
    const totalIva = items.reduce((a, i) => a + (Number(i.montoIva) || 0), 0);
    const totalRet = items.reduce((a, i) => a + (Number(i.ivaRetenidoBs) || 0), 0);

    // ---- Encabezado del documento
    let y = CAB + 8;
    doc.setTextColor(...AZUL_OSCURO); doc.setFont('helvetica', 'bold'); doc.setFontSize(14);
    doc.text('Solicitud de comprobantes de retención de IVA', M, y);
    y += 5;
    doc.setTextColor(...GRIS); doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5);
    doc.text(`Ciudad Ojeda, ${fechaCorta(hoy)}`, M, y);

    // ---- Bloque del cliente
    y += 7;
    const altoCliente = 17;
    doc.setDrawColor(...GRIS_LINEA); doc.setFillColor(248, 250, 253); doc.setLineWidth(0.2);
    doc.roundedRect(M, y, ANCHO - 2 * M, altoCliente, 1.5, 1.5, 'FD');
    doc.setTextColor(...GRIS); doc.setFont('helvetica', 'bold'); doc.setFontSize(6.8);
    doc.text('SEÑOR(ES)', M + 3, y + 5);
    doc.text('RIF', M + 3, y + 12.5);
    doc.setTextColor(...AZUL_OSCURO); doc.setFontSize(10);
    doc.text(String(cliente.nombre || ''), M + 24, y + 5);
    doc.setFontSize(9.5);
    doc.text(String(cliente.rif || '—'), M + 24, y + 12.5);
    if (cliente.telefono) {
        doc.setTextColor(...GRIS); doc.setFont('helvetica', 'bold'); doc.setFontSize(6.8);
        doc.text('TELÉFONO', ANCHO - M - 48, y + 5);
        doc.setTextColor(...AZUL_OSCURO); doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
        doc.text(String(cliente.telefono), ANCHO - M - 48, y + 12.5);
    }
    y += altoCliente + 8;

    // ---- Texto de la solicitud
    doc.setTextColor(...TEXTO_MEMBRETE); doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
    const parrafo = `Por medio de la presente solicitamos los comprobantes de retención de IVA de ${items.length === 1 ? 'la siguiente factura' : `las siguientes ${items.length} facturas`}, `
        + 'emitidas por nosotros y pagadas por ustedes con retención del IVA, de las cuales no hemos recibido el comprobante. '
        + 'Al recibirlo se registra en nuestro libro de ventas y queda completa la retención de esas facturas.';
    const lineas = doc.splitTextToSize(parrafo, ANCHO - 2 * M);
    doc.text(lineas, M, y);
    y += lineas.length * 4.2 + 5;

    // ---- Tabla de facturas
    autoTable(doc, {
        startY: y,
        theme: 'plain',
        margin: { top: CAB + 6, right: M, bottom: 20, left: M },
        styles: {
            font: 'helvetica', fontSize: 8, cellPadding: { top: 1.8, bottom: 1.8, left: 2, right: 2 },
            textColor: [35, 45, 60], valign: 'middle', lineColor: GRIS_LINEA, lineWidth: { bottom: 0.15 },
        },
        headStyles: { fillColor: AZUL_OSCURO, textColor: 255, fontStyle: 'bold', fontSize: 7.2, lineWidth: 0 },
        head: [['Factura', 'N° control', 'Fecha', 'Base imponible (Bs)', 'IVA causado (Bs)', '% ret.', 'IVA retenido (Bs)']],
        body: [
            ...items.map((i) => [
                String(i.documento || ''),
                String(i.numeroControl || i.numeroControlFactura || '—'),
                fechaCorta(i.fecha),
                nf(i.baseImponible),
                nf(i.montoIva),
                `${Number(i.pct) === 100 ? 100 : 75} %`,
                nf(i.ivaRetenidoBs),
            ]),
            [
                { content: 'TOTAL', colSpan: 3, styles: { fontStyle: 'bold', fillColor: AZUL_CLARO } },
                { content: nf(totalBase), styles: { fontStyle: 'bold', fillColor: AZUL_CLARO, halign: 'right' } },
                { content: nf(totalIva), styles: { fontStyle: 'bold', fillColor: AZUL_CLARO, halign: 'right' } },
                { content: '', styles: { fillColor: AZUL_CLARO } },
                { content: nf(totalRet), styles: { fontStyle: 'bold', fillColor: AZUL_CLARO, halign: 'right', textColor: MORADO } },
            ],
        ],
        // Los anchos los calcula autotable con el contenido (si se fijan a mano, los títulos no caben y corta columnas)
        columnStyles: {
            3: { halign: 'right' },
            4: { halign: 'right' },
            5: { halign: 'center' },
            6: { halign: 'right' },
        },
        didParseCell: (d) => { if (d.section === 'head' && [3, 4, 6].includes(d.column.index)) d.cell.styles.halign = 'right'; },
    });
    y = doc.lastAutoTable.finalY + 9;

    if (y > ALTO - 62) { doc.addPage(); y = CAB + 10; }

    // ---- Cierre
    doc.setTextColor(...AZUL_OSCURO); doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5);
    doc.text(`Total de IVA retenido pendiente de comprobante: Bs ${nf(totalRet)}`, M, y);
    y += 6;
    doc.setTextColor(...TEXTO_MEMBRETE); doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5);
    const cierre = 'Agradecemos nos hagan llegar los comprobantes por la vía que prefieran (este mismo chat o el correo indicado). '
        + 'Cualquier diferencia de monto o de porcentaje la revisamos con gusto antes de registrarla.';
    doc.text(doc.splitTextToSize(cierre, ANCHO - 2 * M), M, y);
    y += 12;

    doc.setDrawColor(...GRIS); doc.setLineWidth(0.3);
    doc.line(M + 10, y, M + 80, y);
    doc.setTextColor(...GRIS); doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5);
    doc.text('Departamento de administración', M + 45, y + 4, { align: 'center' });
    doc.text(MEMBRETE_MEDIQUIR.nombre, M + 45, y + 8, { align: 'center' });

    // ---- Membrete y pie en todas las páginas
    const paginas = doc.getNumberOfPages();
    for (let i = 1; i <= paginas; i += 1) {
        doc.setPage(i);
        doc.setFillColor(...FONDO_MEMBRETE); doc.rect(0, 0, ANCHO, CAB, 'F');
        doc.setFillColor(...AZUL); doc.rect(0, CAB, ANCHO, 0.9, 'F');
        if (logo) {
            const alto = 16;
            doc.addImage(logo.data, 'PNG', M, (CAB - alto) / 2, alto * (logo.w / logo.h), alto, undefined, 'FAST');
        } else {
            doc.setTextColor(...AZUL_OSCURO); doc.setFont('helvetica', 'bolditalic'); doc.setFontSize(18); doc.text('MEDIQUIR', M, 17);
        }
        doc.setTextColor(...AZUL_OSCURO); doc.setFont('helvetica', 'bold'); doc.setFontSize(11.5);
        doc.text(MEMBRETE_MEDIQUIR.nombre, ANCHO - M, 9, { align: 'right' });
        doc.setFont('helvetica', 'normal'); doc.setFontSize(7.8); doc.setTextColor(...TEXTO_MEMBRETE);
        doc.text(`RIF: ${MEMBRETE_MEDIQUIR.rif}`, ANCHO - M, 14, { align: 'right' });
        doc.text(doc.splitTextToSize(MEMBRETE_MEDIQUIR.direccion, 105), ANCHO - M, 18, { align: 'right' });
        doc.text(`${MEMBRETE_MEDIQUIR.telefonos} · ${MEMBRETE_MEDIQUIR.email}`, ANCHO - M, 26, { align: 'right' });

        doc.setDrawColor(...GRIS_LINEA); doc.setLineWidth(0.2); doc.line(M, ALTO - 12, ANCHO - M, ALTO - 12);
        doc.setTextColor(...GRIS); doc.setFont('helvetica', 'normal'); doc.setFontSize(7.2);
        doc.text(`Solicitud de comprobantes de retención · ${cliente.nombre || ''} · generado ${generado}`, M, ALTO - 7.5);
        doc.text(`Página ${i} de ${paginas}`, ANCHO - M, ALTO - 7.5, { align: 'right' });
    }
    return doc;
}

// ------------------------------------------------------------------ navegador
// Logo vectorial al natural: se dibuja en un canvas (más nítido que el PNG y sin depender de él)
async function logoImagen() {
    const dibujar = async (url) => {
        const res = await fetch(url);
        if (!res.ok) throw new Error('sin logo');
        const blob = await res.blob();
        const objectUrl = URL.createObjectURL(blob);
        try {
            const img = await new Promise((ok, ko) => {
                const i = new Image();
                i.onload = () => ok(i);
                i.onerror = ko;
                i.src = objectUrl;
            });
            const ancho = 1000;
            const alto = Math.round((img.height / img.width) * ancho) || 516;
            const canvas = document.createElement('canvas');
            canvas.width = ancho; canvas.height = alto;
            canvas.getContext('2d').drawImage(img, 0, 0, ancho, alto);
            return { data: canvas.toDataURL('image/png'), w: ancho, h: alto };
        } finally {
            URL.revokeObjectURL(objectUrl);
        }
    };
    try {
        return await dibujar('/tenants/mediquir/logo-claro.svg');
    } catch {
        try { return await dibujar('/tenants/mediquir/logo.png'); } catch { return null; }
    }
}

/** Arma la solicitud y devuelve el documento jsPDF. */
export async function crearSolicitudPdf(datos) {
    const [{ jsPDF }, { default: autoTable }, logo] = await Promise.all([
        import('jspdf'), import('jspdf-autotable'), logoImagen(),
    ]);
    const generado = new Date().toLocaleString('es-VE', { timeZone: 'America/Caracas', dateStyle: 'short', timeStyle: 'short' });
    const doc = construirPdf({ jsPDF, autoTable, datos, logo, generado });
    doc.setProperties({ title: `Solicitud de comprobantes de retención · ${datos.cliente?.nombre || ''}` });
    return doc;
}

/**
 * Comparte la solicitud por WhatsApp.
 *  · En el teléfono (Web Share con archivos) se comparte el PDF y el mensaje de una vez.
 *  · Donde no existe esa API (computadora) se descarga el PDF y se devuelve el enlace de WhatsApp con el mensaje escrito
 *    para adjuntar el archivo (el navegador puede bloquear la pestaña: el que llama decide si la abre o muestra el enlace).
 * Devuelve { modo: 'compartido'|'descargado'|'cancelado', url, archivo }.
 */
export async function compartirSolicitud({ datos, mensaje, telefono }) {
    const doc = await crearSolicitudPdf(datos);
    const archivo = nombreArchivo(datos.cliente?.nombre, datos.hoy || iso());
    const texto = String(mensaje || '').trim();
    const destino = telefonoWhatsApp(telefono);
    const url = `https://wa.me/${destino}?text=${encodeURIComponent(texto)}`;

    try {
        const blob = doc.output('blob');
        const file = new File([blob], archivo, { type: 'application/pdf' });
        if (typeof navigator !== 'undefined' && navigator.canShare?.({ files: [file] })) {
            await navigator.share({ files: [file], title: 'Solicitud de comprobantes de retención', text: texto });
            return { modo: 'compartido', url, archivo };
        }
    } catch (error) {
        if (error?.name === 'AbortError') return { modo: 'cancelado', url, archivo };
        // Sin Web Share (o si falla): se sigue por el camino de descarga + WhatsApp
    }

    doc.save(archivo);
    window.open(url, '_blank', 'noopener,noreferrer');
    return { modo: 'descargado', url, archivo };
}

/** Solo el PDF (sin WhatsApp). */
export async function descargarSolicitud(datos) {
    const doc = await crearSolicitudPdf(datos);
    const archivo = nombreArchivo(datos.cliente?.nombre, datos.hoy || iso());
    doc.save(archivo);
    return archivo;
}
