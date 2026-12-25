// models/inventario/AuditoriaInventario.js
// Historial inmutable de fallas, conteos de auditoría, reactivaciones por compra y reversiones.
const { DataTypes } = require('sequelize');
const sequelize = require('../../sequelize');

const AuditoriaInventario = sequelize.define('AuditoriaInventario', {
    id: {
        type: DataTypes.INTEGER,
        primaryKey: true,
        autoIncrement: true,
    },
    productoId: {
        type: DataTypes.INTEGER,
        allowNull: false,
    },
    grupoEquivalenciaId: {
        type: DataTypes.INTEGER,
        allowNull: true,
    },
    // FALLA | AUDITORIA | COMPRA_REACTIVACION | REVERTIR | AGOTADO_VENTA | EDICION_HOJA
    accion: {
        type: DataTypes.STRING(32),
        allowNull: false,
    },
    stockAnterior: {
        type: DataTypes.DECIMAL(20, 3),
        allowNull: false,
        defaultValue: 0,
    },
    stockNuevo: {
        type: DataTypes.DECIMAL(20, 3),
        allowNull: false,
        defaultValue: 0,
    },
    auditadoAnterior: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
    },
    auditadoNuevo: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
    },
    enFallaAnterior: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
    },
    enFallaNuevo: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
    },
    usuarioId: {
        type: DataTypes.INTEGER,
        allowNull: true,
    },
    nota: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
}, {
    tableName: 'AuditoriasInventario',
    timestamps: true,
    updatedAt: false,
});

AuditoriaInventario.associate = (models) => {
    AuditoriaInventario.belongsTo(models.Producto, { foreignKey: 'productoId', as: 'producto' });
    AuditoriaInventario.belongsTo(models.GrupoEquivalencia, { foreignKey: 'grupoEquivalenciaId', as: 'grupoEquivalencia' });
    AuditoriaInventario.belongsTo(models.User, { foreignKey: 'usuarioId', as: 'usuario' });
};

module.exports = AuditoriaInventario;
