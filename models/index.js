// index.js
const sequelize = require('../sequelize');

const db = {
    IntentoPago: require('./IntentoPago'),
    PagoSms: require('./PagoSms'),
    CuentaPorPagar: require('./CuentaPorPagar'),
    CuentaPorCobrar: require('./CuentaPorCobrar'),
    VendedorComision: require('./VendedorComision'),
    ComisionVenta: require('./ComisionVenta'),
    Recibo: require('./Recibo'),
    PagoComision: require('./PagoComision'),
    MovimientoPrestamoVendedor: require('./MovimientoPrestamoVendedor'),
    FacturaCompra: require('./FacturaCompra'),
    Proveedor: require('./Proveedor'),
    Venta: require('./Venta'),
    Correlativo: require('./Correlativo'),
    VentaDetalle: require('./VentaDetalle'),
    VentaEmpaqueItem: require('./VentaEmpaqueItem'),
    EmpaqueError: require('./EmpaqueError'),
    CambioPrecio: require('./CambioPrecio'),
    Marca: require('./inventario/Marca'),
    GrupoEquivalencia: require('./inventario/GrupoEquivalencia'),
    CategoriaFinanciera: require('./finanzas/CategoriaFinanciera'),
    MovimientoFinanciero: require('./finanzas/MovimientoFinanciero'),
    Abono: require('./facturacion/Abono'),
    RetencionIva: require('./facturacion/RetencionIva'),
    NotaFiscal: require('./facturacion/NotaFiscal'),
    NotaFiscalDetalle: require('./facturacion/NotaFiscalDetalle'),
    FormaAnulada: require('./facturacion/FormaAnulada'),
    EmisionDigital: require('./facturacion/EmisionDigital'),
    Cliente: require('./Cliente'),
    Presupuesto: require('./Presupuesto'),
    Tag: require('./inventario/Tag'),
    Categoria: require('./inventario/Categoria'),
    MenuPermission: require('./MenuPermission'),
    ConfiguracionSistema: require('./ConfiguracionSistema'),
    Tarea: require('./recursosHumanos/Tarea'),
    PagoEmpleado: require('./recursosHumanos/PagoEmpleado'),
    TareaComentario: require('./recursosHumanos/TareaComentario'),
    BcvPrecioHistorico: require('./BcvPrecioHistorico'),
    
    // RECURSOS HUMANOS
    User: require('./user'),
    Empleado: require('./recursosHumanos/Empleado'),

    DocumentoEmpleado: require('./recursosHumanos/DocumentoEmpleado'),
    Puesto: require('./recursosHumanos/Puesto'),
    EmpleadoPuesto: require('./recursosHumanos/EmpleadoPuesto'),
    Departamento: require('./recursosHumanos/Departamento'),
    PushSubscription: require('./pushSubscription'),

    Producto: require('./inventario/Producto'),
    AuditoriaInventario: require('./inventario/AuditoriaInventario'),
    EntradaInventario: require('./inventario/EntradaInventario'),
    SalidaInventario: require('./inventario/SalidaInventario'),
    
    //Facturacion
    Cliente: require('./Cliente'),
    
    // NOTIFICACIONES
    Notificacion: require('./Notificacion'),
    NotificacionLeida: require('./NotificacionLeida'),

    // CHAT
    ChatSala: require('./ChatSala'),
    ChatMensaje: require('./ChatMensaje'),
    ChatLectura: require('./ChatLectura'),
    
};

// --- Llamar al método 'associate' de cada modelo ---
Object.values(db).forEach(model => {
    if (typeof model.associate === 'function') {
        model.associate(db);
    }
});

db.sequelize = sequelize;
db.Sequelize = require('sequelize');

module.exports = db;