// Reglas puras del semáforo de inventario (Rojo = en falla / 0 · Naranja = sin auditar · Verde = auditado confiable).
// Módulo sin acceso a BD: se usa por igual en cliente, APIs y scripts de prueba.

export const ETIQUETA_AUDITORIA = {
    falla: 'En falla',
    pendiente: 'Sin auditar',
    auditado: 'Auditado',
};

export const COLOR_AUDITORIA = {
    falla: 'red',
    pendiente: 'orange',
    auditado: 'teal',
};

/**
 * Un producto está en falla (ROJO) si se marcó explícitamente en falla
 * o si ya está auditado y su existencia llegó a 0 o menos.
 */
export function estaEnFalla(p) {
    if (!p) return false;
    if (Boolean(p.enFalla)) return true;
    return Boolean(p.inventarioAuditado) && (Number(p.stockAlmacen) || 0) <= 0;
}

/**
 * Estado del semáforo para un producto individual (suelto o hijo de grupo).
 * @returns {'falla'|'auditado'|'pendiente'}
 */
export function estadoAuditoriaProducto(p) {
    if (estaEnFalla(p)) return 'falla';
    if (Boolean(p?.inventarioAuditado)) return 'auditado';
    return 'pendiente';
}

/**
 * Estado del semáforo para la fila padre de un Grupo de Equivalencia:
 * - falla (ROJO): todos sus productos están en falla (stock 0).
 * - auditado (VERDE): ningún producto está pendiente (todos auditados o en falla) y el stock total es > 0.
 * - pendiente (NARANJA SUAVE): al menos un hermano sigue sin auditar (o no tiene productos aún).
 * @returns {'falla'|'auditado'|'pendiente'}
 */
export function estadoAuditoriaGrupo({ nProductos = 0, nAuditados = 0, nFalla = 0, nPendientes = 0, stockTotal = 0 } = {}) {
    const n = Number(nProductos) || 0;
    const fallas = Number(nFalla) || 0;
    const auditados = Number(nAuditados) || 0;
    const pendientes = Number(nPendientes) || 0;
    const total = Number(stockTotal) || 0;

    if (n > 0 && fallas === n) return 'falla';
    if (n > 0 && pendientes === 0 && auditados > 0 && total > 0) return 'auditado';
    if (n > 0 && pendientes === 0 && total <= 0) return 'falla';
    return 'pendiente';
}

/**
 * Alerta independiente de reposición: hay stock (> 0), no está en falla y está en o por debajo del mínimo.
 */
export function estaBajoMinimo(stock, minimo, estadoAuditoria = null) {
    if (estadoAuditoria === 'falla') return false;
    const s = Number(stock) || 0;
    const m = Number(minimo) || 0;
    return m > 0 && s > 0 && s <= m;
}
