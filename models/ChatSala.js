const { DataTypes } = require('sequelize');
const sequelize = require('../sequelize');

const ChatSala = sequelize.define('ChatSala', {
    tipo: {
        type: DataTypes.STRING(20),
        allowNull: false,
    },
    clave: {
        type: DataTypes.STRING(80),
        allowNull: false,
        unique: true,
    },
    nombre: {
        type: DataTypes.STRING(160),
        allowNull: false,
    },
    clienteId: {
        type: DataTypes.INTEGER,
        allowNull: true,
    },
    participantes: {
        type: DataTypes.JSONB,
        allowNull: false,
        defaultValue: [],
    },
    ultimoMensajeAt: {
        type: DataTypes.DATE,
        allowNull: true,
    },
    ultimoMensajeTexto: {
        type: DataTypes.STRING(240),
        allowNull: true,
    },
    ultimoMensajeAutor: {
        type: DataTypes.STRING(120),
        allowNull: true,
    },
}, {
    tableName: 'ChatSalas',
    timestamps: true,
});

ChatSala.associate = (models) => {
    ChatSala.belongsTo(models.Cliente, { foreignKey: 'clienteId', as: 'cliente' });
    ChatSala.hasMany(models.ChatMensaje, { foreignKey: 'salaId', as: 'mensajes', onDelete: 'CASCADE' });
    ChatSala.hasMany(models.ChatLectura, { foreignKey: 'salaId', as: 'lecturas', onDelete: 'CASCADE' });
};

module.exports = ChatSala;
