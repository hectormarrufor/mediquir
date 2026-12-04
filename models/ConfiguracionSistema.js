const { DataTypes } = require('sequelize');
const sequelize = require('../sequelize');

const ConfiguracionSistema = sequelize.define('ConfiguracionSistema', {
    id: {
        type: DataTypes.INTEGER,
        primaryKey: true,
        autoIncrement: true,
    },
    clave: {
        type: DataTypes.STRING,
        allowNull: false,
        unique: true,
    },
    valor: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
}, {
    tableName: 'configuracion_sistema',
    timestamps: true,
});

module.exports = ConfiguracionSistema;
