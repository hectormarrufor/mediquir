// Lógica centralizada de transiciones de estado de inventario (Rojo / Naranja / Verde) e historial.
// Imports relativos con extensión para permitir pruebas directas con Node sin resolver alias "@/" en carga estática.
import db from '../../../models/index.js';
import { estaEnFalla } from '../../constants/estadoInventario.js';

const { sequelize, Producto, AuditoriaInventario, Op } = db;
const SequelizeOp = Op || db.Sequelize.Op;

let initPromise = null;
const MAX_MINUTOS_REVERTIR_VENDEDOR = 30;

/**
 * Garantiza en caliente (idempotente, fuera de transacción) que existan las columnas nuevas y la tabla
 * AuditoriasInventario. Evita bloqueos si la migración ya se corrió.
 */
export async function asegurarColumnasInventarioFallas() {
    if (!initPromise) {
        initPromise = (async () => {
            try {
                const cols = await sequelize.query(
                    `SELECT table_name, column_name
                     FROM information_schema.columns
                     WHERE table_schema = current_schema()
                       AND (
                         (table_name = 'Productos' AND column_name IN ('enFalla', 'fallaReportadaAt', 'fallaReportadaPorId'))
                         OR (table_name = 'VentaDetalles' AND column_name IN ('grupoEquivalenciaId', 'cualquierMarca'))
                         OR (table_name = 'VentaEmpaqueItems' AND column_name IN ('repartoMarcas'))
                       )`,
                    { type: sequelize.QueryTypes.SELECT },
                );
                const tiene = (t, c) => cols.some((r) => r.table_name === t && r.column_name === c);
                if (!tiene('Productos', 'enFalla')) await sequelize.query(`ALTER TABLE "Productos" ADD COLUMN IF NOT EXISTS "enFalla" boolean NOT NULL DEFAULT false`);
                if (!tiene('Productos', 'fallaReportadaAt')) await sequelize.query(`ALTER TABLE "Productos" ADD COLUMN IF NOT EXISTS "fallaReportadaAt" timestamptz NULL`);
                if (!tiene('Productos', 'fallaReportadaPorId')) await sequelize.query(`ALTER TABLE "Productos" ADD COLUMN IF NOT EXISTS "fallaReportadaPorId" integer NULL`);
                if (!tiene('VentaDetalles', 'grupoEquivalenciaId')) await sequelize.query(`ALTER TABLE "VentaDetalles" ADD COLUMN IF NOT EXISTS "grupoEquivalenciaId" integer NULL`);
                if (!tiene('VentaDetalles', 'cualquierMarca')) await sequelize.query(`ALTER TABLE "VentaDetalles" ADD COLUMN IF NOT EXISTS "cualquierMarca" boolean NOT NULL DEFAULT false`);
                if (!tiene('VentaEmpaqueItems', 'repartoMarcas')) await sequelize.query(`ALTER TABLE "VentaEmpaqueItems" ADD COLUMN IF NOT EXISTS "repartoMarcas" jsonb NULL`);

                const [tbl] = await sequelize.query(`SELECT to_regclass('public."AuditoriasInventario"') AS t`, { type: sequelize.QueryTypes.SELECT });
                if (!tbl?.t) {
                    await sequelize.query(`
                        CREATE TABLE IF NOT EXISTS "AuditoriasInventario" (
                            "id" SERIAL PRIMARY KEY,
                            "productoId" integer NOT NULL REFERENCES "Productos"("id") ON DELETE CASCADE,
                            "grupoEquivalenciaId" integer NULL,
                            "accion" varchar(32) NOT NULL,
                            "stockAnterior" numeric(20,3) NOT NULL DEFAULT 0,
                            "stockNuevo" numeric(20,3) NOT NULL DEFAULT 0,
                            "auditadoAnterior" boolean NOT NULL DEFAULT false,
                            "auditadoNuevo" boolean NOT NULL DEFAULT false,
                            "enFallaAnterior" boolean NOT NULL DEFAULT false,
                            "enFallaNuevo" boolean NOT NULL DEFAULT false,
                            "usuarioId" integer NULL,
                            "nota" text NULL,
                            "createdAt" timestamptz NOT NULL DEFAULT NOW()
                        )
                    `);
                    await sequelize.query(`CREATE INDEX IF NOT EXISTS "idx_productos_en_falla" ON "Productos"("enFalla")`);
                    await sequelize.query(`CREATE INDEX IF NOT EXISTS "idx_auditorias_inv_producto" ON "AuditoriasInventario"("productoId", "createdAt" DESC)`);
                    await sequelize.query(`CREATE INDEX IF NOT EXISTS "idx_auditorias_inv_grupo" ON "AuditoriasInventario"("grupoEquivalenciaId", "createdAt" DESC)`);
                    await sequelize.query(`CREATE INDEX IF NOT EXISTS "idx_auditorias_inv_fecha" ON "AuditoriasInventario"("createdAt" DESC)`);
                }
            } catch (e) {
                initPromise = null;
                console.error('No se pudo asegurar esquema de fallas/auditoría:', e.message);
                throw e;
            }
        })();
    }
    return initPromise;
}

export async function registrarAuditoriaLog(filas, transaction) {
    const lista = (Array.isArray(filas) ? filas : [filas]).filter((f) => f && f.productoId);
    if (!lista.length) return [];
    return AuditoriaInventario.bulkCreate(lista, { transaction });
}

function snapshotLog(p, { accion, stockNuevo, auditadoNuevo, enFallaNuevo, usuarioId = null, nota = null }) {
    return {
        productoId: p.id,
        grupoEquivalenciaId: p.grupoEquivalenciaId || null,
        accion,
        stockAnterior: Number(p.stockAlmacen) || 0,
        stockNuevo: Number(stockNuevo) || 0,
        auditadoAnterior: Boolean(p.inventarioAuditado),
        auditadoNuevo: Boolean(auditadoNuevo),
        enFallaAnterior: Boolean(p.enFalla),
        enFallaNuevo: Boolean(enFallaNuevo),
        usuarioId: usuarioId ? Number(usuarioId) : null,
        nota: nota ? String(nota).trim().slice(0, 500) : null,
    };
}

/**
 * Marca en falla (ROJO, stock = 0, auditado = true) un grupo completo o un conjunto de productos.
 */
export async function marcarEnFalla({ productoIds = [], grupoId = null, usuarioId = null, nota = null, transaction }) {
    const where = grupoId ? { grupoEquivalenciaId: Number(grupoId) } : { id: [...new Set(productoIds.map(Number).filter(Boolean))] };
    const productos = await Producto.findAll({ where, transaction, lock: transaction.LOCK.UPDATE });
    if (!productos.length) {
        const err = new Error(grupoId ? 'El grupo no tiene productos' : 'Producto no encontrado');
        err.status = 404;
        throw err;
    }

    const ahora = new Date();
    const uid = usuarioId ? Number(usuarioId) : null;
    const logs = [];
    for (const p of productos) {
        logs.push(snapshotLog(p, {
            accion: 'FALLA',
            stockNuevo: 0,
            auditadoNuevo: true,
            enFallaNuevo: true,
            usuarioId: uid,
            nota: nota || (grupoId ? 'Falla reportada para todo el grupo' : 'Falla reportada'),
        }));
        await p.update({
            stockAlmacen: 0,
            inventarioAuditado: true,
            inventarioAuditadoAt: ahora,
            inventarioAuditadoPorId: uid,
            enFalla: true,
            fallaReportadaAt: ahora,
            fallaReportadaPorId: uid,
        }, { transaction });
    }
    await registrarAuditoriaLog(logs, transaction);
    return productos;
}

/**
 * Audita uno o varios productos (o un grupo completo) de manera atómica.
 * conteos: [{ productoId, stockReal, esperado? }]
 * Si `forzar` es false y algún producto cambió desde que se leyó, devuelve { conflicto: true, cambios }.
 */
export async function auditarProductos({ conteos = [], grupoId = null, usuarioId = null, nota = null, forzar = false, transaction }) {
    if (!Array.isArray(conteos) || !conteos.length) {
        const err = new Error('No hay conteos para guardar');
        err.status = 400;
        throw err;
    }
    const ids = [...new Set(conteos.map((c) => Number(c.productoId)).filter(Boolean))];
    const productos = await Producto.findAll({
        where: grupoId ? { id: ids, grupoEquivalenciaId: Number(grupoId) } : { id: ids },
        transaction,
        lock: transaction.LOCK.UPDATE,
    });
    const porId = new Map(productos.map((p) => [p.id, p]));
    if (porId.size !== ids.length) {
        const err = new Error('Alguno de los productos no existe o no pertenece al grupo');
        err.status = 404;
        throw err;
    }

    const cambios = [];
    for (const c of conteos) {
        const p = porId.get(Number(c.productoId));
        if (!forzar && c.esperado !== undefined && c.esperado !== null && Number(p.stockAlmacen) !== Number(c.esperado)) {
            cambios.push({
                productoId: p.id,
                nombre: p.nombre,
                stockAnterior: Number(c.esperado),
                stockActual: Number(p.stockAlmacen),
            });
        }
    }
    if (cambios.length) {
        return { conflicto: true, cambios };
    }

    const ahora = new Date();
    const uid = usuarioId ? Number(usuarioId) : null;
    const logs = [];
    const actualizados = [];
    for (const c of conteos) {
        const p = porId.get(Number(c.productoId));
        const n = Number(c.stockReal);
        if (c.stockReal === '' || c.stockReal == null || !Number.isFinite(n) || n < 0) {
            const err = new Error(`Cantidad inválida para "${p.nombre}" (debe ser 0 o más)`);
            err.status = 400;
            throw err;
        }
        const stockNuevo = Math.round(n * 100) / 100;
        const esFalla = stockNuevo <= 0;
        logs.push(snapshotLog(p, {
            accion: 'AUDITORIA',
            stockNuevo,
            auditadoNuevo: true,
            enFallaNuevo: esFalla,
            usuarioId: uid,
            nota: nota || (esFalla ? 'Conteo en 0 (en falla)' : `Conteo auditado: ${stockNuevo}`),
        }));
        await p.update({
            stockAlmacen: stockNuevo,
            inventarioAuditado: true,
            inventarioAuditadoAt: ahora,
            inventarioAuditadoPorId: uid,
            enFalla: esFalla,
            fallaReportadaAt: esFalla ? ahora : null,
            fallaReportadaPorId: esFalla ? uid : null,
        }, { transaction });
        actualizados.push(p);
    }
    await registrarAuditoriaLog(logs, transaction);
    return { conflicto: false, productos: actualizados };
}

/**
 * Revierte una falla o auditoría.
 * - Editores de inventario y admins pueden revertir en cualquier momento.
 * - Otros empleados solo pueden revertir acciones hechas por ellos mismos en los últimos 30 minutos.
 */
export async function revertirAuditoria({ productoIds = [], grupoId = null, usuarioId = null, esEditorOAdmin = false, nota = null, transaction }) {
    const where = grupoId ? { grupoEquivalenciaId: Number(grupoId) } : { id: [...new Set(productoIds.map(Number).filter(Boolean))] };
    const productos = await Producto.findAll({ where, transaction, lock: transaction.LOCK.UPDATE });
    if (!productos.length) {
        const err = new Error('No se encontraron productos para revertir');
        err.status = 404;
        throw err;
    }

    const uid = usuarioId ? Number(usuarioId) : null;
    const limiteMs = MAX_MINUTOS_REVERTIR_VENDEDOR * 60 * 1000;
    const ahoraMs = Date.now();
    const logsNuevos = [];

    for (const p of productos) {
        const ultimo = await AuditoriaInventario.findOne({
            where: { productoId: p.id },
            order: [['createdAt', 'DESC'], ['id', 'DESC']],
            transaction,
        });

        if (!esEditorOAdmin) {
            const edadMs = ultimo?.createdAt ? ahoraMs - new Date(ultimo.createdAt).getTime() : Infinity;
            const esPropio = ultimo && uid && Number(ultimo.usuarioId) === uid;
            if (!esPropio || edadMs > limiteMs) {
                const err = new Error('Solo puedes deshacer un reporte que hiciste tú mismo en los últimos 30 minutos. Pide a administración que lo revierta.');
                err.status = 403;
                throw err;
            }
        }

        let stockNuevo = Number(p.stockAlmacen) || 0;
        let auditadoNuevo = false;
        let enFallaNuevo = false;

        if (ultimo && ['FALLA', 'AUDITORIA'].includes(ultimo.accion) && (ultimo.enFallaNuevo || p.enFalla)) {
            stockNuevo = Number(ultimo.stockAnterior) || 0;
            auditadoNuevo = Boolean(ultimo.auditadoAnterior);
            enFallaNuevo = Boolean(ultimo.enFallaAnterior);
        }

        logsNuevos.push(snapshotLog(p, {
            accion: 'REVERTIR',
            stockNuevo,
            auditadoNuevo,
            enFallaNuevo,
            usuarioId: uid,
            nota: nota || 'Reversión de estado de auditoría / falla',
        }));

        await p.update({
            stockAlmacen: stockNuevo,
            inventarioAuditado: auditadoNuevo,
            inventarioAuditadoAt: auditadoNuevo ? p.inventarioAuditadoAt : null,
            inventarioAuditadoPorId: auditadoNuevo ? p.inventarioAuditadoPorId : null,
            enFalla: enFallaNuevo,
            fallaReportadaAt: enFallaNuevo ? p.fallaReportadaAt : null,
            fallaReportadaPorId: enFallaNuevo ? p.fallaReportadaPorId : null,
        }, { transaction });
    }

    await registrarAuditoriaLog(logsNuevos, transaction);
    return productos;
}

/**
 * Muta en memoria un producto al recibir una entrada por Compra (decisión A3):
 * - ROJO (en falla / 0) -> stock = cantidad, auditado = true, enFalla = false (pasa a VERDE automáticamente).
 * - VERDE -> suma cantidad, sigue VERDE.
 * - NARANJA -> suma cantidad, sigue NARANJA hasta auditarlo.
 * Devuelve la entrada para AuditoriasInventario (si cambió de rojo a verde), o null.
 */
export function aplicarEntradaCompraProducto({ producto, cantidad, usuarioId = null, nota = null }) {
    const cant = Number(cantidad) || 0;
    const stockActual = Number(producto.stockAlmacen) || 0;
    const estabaEnFalla = estaEnFalla(producto);

    if (estabaEnFalla) {
        const ahora = new Date();
        const uid = usuarioId ? Number(usuarioId) : null;
        const log = snapshotLog(producto, {
            accion: 'COMPRA_REACTIVACION',
            stockNuevo: cant,
            auditadoNuevo: true,
            enFallaNuevo: cant <= 0,
            usuarioId: uid,
            nota: nota || `Reactivado por compra (+${cant})`,
        });
        producto.stockAlmacen = cant;
        producto.inventarioAuditado = true;
        producto.inventarioAuditadoAt = ahora;
        producto.inventarioAuditadoPorId = uid;
        producto.enFalla = cant <= 0;
        producto.fallaReportadaAt = cant <= 0 ? ahora : null;
        producto.fallaReportadaPorId = cant <= 0 ? uid : null;
        return log;
    }

    producto.stockAlmacen = stockActual + cant;
    if (producto.inventarioAuditado) {
        producto.enFalla = Number(producto.stockAlmacen) <= 0;
        if (!producto.enFalla) {
            producto.fallaReportadaAt = null;
            producto.fallaReportadaPorId = null;
        }
    }
    return null;
}

/**
 * Muta en memoria un producto al descontar por venta o empaque.
 * - Si está en falla y !permitirParcial, devuelve { error }.
 * - Si no está auditado (naranja), solo suma nroVentas.
 * - Si está auditado (verde), descuenta stock y si llega a 0 pasa a ROJO (enFalla = true) devolviendo log AGOTADO_VENTA.
 */
export function aplicarDescuentoVentaProducto({ producto, cantidad, permitirParcial = false, nota = null, usuarioId = null }) {
    const cant = Number(cantidad) || 0;
    if (cant <= 0) return { ok: true, log: null };

    if (estaEnFalla(producto) && !permitirParcial) {
        return {
            ok: false,
            error: `"${producto.nombre}" está en falla (stock 0) y no se puede vender ni despachar.`,
        };
    }

    if (!producto.inventarioAuditado) {
        producto.nroVentas = (Number(producto.nroVentas) || 0) + cant;
        return { ok: true, log: null };
    }

    const stock = Number(producto.stockAlmacen) || 0;
    if (stock < cant && !permitirParcial) {
        return {
            ok: false,
            error: `Inventario insuficiente: ${producto.nombre} (disponible ${stock}, se necesitan ${cant})`,
        };
    }

    const nuevoStock = Math.max(0, stock - Math.min(stock, cant));
    let log = null;
    if (nuevoStock <= 0 && !producto.enFalla) {
        log = snapshotLog(producto, {
            accion: 'AGOTADO_VENTA',
            stockNuevo: 0,
            auditadoNuevo: true,
            enFallaNuevo: true,
            usuarioId,
            nota: nota || 'Se agotó por venta / empaque',
        });
        producto.enFalla = true;
        producto.fallaReportadaAt = new Date();
        producto.fallaReportadaPorId = null;
    }
    producto.stockAlmacen = nuevoStock;
    producto.nroVentas = (Number(producto.nroVentas) || 0) + cant;
    return { ok: true, log };
}

/**
 * Muta en memoria un producto al devolver stock por anulación, nota de crédito o cancelación.
 * Solo toca stockAlmacen si el producto está auditado; si estaba en falla y vuelve a > 0, se reactiva a verde.
 */
export function aplicarDevolucionVentaProducto({ producto, cantidad }) {
    const cant = Number(cantidad) || 0;
    if (cant <= 0) return;
    if (producto.inventarioAuditado) {
        const nuevoStock = (Number(producto.stockAlmacen) || 0) + cant;
        producto.stockAlmacen = nuevoStock;
        if (producto.enFalla && nuevoStock > 0) {
            producto.enFalla = false;
            producto.fallaReportadaAt = null;
            producto.fallaReportadaPorId = null;
        }
    }
    producto.nroVentas = Math.max(0, (Number(producto.nroVentas) || 0) - cant);
}

/**
 * Sincronización de estado cuando se edita `stockAlmacen` directamente desde la hoja de inventario (decisión A3):
 * - NARANJA -> sigue NARANJA.
 * - ROJO -> editado a > 0 vuelve a NARANJA (enFalla = false, inventarioAuditado = false).
 * - VERDE -> editado a 0 pasa a ROJO (enFalla = true); editado a > 0 sigue VERDE.
 */
export function calcularEstadoTrasEdicionStock({ antes, stockNuevo }) {
    const estabaAuditado = Boolean(antes.inventarioAuditado);
    const estabaEnFalla = estaEnFalla(antes);
    const n = Number(stockNuevo) || 0;

    if (estabaEnFalla && n > 0) {
        return { enFalla: false, inventarioAuditado: false, cambio: true, accion: 'EDICION_HOJA', nota: `Stock ajustado en hoja de 0 a ${n}: vuelve a sin auditar` };
    }
    if (estabaAuditado && !estabaEnFalla && n <= 0) {
        return { enFalla: true, inventarioAuditado: true, cambio: true, accion: 'EDICION_HOJA', nota: 'Stock ajustado a 0 en hoja: pasa a en falla' };
    }
    return { enFalla: Boolean(antes.enFalla), inventarioAuditado: estabaAuditado, cambio: false };
}

/** Condición Sequelize reusable para excluir productos en falla (enFalla = true o auditado con stock <= 0) */
export function whereNoEnFalla() {
    return {
        enFalla: false,
        [SequelizeOp.not]: {
            inventarioAuditado: true,
            stockAlmacen: { [SequelizeOp.lte]: 0 },
        },
    };
}

export const MOTIVOS_AJUSTE = {
    VENCIDO: 'Producto vencido',
    DANADO: 'Dañado / roto',
    MERMA: 'Merma / extravío',
    CONSUMO_INTERNO: 'Consumo interno',
    CORRECCION: 'Corrección de conteo',
    OTRO: 'Otro motivo',
};

/**
 * Ajuste rápido por merma, daño, vencimiento o corrección sobre un producto YA auditado (verde/rojo).
 * Mantiene `inventarioAuditado = true`; si queda en 0 pasa a rojo (`enFalla = true`); si sube de 0 a > 0 vuelve a verde.
 */
export async function ajustarStockAuditado({ productoId, delta, motivo, nota = null, usuarioId = null, transaction }) {
    const producto = await Producto.findByPk(Number(productoId), { transaction, lock: transaction.LOCK.UPDATE });
    if (!producto) {
        const err = new Error('Producto no encontrado');
        err.status = 404;
        throw err;
    }
    if (!producto.inventarioAuditado) {
        const err = new Error('Este producto aún está sin auditar (naranja). Audítalo primero antes de registrar un ajuste o merma.');
        err.status = 409;
        throw err;
    }
    const deltaNum = Number(delta);
    const deltaRound = Math.round(deltaNum * 100) / 100;
    if (!Number.isFinite(deltaRound) || deltaRound === 0) {
        const err = new Error('La cantidad del ajuste debe ser distinta de 0.');
        err.status = 400;
        throw err;
    }
    const labelMotivo = MOTIVOS_AJUSTE[motivo];
    if (!labelMotivo) {
        const err = new Error('Selecciona un motivo válido para el ajuste.');
        err.status = 400;
        throw err;
    }
    const notaLimpia = String(nota || '').trim().slice(0, 400);
    if (motivo === 'OTRO' && notaLimpia.length < 3) {
        const err = new Error('Describe brevemente el motivo del ajuste (mínimo 3 caracteres).');
        err.status = 400;
        throw err;
    }

    const stockAnterior = Number(producto.stockAlmacen) || 0;
    const stockNuevo = Math.max(0, Math.round((stockAnterior + deltaRound) * 100) / 100);
    const esFalla = stockNuevo <= 0;
    const ahora = new Date();
    const uid = usuarioId ? Number(usuarioId) : null;
    const accion = deltaRound < 0 ? 'AJUSTE_MERMA' : 'AJUSTE_POSITIVO';
    const notaFinal = `[${labelMotivo}]${notaLimpia ? ` ${notaLimpia}` : ''}`;

    const log = snapshotLog(producto, {
        accion,
        stockNuevo,
        auditadoNuevo: true,
        enFallaNuevo: esFalla,
        usuarioId: uid,
        nota: notaFinal,
    });

    await producto.update({
        stockAlmacen: stockNuevo,
        inventarioAuditado: true,
        enFalla: esFalla,
        fallaReportadaAt: esFalla ? ahora : null,
        fallaReportadaPorId: esFalla ? uid : null,
    }, { transaction });

    await registrarAuditoriaLog([log], transaction);
    return { producto, stockAnterior, stockNuevo, enFalla: esFalla };
}
