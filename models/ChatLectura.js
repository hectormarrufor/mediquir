const { DataTypes } = require('sequelize');
const sequelize = require('../sequelize');

const ChatLectura = sequelize.define('ChatLectura', {
    salaId: {
        type: DataTypes.INTEGER,
        allowNull: false,
    },
    usuarioId: {
        type: DataTypes.INTEGER,
        allowNull: false,
    },
    ultimoMensajeLeidoId: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0,
    },
    silenciado: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
    },
    ultimoPushAt: {
        type: DataTypes.DATE,
        allowNull: true,
    },
}, {
    tableName: 'ChatLecturas',
    timestamps: true,
});

ChatLectura.associate = (models) => {
    ChatLectura.belongsTo(models.ChatSala, { foreignKey: 'salaId', as: 'sala' });
    ChatLectura.belongsTo(models.User, { foreignKey: 'usuarioId', as: 'usuario' });
};

module.exports = ChatLectura;
