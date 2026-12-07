'use client';

import { bolivares } from './utilidades';

const fmtFecha = (f) => {
    if (!f) return '—';
    const d = new Date(f);
    if (Number.isNaN(d.getTime())) return String(f);
    return d.toLocaleDateString('es-VE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Caracas' });
};

async function cargarLogo() {
    try {
        const res = await fetch('/tenants/mediquir/logo-header@2x.png');
        if (!res.ok) return null;
        const blob = await res.blob();
        return await new Promise((resolve) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(reader.result);
            reader.onerror = () => resolve(null);
            reader.readAsDataURL(blob);
        });
    } catch {
        return null;
    }
}

/**
 * Genera un PDF con las retenciones de IVA pendientes de comprobante.
 * Funciona tanto para un cliente individual como para un grupo (ej. "Sin vendedor a comisión" o un vendedor).
 */
export async function generarPdfRetencionesPendientes({ titulo, subtitulo, items = [] }) {
    const [{ jsPDF }, { default: autoTable }, logo] = await Promise.all([
        import('jspdf'),
        import('jspdf-autotable'),
        cargarLogo(),
    ]);

    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'letter' });
    const ancho = doc.internal.pageSize.getWidth();
    let y = 14;

    if (logo) {
        doc.addImage(logo, 'PNG', 14, y - 2, 34, 12);
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(11, 27, 61);
    doc.text('RETENCIONES DE IVA PENDIENTES', ancho - 14, y + 3, { align: 'right' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(90, 100, 115);
    doc.text(`Emitido: ${fmtFecha(new Date())}`, ancho - 14, y + 8, { align: 'right' });

    y += 16;
    doc.setDrawColor(210, 218, 230);
    doc.line(14, y, ancho - 14, y);
    y += 7;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(11, 27, 61);
    doc.text(titulo || 'Retenciones pendientes', 14, y);

    if (subtitulo) {
        y += 5;
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9.5);
        doc.setTextColor(80, 90, 105);
        doc.text(subtitulo, 14, y);
    }

    y += 6;

    const totalBs = items.reduce((acc, r) => acc + (Number(r.ivaRetenidoBs) || 0), 0);
    const body = items.map((r) => [
        r.documento || '—',
        r.cliente || '—',
        r.rif || '—',
        fmtFecha(r.fecha),
        r.dias != null ? `${r.dias} d` : '—',
        `${r.pct ?? 75}%`,
        bolivares(r.ivaRetenidoBs),
    ]);

    autoTable(doc, {
        startY: y,
        head: [['Documento', 'Cliente', 'RIF', 'Decl.', 'Días', '% IVA', 'Monto Retenido']],
        body,
        styles: { fontSize: 8.5, cellPadding: 2.5, textColor: [20, 30, 45] },
        headStyles: { fillColor: [11, 27, 61], textColor: 255, fontStyle: 'bold' },
        columnStyles: {
            3: { halign: 'center' },
            4: { halign: 'center' },
            5: { halign: 'center' },
            6: { halign: 'right', fontStyle: 'bold' },
        },
        margin: { left: 14, right: 14 },
    });

    const finalY = (doc.lastAutoTable?.finalY || y) + 8;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(11, 27, 61);
    doc.text(`Total (${items.length} comprobantes): ${bolivares(totalBs)}`, ancho - 14, finalY, { align: 'right' });

    const nombreArchivo = `retenciones-pendientes-${(titulo || 'lista').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.pdf`;
    doc.save(nombreArchivo);
}
