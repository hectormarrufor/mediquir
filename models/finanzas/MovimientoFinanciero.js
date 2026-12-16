// models/finanzas/MovimientoFinanciero.js
const { DataTypes } = require('sequelize');
const sequelize = require('../../sequelize');

const MovimientoFinanciero = sequelize.define('MovimientoFinanciero', {
    tipo: {
        type: DataTypes.ENUM('INGRESO', 'GASTO'),
        allowNull: false
    },
    fecha: {
        type: DataTypes.DATEONLY,
        allowNull: false
    },
    metodoPago: {
        type: DataTypes.STRING, // Efectivo, Transferencia, Pago Móvil, etc.
        allowNull: false
    },
    referencia: {
        type: DataTypes.STRING,
        allowNull: true
    },
    montoUsd: {
        type: DataTypes.DECIMAL(20, 6),
        allowNull: false
    },
    tasaBcvAplicada: {
        type: DataTypes.DECIMAL(20, 8),
        allowNull: false
    },
    montoVes: {
        type: DataTypes.DECIMAL(20, 6),
        allowNull: false
    },
    descripcion: {
        type: DataTypes.TEXT,
        allowNull: true
    },
    cuentaDestinoId: {
        type: DataTypes.INTEGER,
        allowNull: true
    },
    cuentaDestinoNombre: {
        type: DataTypes.STRING(120),
        allowNull: true
    }
}, { tableName: 'MovimientosFinancieros', timestamps: true });

MovimientoFinanciero.associate = (models) => {
    MovimientoFinanciero.belongsTo(models.CategoriaFinanciera, { foreignKey: 'categoriaId', as: 'categoria' });
    
    // Enlaces opcionales (Permiten saber de dónde vino el dinero exactamente)
    // Un ingreso puede venir de un pedido específico o de un abono específico
    MovimientoFinanciero.belongsTo(models.Venta, { foreignKey: 'ventaId', as: 'venta', allowNull: true });
    MovimientoFinanciero.belongsTo(models.Abono, { foreignKey: 'abonoId', as: 'abono', allowNull: true });
    MovimientoFinanciero.belongsTo(models.FacturaCompra, { foreignKey: 'facturaCompraId', as: 'facturaCompra', allowNull: true });
    MovimientoFinanciero.belongsTo(models.PagoSms, { foreignKey: 'pagoSmsId', as: 'pagoSms', allowNull: true });
};

module.exports = MovimientoFinanciero;