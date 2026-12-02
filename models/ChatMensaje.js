const { DataTypes } = require('sequelize');
const sequelize = require('../sequelize');

const ChatMensaje = sequelize.define('ChatMensaje', {
    salaId: {
        type: DataTypes.INTEGER,
        allowNull: false,
    },
    usuarioId: {
        type: DataTypes.INTEGER,
        allowNull: false,
    },
    texto: {
        type: DataTypes.TEXT,
        allowNull: false,
        defaultValue: '',
    },
    adjuntoUrl: {
        type: DataTypes.TEXT,
        allowNull: true,
    },
    adjuntoNombre: {
        type: DataTypes.STRING(255),
        allowNull: true,
    },
    adjuntoTipo: {
        type: DataTypes.STRING(120),
        allowNull: true,
    },
    adjuntoTamano: {
        type: DataTypes.INTEGER,
        allowNull: true,
    },
    respondeAId: {
        type: DataTypes.INTEGER,
        allowNull: true,
    },
    menciones: {
        type: DataTypes.JSONB,
        allowNull: false,
        defaultValue: [],
    },
    eliminado: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
    },
}, {
    tableName: 'ChatMensajes',
    timestamps: true,
});

ChatMensaje.associate = (models) => {
    ChatMensaje.belongsTo(models.ChatSala, { foreignKey: 'salaId', as: 'sala' });
    ChatMensaje.belongsTo(models.User, { foreignKey: 'usuarioId', as: 'autor' });
    ChatMensaje.belongsTo(models.ChatMensaje, { foreignKey: 'respondeAId', as: 'respondeA' });
};

module.exports = ChatMensaje;
