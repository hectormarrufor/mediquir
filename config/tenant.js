const CLIENT_ID = process.env.NEXT_PUBLIC_CLIENT_ID || 'mediquir';

const config = {
  mediquir: {
    name: 'Mediquir',
    brandColor: 'blue',
    assets: {
      // Logotipo VECTORIAL (SVG): usar según el fondo donde se coloque.
      logoClaro: '/tenants/mediquir/logo-claro.svg',   // fondos claros / blancos (papel, tarjetas)
      logoOscuro: '/tenants/mediquir/logo-oscuro.svg', // fondos oscuros (header oscuro, pie de página)
      logoMono: '/tenants/mediquir/logo-mono.svg',     // un solo color (sellos, impresión a un tinte)
      // PNG: sólo donde no se puede usar SVG (PDF con jsPDF, og:image, datos estructurados de Google).
      logo: '/tenants/mediquir/logo.png',
      logoHeader: '/tenants/mediquir/logo-header.png',
      logoHeader2x: '/tenants/mediquir/logo-header@2x.png',
      favicon: '/tenants/mediquir/favicon.png',
      fondoGlobal: '/tenants/mediquir/fondo.jpg',
      fondoClaro: '/tenants/mediquir/fondoclaro.jpg',
      heroImages: {
        flota: '/tenants/mediquir/flota.jpg',
        personal: '/tenants/mediquir/personal mediquir.jpg',
        lowboy: '/tenants/mediquir/lowboy.jpg',
        plataforma: '/tenants/mediquir/plataforma.jpg',
        retro: '/tenants/mediquir/retro.jpg',
        vaccum: '/tenants/mediquir/vaccum.jpg',
      },
    
    },
    allowedAssetTypes: ['Vehiculo', 'Maquina', 'Remolque']
  }
};

export const tenant = config[CLIENT_ID];