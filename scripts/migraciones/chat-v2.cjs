// Migración aditiva e idempotente: sistema de chat interno y B2B en tiempo real (v2).
// Tablas:
//   "ChatSalas"    -> salas GENERAL, DIRECTO y CLIENTE_B2B
//   "ChatMensajes" -> mensajes con adjuntos, citas (respondeAId), menciones y soft-delete
//   "ChatLecturas" -> último mensaje leído por usuario, silencio y cooldown de Web Push
// Ejecutar: node scripts/migraciones/chat-v2.cjs
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env.local') });
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const { Client } = require('pg');

(async () => {
    const db = new Client({ connectionString: process.env.DB_URI, ssl: { rejectUnauthorized: false } });
    await db.connect();
    try {
        await db.query('BEGIN');

        await db.query(`CREATE TABLE IF NOT EXISTS "ChatSalas" (
            "id" serial PRIMARY KEY,
            "tipo" varchar(20) NOT NULL,
            "clave" varchar(80) NOT NULL UNIQUE,
            "nombre" varchar(160) NOT NULL,
            "clienteId" integer NULL REFERENCES "Clientes"("id") ON DELETE CASCADE,
            "participantes" jsonb NOT NULL DEFAULT '[]'::jsonb,
            "ultimoMensajeAt" timestamptz NULL,
            "ultimoMensajeTexto" varchar(240) NULL,
            "ultimoMensajeAutor" varchar(120) NULL,
            "createdAt" timestamptz NOT NULL DEFAULT now(),
            "updatedAt" timestamptz NOT NULL DEFAULT now()
        )`);
        await db.query(`CREATE INDEX IF NOT EXISTS "ChatSalas_tipo_ultimo" ON "ChatSalas" ("tipo", "ultimoMensajeAt" DESC)`);
        await db.query(`CREATE INDEX IF NOT EXISTS "ChatSalas_cliente" ON "ChatSalas" ("clienteId")`);

        await db.query(`CREATE TABLE IF NOT EXISTS "ChatMensajes" (
            "id" serial PRIMARY KEY,
            "salaId" integer NOT NULL REFERENCES "ChatSalas"("id") ON DELETE CASCADE,
            "usuarioId" integer NOT NULL REFERENCES "Usuarios"("id") ON DELETE CASCADE,
            "texto" text NOT NULL DEFAULT '',
            "adjuntoUrl" text NULL,
            "adjuntoNombre" varchar(255) NULL,
            "adjuntoTipo" varchar(120) NULL,
            "adjuntoTamano" integer NULL,
            "respondeAId" integer NULL REFERENCES "ChatMensajes"("id") ON DELETE SET NULL,
            "menciones" jsonb NOT NULL DEFAULT '[]'::jsonb,
            "eliminado" boolean NOT NULL DEFAULT false,
            "createdAt" timestamptz NOT NULL DEFAULT now(),
            "updatedAt" timestamptz NOT NULL DEFAULT now()
        )`);
        await db.query(`CREATE INDEX IF NOT EXISTS "ChatMensajes_sala_id" ON "ChatMensajes" ("salaId", "id" DESC)`);

        await db.query(`CREATE TABLE IF NOT EXISTS "ChatLecturas" (
            "id" serial PRIMARY KEY,
            "salaId" integer NOT NULL REFERENCES "ChatSalas"("id") ON DELETE CASCADE,
            "usuarioId" integer NOT NULL REFERENCES "Usuarios"("id") ON DELETE CASCADE,
            "ultimoMensajeLeidoId" integer NOT NULL DEFAULT 0,
            "silenciado" boolean NOT NULL DEFAULT false,
            "ultimoPushAt" timestamptz NULL,
            "createdAt" timestamptz NOT NULL DEFAULT now(),
            "updatedAt" timestamptz NOT NULL DEFAULT now()
        )`);
        await db.query(`CREATE UNIQUE INDEX IF NOT EXISTS "ChatLecturas_sala_usuario" ON "ChatLecturas" ("salaId", "usuarioId")`);

        await db.query('COMMIT');
        console.log('Migración lista: ChatSalas, ChatMensajes y ChatLecturas');
    } catch (e) {
        await db.query('ROLLBACK');
        console.error('Falló la migración chat-v2, se revirtió todo:', e.message);
        process.exitCode = 1;
    } finally {
        await db.end();
    }
})();
