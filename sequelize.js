const { Sequelize } = require('sequelize');
require('dotenv').config();

const globalForDb = globalThis;

if (!globalForDb.sequelize) {
  let pgModule;
  try {
    pgModule = require('pg');
  } catch (e) {
    console.error('No se pudo encontrar el módulo pg.');
    throw e;
  }

  globalForDb.sequelize = new Sequelize(process.env.DB_URI, {
    dialect: 'postgres',
    dialectModule: pgModule,
    logging: false,
    timezone: '-04:00',
    pool: {
      max: 2,           // 1 para una transacción + 1 de holgura; techo = instancias × 2
      min: 0,
      // Una conexión ociosa vive como máximo idle + evict (~2 s), siempre por debajo del
      // idle_session_timeout del servidor (5 s) para evitar reutilizar sockets cerrados por Aiven.
      idle: 1000,
      evict: 400,
      acquire: 15000,   // falla antes del maxDuration en vez de colgarse
    },
    retry: {
      max: 5,
      backoffBase: 350,
      backoffExponent: 1.55,
      match: [
        /Connection terminated unexpectedly/i,
        /Connection terminated due to connection timeout/i,
        /ECONNRESET/i,
        /ETIMEDOUT/i,
        /EPIPE/i,
        /too many clients/i,
        /remaining connection slots/i,
        /SequelizeConnectionError/i,
        /SequelizeConnectionAcquireTimeoutError/i,
      ],
    },
    dialectOptions: {
      useUTC: false,
      timezone: 'America/Caracas',
      connectionTimeoutMillis: 10000,
      ssl: {
        require: true,
        rejectUnauthorized: false
      },
      // 🔥 EL FRANCOTIRADOR DEL LADO DEL SERVIDOR (AIVEN) 🔥
      // Le inyectamos comandos nativos a Postgres al momento de conectarnos.
      // -c idle_session_timeout=5000: Si el contenedor de Vercel se congela y deja la conexión Idle, Aiven la destruye a los 5 segundos.
      // -c statement_timeout=20000: Cancela queries que tarden más de 20s.
      options: "-c idle_session_timeout=5000 -c statement_timeout=20000 -c idle_in_transaction_session_timeout=10000"
    },
    define: {
      // 2. Opcional pero recomendado: evita que cambie los nombres de tablas a plurales automáticos si ya los tienes definidos
      freezeTableName: true 
    }
  });
}

module.exports = globalForDb.sequelize;