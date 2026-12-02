import { MEMBRETE_MEDIQUIR } from '@/app/constants/empresa';

// Libros de compras y ventas con el formato que lleva el contador (libro de compras y libro de ventas de la quincena del 01 al 15/04/2026
// que mandó Hector): PDF, CSV para Excel y la vista en pantalla usan las MISMAS columnas, y al final el «Resumen del periodo imposición».

const nf = new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const dinero = (v) => (v === null || v === undefined || v === '' ? '' : nf.format(Number(v) || 0));
export const fmtFecha = (v) => (v ? `${String(v).slice(8, 10)}/${String(v).slice(5, 7)}/${String(v).slice(0, 4)}` : '');
const r2 = (v) => Math.round(((Number(v) || 0) + Number.EPSILON) * 100) / 100;

export const TIPOS = {
    compras: { titulo: 'Libro de Compras', mayus: 'LIBRO DE COMPRAS', totales: 'TOTALES' },
    ventas: { titulo: 'Libro de Ventas', mayus: 'LIBRO DE VENTAS', totales: 'TOTAL' },
};

const nombreArchivo = (tipo, datos) => `libro-de-${tipo}-${datos.desde}_${datos.hasta}`;

function descargar(blob, nombre) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = nombre;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// Tipo de documento como lo escribe el contador
const TIPO_DOC = { FAC: 'FACTURA', NC: 'N/CREDITO', ND: 'N/DEBITO', RET: 'COM.RET', ANULADA: 'ANULADA' };
// El comprobante de retención (AAAAMM + 8 dígitos) se escribe 2026-04-00006613
const documento = (f) => {
    const d = String(f.documento || '');
    return f.tipo === 'RET' && /^\d{14}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}` : d;
};
const esDoc = (f) => f.tipo !== 'RET';
const monto = (v) => (Number(v) ? dinero(v) : '');

// Columnas de cada libro. `v` da el valor de la celda; `sum` es lo que se suma en la fila de totales.
const COLS = {
    compras: [
        { k: 'fecha', t: 'Fecha', v: (f) => fmtFecha(f.fecha), w: 15 },
        { k: 'tipoDoc', t: 'Tipo Doc.', v: (f) => TIPO_DOC[f.tipo] || f.tipo, w: 16 },
        { k: 'documento', t: 'No. Documento', v: documento, w: 25 },
        { k: 'control', t: 'No Control', v: (f) => f.control || '', w: 20 },
        { k: 'facturaAfectada', t: 'No. Factura Afectada', v: (f) => f.facturaAfectada || '', w: 16 },
        { k: 'nombre', t: 'Nombre y Apellido / Razón Social', v: (f) => f.nombre || '', w: 49 },
        { k: 'rif', t: 'No. Rif', v: (f) => f.rif || '', w: 20 },
        { k: 'exento', t: 'Compras Sin Derecho a Crédito Fiscal', num: true, v: (f) => (esDoc(f) ? monto(f.exento) : ''), sum: (f) => (esDoc(f) ? f.exento : 0), w: 22 },
        { k: 'base', t: 'Compras Internas Gravadas', num: true, v: (f) => (esDoc(f) ? monto(f.base) : ''), sum: (f) => (esDoc(f) ? f.base : 0), w: 22 },
        { k: 'iva', t: 'Impuesto IVA 16%', num: true, v: (f) => (esDoc(f) ? (Number(f.iva) ? dinero(f.iva) : '-') : ''), sum: (f) => (esDoc(f) ? f.iva : 0), w: 19 },
        { k: 'total', t: 'Total Compras Incluye Iva', num: true, v: (f) => (esDoc(f) ? dinero(f.total) : ''), sum: (f) => (esDoc(f) ? f.total : 0), w: 22 },
        { k: 'ivaRetenido', t: 'RETENCIÓN IVA', num: true, v: (f) => (f.tipo === 'RET' ? dinero(f.ivaRetenido) : ''), sum: (f) => (f.tipo === 'RET' ? f.ivaRetenido : 0), w: 18 },
    ],
    ventas: [
        { k: 'fecha', t: 'Fecha', v: (f) => fmtFecha(f.fecha), w: 14 },
        { k: 'corteZ', t: 'No. Corte Z', v: () => '', w: 11 },
        { k: 'documento', t: 'No. Documento', v: documento, w: 21 },
        { k: 'control', t: 'No Control', v: (f) => f.control || '', w: 18 },
        { k: 'tipoDoc', t: 'Tipo de Documento', v: (f) => TIPO_DOC[f.tipo] || f.tipo, w: 15 },
        { k: 'facturaAfectada', t: 'Factura Afectada', v: (f) => f.facturaAfectada || '', w: 14 },
        { k: 'nombre', t: 'Nombre y Apellido / Razón Social', v: (f) => f.nombre || '', w: 35 },
        { k: 'rif', t: 'No. Rif - C.I', v: (f) => f.rif || '', w: 19 },
        { k: 'exento', t: 'Ventas Internas No Gravadas Base Imponible', num: true, v: (f) => (esDoc(f) ? monto(f.exento) : ''), sum: (f) => (esDoc(f) ? f.exento : 0), w: 19 },
        { k: 'base', t: 'Ventas Internas Gravadas Base Imponible', num: true, v: (f) => (esDoc(f) ? monto(f.base) : ''), sum: (f) => (esDoc(f) ? f.base : 0), w: 19 },
        { k: 'iva', t: 'Impuesto Iva 16%', num: true, v: (f) => (esDoc(f) ? (Number(f.iva) ? dinero(f.iva) : '-') : ''), sum: (f) => (esDoc(f) ? f.iva : 0), w: 16 },
        { k: 'baseIgtf', t: 'BASE IGTF', num: true, v: (f) => (esDoc(f) ? (Number(f.baseIgtf) ? dinero(f.baseIgtf) : '-') : ''), sum: (f) => (esDoc(f) ? f.baseIgtf || 0 : 0), w: 12 },
        { k: 'igtf', t: 'IGTF\nPERCIBIDO\n3%', num: true, v: (f) => (esDoc(f) ? (Number(f.igtf) ? dinero(f.igtf) : '-') : ''), sum: (f) => (esDoc(f) ? f.igtf || 0 : 0), w: 14 },
        { k: 'total', t: 'Total Ventas Incluye Iva', num: true, v: (f) => (esDoc(f) ? dinero(f.total) : ''), sum: (f) => (esDoc(f) ? f.total : 0), w: 19 },
        { k: 'ivaRetenido', t: 'IVA Retenido (por el Comprador)', num: true, v: (f) => (f.tipo === 'RET' ? dinero(f.ivaRetenido) : ''), sum: (f) => (f.tipo === 'RET' ? f.ivaRetenido : 0), w: 17 },
    ],
};

export const COLUMNAS = (tipo) => COLS[tipo];
export const celda = (c, f) => c.v(f);
// Celda de la fila de totales (el IGTF en cero va con guion, como en el libro del contador)
export const celdaTotal = (c, tot) => (!c.sum ? '' : ['baseIgtf', 'igtf'].includes(c.k) && !tot[c.k] ? '-' : dinero(tot[c.k]));

/** Filas en el orden del libro: por fecha (las retenciones y notas entre las facturas de su día) */
export const filasLibro = (libro) => [...libro.filas].sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)) || a.n - b.n);

/** Fila de totales: suma de cada columna numérica (las notas de crédito ya vienen en negativo) */
export function totalesLibro(tipo, filas) {
    return Object.fromEntries(COLS[tipo].filter((c) => c.sum).map((c) => [c.k, r2(filas.reduce((a, f) => a + (Number(c.sum(f)) || 0), 0))]));
}

/**
 * «Resumen del periodo imposición» (va al pie de los dos libros, igual que en el del contador).
 * Lo de este periodo sale de los libros; lo que viene de declaraciones anteriores lo escribe el contador (`ajustes`):
 *   excedenteAnterior (crédito fiscal del mes anterior), deducibles (créditos fiscales totalmente deducibles; vacío = el crédito del
 *   periodo) y retencionesAcumuladas (retenciones por descontar de periodos anteriores).
 */
export function resumenPeriodo(datos, ajustes = {}) {
    const v = datos.ventas.resumen;
    const c = datos.compras.resumen;
    const debito = r2(v.totalImpuesto);
    const credito = r2(c.totalImpuesto);
    const general = c.porAlicuota?.[16] || { base: 0, iva: 0 };
    const reducida = c.porAlicuota?.[8] || { base: 0, iva: 0 };
    const excedenteAnterior = r2(ajustes.excedenteAnterior);
    const deducibles = ajustes.deducibles === '' || ajustes.deducibles === null || ajustes.deducibles === undefined ? credito : r2(ajustes.deducibles);
    const retAcumuladas = r2(ajustes.retencionesAcumuladas);
    const retPeriodo = r2(v.ivaRetenido);
    const totalRet = r2(retAcumuladas + retPeriodo);
    const cuota = r2(debito - deducibles - excedenteAnterior);
    const descontadas = cuota > 0 ? Math.min(totalRet, cuota) : 0;
    return [
        ['Ventas No Gravadas', r2(v.exento), null, null],
        ['Ventas Gravadas', r2(v.totalImponible.monto), debito, null],
        ['Total Ventas', r2(v.exento + v.totalImponible.monto), debito, null],
        ['Compras No Gravadas', r2(c.exento), null, null],
        ['Compras Internas Gravadas con Alícuota General', r2(general.base), null, r2(general.iva)],
        ['Compras Internas Gravadas con Alícuota Reducida', reducida.base ? r2(reducida.base) : null, null, reducida.iva ? r2(reducida.iva) : null],
        ['Total Compras', r2(c.exento + c.totalImponible.monto), null, credito],
        ['Excedente de crédito fiscal del mes anterior', null, null, excedenteAnterior || null],
        ['Créditos Fiscales Totalmente Deducibles', null, null, deducibles],
        ['Retenciones acumuladas por descontar', null, null, retAcumuladas || null],
        ['Retenciones del periodo', null, null, retPeriodo],
        ['Total Retenciones', null, null, totalRet],
        ['Retenciones soportadas y descontadas en esta declaración', null, null, descontadas || null],
        ['Saldo de retenciones de iva no aplicado', null, null, r2(totalRet - descontadas)],
        ['Impuesto a Pagar', null, null, cuota > 0 ? r2(cuota - descontadas) : null],
        ['Excedente de crédito fiscal para el mes siguiente', null, null, cuota < 0 ? r2(-cuota) : null],
    ];
}

// ------------------------------------------------------------------ CSV
const esc = (t) => `"${String(t ?? '').replace(/"/g, '""')}"`;
const csv = (lineas) => new Blob(['﻿' + lineas.map((l) => l.map(esc).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
const periodoTexto = (datos) => `PERIODO ${fmtFecha(datos.desde)} - ${fmtFecha(datos.hasta)}`;

export function descargarCsvLibro(tipo, datos, ajustes) {
    const cols = COLS[tipo];
    const filas = filasLibro(datos[tipo]);
    const tot = totalesLibro(tipo, filas);
    const lineas = [
        [TIPOS[tipo].mayus], [`RIF ${datos.empresa.rif}`], [periodoTexto(datos)], [],
        cols.map((c) => c.t),
        ...filas.map((f) => cols.map((c) => c.v(f))),
        cols.map((c, i) => (i === 0 ? TIPOS[tipo].totales : celdaTotal(c, tot))),
        [], ['Resumen del periodo imposición'], ['Concepto', 'Base Imponible', 'Debito fiscal', 'Credito Fiscal'],
        ...resumenPeriodo(datos, ajustes).map(([concepto, ...m]) => [concepto, ...m.map((x) => (x === null ? '' : dinero(x)))]),
    ];
    descargar(csv(lineas), `${nombreArchivo(tipo, datos)}.csv`);
}

export function descargarCsvRetenciones(tipo, datos) {
    const filas = datos[tipo].retencionesDetalle;
    const lineas = [
        [`${datos.empresa.nombre} - RIF ${datos.empresa.rif}`], [`Dirección: ${datos.empresa.direccion || ''}`], [`Relación de IVA retenido (${tipo === 'ventas' ? 'retenciones que te hicieron tus clientes' : 'retenciones que practicaste a tus proveedores'}) - desde ${fmtFecha(datos.desde)} hasta ${fmtFecha(datos.hasta)}`], [],
        ['Nº', 'FECHA', 'RIF', 'NOMBRE O RAZÓN SOCIAL', 'TIPO DOC', 'DOCUMENTO (COMPROBANTE)', 'Nº CONTROL', 'TOTAL', 'BASE IMPONIBLE', 'TOTAL EXENTO', 'TOTAL IVA', 'DOCUMENTO AFECTADO', 'IVA RETENIDO'],
        ...filas.map((f) => [f.n, fmtFecha(f.fecha), f.rif, f.nombre, f.tipoDoc, f.comprobante, f.control, dinero(f.totalVentas), dinero(f.base), dinero(f.exento), dinero(f.iva), f.facturaAfectada, dinero(f.ivaRetenido)]),
        [], ['', '', '', 'TOTAL', '', '', '', '', '', '', '', '', dinero(filas.reduce((a, f) => a + f.ivaRetenido, 0))],
    ];
    descargar(csv(lineas), `iva-retenido-${tipo}-${datos.desde}_${datos.hasta}.csv`);
}

// ------------------------------------------------------------------ PDF (formato del contador)
async function cargarLogoPng() {
    const rutas = ['/tenants/mediquir/logo-header@2x.png', MEMBRETE_MEDIQUIR.logo || '/tenants/mediquir/logo.png'];
    for (const ruta of rutas) {
        try {
            const res = await fetch(ruta);
            if (!res.ok) continue;
            const bmp = await createImageBitmap(await res.blob());
            const canvas = document.createElement('canvas');
            canvas.width = bmp.width;
            canvas.height = bmp.height;
            canvas.getContext('2d').drawImage(bmp, 0, 0);
            return { data: canvas.toDataURL('image/png'), w: bmp.width, h: bmp.height };
        } catch {
            // Intentar con la siguiente ruta de logo
        }
    }
    return null;
}

function dibujarMembretePagina({ doc, logo, titulo, periodo, datos, M, ANCHO, ALTO, pagina, totalPaginas }) {
    const AZUL_OSCURO = [11, 27, 61];
    const AZUL = [0, 90, 170];
    const TEXTO_MEMBRETE = [55, 65, 81];
    const GRIS_SUAVE = [120, 130, 145];

    const nombreEmpresa = datos?.empresa?.nombre || MEMBRETE_MEDIQUIR.nombre;
    const rifEmpresa = datos?.empresa?.rif || MEMBRETE_MEDIQUIR.rif;
    const dirEmpresa = datos?.empresa?.direccion || MEMBRETE_MEDIQUIR.direccion;

    let xInfo = M;
    if (logo?.data && logo.w && logo.h) {
        let altoLogo = 14;
        let anchoLogo = altoLogo * (logo.w / logo.h);
        if (anchoLogo > 44) {
            anchoLogo = 44;
            altoLogo = anchoLogo * (logo.h / logo.w);
        }
        const yLogo = 5 + (17 - altoLogo) / 2;
        doc.addImage(logo.data, 'PNG', M, yLogo, anchoLogo, altoLogo, undefined, 'FAST');
        xInfo = M + anchoLogo + 4;
    }

    doc.setTextColor(...AZUL_OSCURO);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.text(nombreEmpresa, xInfo, 8);

    doc.setTextColor(40, 55, 80);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.text(`RIF: ${rifEmpresa}`, xInfo, 12.2);

    doc.setTextColor(...TEXTO_MEMBRETE);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.7);
    const lineasDir = doc.splitTextToSize(dirEmpresa, 122);
    doc.text(lineasDir, xInfo, 15.8);
    const yTel = 15.8 + lineasDir.length * 2.9 + 0.5;
    doc.text(`Tel.: ${MEMBRETE_MEDIQUIR.telefonos} · ${MEMBRETE_MEDIQUIR.email}`, xInfo, yTel);

    doc.setTextColor(...AZUL_OSCURO);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.8);
    const lineasTitulo = doc.splitTextToSize(titulo, 88);
    doc.text(lineasTitulo, ANCHO - M, 8.8, { align: 'right' });

    doc.setTextColor(...AZUL);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.text(periodo, ANCHO - M, 8.8 + lineasTitulo.length * 4.1 + 0.6, { align: 'right' });

    doc.setDrawColor(...AZUL);
    doc.setLineWidth(0.5);
    doc.line(M, 26.5, ANCHO - M, 26.5);

    // Pie de página con paginación
    doc.setDrawColor(215, 222, 232);
    doc.setLineWidth(0.2);
    doc.line(M, ALTO - 9.5, ANCHO - M, ALTO - 9.5);
    doc.setTextColor(...GRIS_SUAVE);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.text(`${nombreEmpresa} · ${titulo}`, M, ALTO - 5.5);
    doc.text(`Página ${pagina} de ${totalPaginas}`, ANCHO - M, ALTO - 5.5, { align: 'right' });
}

// PDF de la relación de IVA retenido (retenciones a proveedores o de clientes): hoja carta horizontal con membrete completo y total al final
export async function descargarPdfRetenciones(tipo, datos) {
    const [{ jsPDF }, { default: autoTable }, logo] = await Promise.all([
        import('jspdf'),
        import('jspdf-autotable'),
        cargarLogoPng(),
    ]);
    const filas = datos[tipo].retencionesDetalle;
    const doc = new jsPDF({ unit: 'mm', format: 'letter', orientation: 'landscape', compress: true });
    const ANCHO = doc.internal.pageSize.getWidth();
    const ALTO = doc.internal.pageSize.getHeight();
    const M = 8;
    const NEGRO = [0, 0, 0];
    const titulo = `RELACIÓN DE IVA RETENIDO (${tipo === 'ventas' ? 'RETENCIONES QUE TE HICIERON TUS CLIENTES' : 'RETENCIONES PRACTICADAS A TUS PROVEEDORES'})`;
    const lineas = { lineWidth: 0.15, lineColor: NEGRO };
    const total = filas.reduce((a, f) => a + f.ivaRetenido, 0);
    const cols = [['Nº', 8, false], ['FECHA', 17, false], ['RIF', 24, false], ['NOMBRE O RAZÓN SOCIAL', 62, false], ['COMPROBANTE', 31, false], ['Nº CONTROL', 20, false], ['TOTAL', 22, true], ['BASE IMPONIBLE', 22, true], ['EXENTO', 20, true], ['IVA', 18, true], ['DOC. AFECTADO', 22, false], ['IVA RETENIDO', 22, true]];
    const escala = (ANCHO - 2 * M) / cols.reduce((a, c) => a + c[1], 0);
    autoTable(doc, {
        startY: 30, margin: { top: 30, left: M, right: M, bottom: 11 }, theme: 'grid',
        head: [cols.map((c) => c[0])],
        body: filas.map((f) => [f.n, fmtFecha(f.fecha), f.rif, f.nombre, f.comprobante, f.control, dinero(f.totalVentas), dinero(f.base), dinero(f.exento), dinero(f.iva), f.facturaAfectada, dinero(f.ivaRetenido)]),
        foot: [cols.map((c, i) => (i === 0 ? 'TOTAL IVA RETENIDO' : i === cols.length - 1 ? dinero(total) : ''))],
        showFoot: 'lastPage',
        styles: { font: 'helvetica', fontSize: 6.4, cellPadding: 0.8, textColor: NEGRO, overflow: 'linebreak', valign: 'middle', ...lineas },
        headStyles: { fontStyle: 'bold', fontSize: 6, halign: 'center', fillColor: false, ...lineas },
        footStyles: { fontStyle: 'bold', fontSize: 7, fillColor: false, textColor: NEGRO, ...lineas },
        columnStyles: Object.fromEntries(cols.map((c, i) => [i, { cellWidth: c[1] * escala, halign: c[2] ? 'right' : 'left' }])),
        didParseCell: (d) => { if (d.section === 'foot') { d.cell.styles.halign = d.column.index === cols.length - 1 ? 'right' : 'left'; if (d.column.index === 0) d.cell.colSpan = cols.length - 1; } },
    });

    const totalPaginas = doc.getNumberOfPages();
    const periodo = periodoTexto(datos);
    for (let p = 1; p <= totalPaginas; p += 1) {
        doc.setPage(p);
        dibujarMembretePagina({ doc, logo, titulo, periodo, datos, M, ANCHO, ALTO, pagina: p, totalPaginas });
    }

    descargar(doc.output('blob'), `iva-retenido-${tipo}-${datos.desde}_${datos.hasta}.pdf`);
}

export async function descargarPdfLibro(tipo, datos, ajustes) {
    const [{ jsPDF }, { default: autoTable }, logo] = await Promise.all([
        import('jspdf'),
        import('jspdf-autotable'),
        cargarLogoPng(),
    ]);
    const cols = COLS[tipo];
    const filas = filasLibro(datos[tipo]);
    const tot = totalesLibro(tipo, filas);
    const doc = new jsPDF({ unit: 'mm', format: 'letter', orientation: 'landscape', compress: true });
    const ANCHO = doc.internal.pageSize.getWidth();
    const ALTO = doc.internal.pageSize.getHeight();
    const M = 8;
    const NEGRO = [0, 0, 0];

    // El ancho de las columnas se escala para llenar la hoja
    const anchoTotal = cols.reduce((a, c) => a + c.w, 0);
    const escala = (ANCHO - 2 * M) / anchoTotal;
    const lineas = { lineWidth: 0.15, lineColor: NEGRO };
    autoTable(doc, {
        startY: 30, margin: { top: 30, left: M, right: M, bottom: 11 }, theme: 'grid',
        head: [cols.map((c) => c.t)],
        body: filas.map((f) => cols.map((c) => c.v(f))),
        foot: [cols.map((c, i) => (i === 0 ? TIPOS[tipo].totales : celdaTotal(c, tot)))],
        showFoot: 'lastPage',
        styles: { font: 'helvetica', fontSize: 6.2, cellPadding: 0.7, textColor: NEGRO, overflow: 'linebreak', valign: 'middle', ...lineas },
        headStyles: { fontStyle: 'bold', fontSize: 6, halign: 'center', fillColor: false, ...lineas },
        footStyles: { fontStyle: 'bold', fontSize: 6.6, fillColor: false, textColor: NEGRO, ...lineas },
        columnStyles: Object.fromEntries(cols.map((c, i) => [i, { cellWidth: c.w * escala, halign: c.num ? 'right' : 'left' }])),
        didParseCell: (d) => { if (d.section === 'foot' && cols[d.column.index].num) d.cell.styles.halign = 'right'; },
    });

    // Resumen del periodo imposición, debajo de los totales
    const filasResumen = resumenPeriodo(datos, ajustes);
    let y = doc.lastAutoTable.finalY + 6;
    if (y > ALTO - 92) { doc.addPage(); y = 30; }
    const x = M + (ANCHO - 2 * M) * 0.36;
    const w = 150;
    autoTable(doc, {
        startY: y, margin: { left: x, right: ANCHO - x - w, top: 30, bottom: 11 }, tableWidth: w, theme: 'grid',
        head: [[{ content: 'Resumen del periodo imposición', colSpan: 4, styles: { halign: 'left' } }], ['Concepto', 'Base Imponible', 'Debito fiscal', 'Credito Fiscal']],
        body: filasResumen.map(([concepto, ...m]) => [concepto, ...m.map((v) => (v === null ? '' : dinero(v)))]),
        styles: { font: 'helvetica', fontSize: 6.6, cellPadding: 0.8, textColor: NEGRO, ...lineas },
        headStyles: { fontStyle: 'normal', fillColor: false, textColor: NEGRO, ...lineas },
        columnStyles: { 0: { cellWidth: 66 }, 1: { cellWidth: 28, halign: 'right', fontStyle: 'bold' }, 2: { cellWidth: 28, halign: 'right', fontStyle: 'bold' }, 3: { cellWidth: 28, halign: 'right', fontStyle: 'bold' } },
    });

    const totalPaginas = doc.getNumberOfPages();
    const titulo = TIPOS[tipo].mayus;
    const periodo = periodoTexto(datos);
    for (let p = 1; p <= totalPaginas; p += 1) {
        doc.setPage(p);
        dibujarMembretePagina({ doc, logo, titulo, periodo, datos, M, ANCHO, ALTO, pagina: p, totalPaginas });
    }

    descargar(doc.output('blob'), `${nombreArchivo(tipo, datos)}.pdf`);
}
