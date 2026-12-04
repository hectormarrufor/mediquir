// app/constants/empresa.js
export const MEMBRETE_MEDIQUIR = {
    nombre: "Materiales y Equipos Quirurgicos, C.A.",
    rif: "J-30487649-1",
    direccion: "CALLE VENEZUELA ENTRE AV. BOLIVAR Y AV. ALONSO, NRO. S/N SECTOR CASCO CENTRAL, CIUDAD OJEDA - ESTADO ZULIA.",
    telefonos: "0414-970.1172 / 0414-1680773",
    email: "mediquirca@gmail.com",
    logo: "/tenants/mediquir/logo.png", // PNG: para los PDF (jsPDF no acepta SVG)
    logoVector: "/tenants/mediquir/logo-claro.svg" // SVG para pantalla (fondo claro: papel, membrete, marca de agua del POS)
};

// Datos del AGENTE DE RETENCIÓN tal como salen en el comprobante de retención de IVA que se entrega a los proveedores.
export const AGENTE_RETENCION = {
    nombre: "MATERIALES Y EQUIPOS QUIRURGICOS MEDIQUIR, C.A.",
    rif: "J-30487649-1",
    direccion: "CALLE VENEZUELA, ENTRE AV. BOLIVAR Y ALONSO DE OJEDA, CIUDAD OJEDA. ESTADO ZULIA",
    zonaPostal: "4019",
    telefonos: "0265-8086095",
    sello: "/tenants/mediquir/sello-firma.png", // sello y firma autorizada (imagen con fondo transparente)
};

// Datos fiscales de la empresa para los libros de compras y ventas.
// SUPUESTO (confírmalo con tu contador): la empresa es AGENTE DE RETENCIÓN de IVA y retiene el 75 % del IVA de toda factura de compra
// con IVA, como se ve en el libro de compras de ejemplo. Si dejara de serlo, pon agenteRetencionIva en false.
export const CONFIG_FISCAL = {
    agenteRetencionIva: false, // ya NO somos agentes de retención: las facturas de compra no retienen IVA
    porcentajeRetencionCompras: 75,
    alicuotaGeneral: 16,
    agencia: 'Oficina Principal',
    // Mientras el sistema anterior siga emitiendo facturas, este NO le inventa números de factura: los pedidos B2B que piden factura entran como recibo (V-)
    // con el IVA incluido, y la factura se emite en el sistema anterior y se copia aquí con su número (botón «Convertir en factura»).
    convivenciaSistemaAnterior: true,
    maxRenglonesFactura: 15, // LÍNEAS que caben entre la cabecera y los totales de la forma libre (una descripción larga ocupa 2 líneas). 15 = (4,209 - 1,799 - 0,16) / 0,15 pulgadas: ver ZONAS en FacturaFormaLibre
    estacion: '001',
};

// Datos para que los clientes paguen por Pago Móvil (checkout de la tienda y pagos de facturas a crédito en el portal B2B)
export const DATOS_PAGO_MOVIL = {
    banco: 'Venezuela (0102)',
    telefono: '0414-1680773',
    cedula: '19749601',
};
