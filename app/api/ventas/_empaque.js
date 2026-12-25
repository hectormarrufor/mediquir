import crypto from 'crypto';
import { Op } from 'sequelize';
import db from '@/models/index';
import { codigoCoincide, codigosAceptados, codigosDe, entregaDe, nivelDelCodigo, nivelMayor, normalizarCodigo, presentacionDe, presentacionesDe } from '@/app/constants/presentaciones';
import { analizarEmpaqueConNotas } from '@/app/api/_lib/empaqueNotas';
import { estaEnFalla } from '@/app/constants/estadoInventario';

const { Venta, VentaDetalle, Producto, Marca, GrupoEquivalencia, VentaEmpaqueItem, EmpaqueError, User, Empleado } = db;

export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Venta con sus renglones (y lo necesario para mostrarlos), buscada por id o por número de documento
export function buscarVentaParaEmpaque(id, opciones = {}) {
    return Venta.findOne({
        where: UUID_REGEX.test(id) ? { id } : { numeroDocumento: id },
        include: [
            { model: VentaDetalle, as: 'detalles', include: [
                {
                    model: Producto, as: 'producto', attributes: ['id', 'nombre', 'codigo', 'codigoBarras', 'codigoBarrasCaja', 'codigoBarrasBulto', 'presentacion', 'unidadesPorCaja', 'cajasPorBulto', 'unidadesPorBulto', 'imagen', 'inventarioAuditado', 'presentacionesVerificadasAt', 'grupoEquivalenciaId'],
                    include: [
                        { model: Marca, as: 'marca', attributes: ['id', 'nombre', 'imagen'] },
                        { model: GrupoEquivalencia, as: 'grupoEquivalencia', attributes: ['id', 'nombre', 'imagen'] },
                    ],
                },
                { model: GrupoEquivalencia, as: 'grupoEquivalencia', attributes: ['id', 'nombre', 'imagen'], required: false },
            ] },
            { model: User, as: 'empacador', attributes: ['id', 'user'], include: [{ model: Empleado, as: 'empleado', attributes: ['nombre', 'apellido'] }] },
        ],
        ...opciones,
    });
}

// Venta con un único renglón (para COMPROBAR_CODIGO y VERIFICAR_ITEM sin hacer JOIN a todos los productos del pedido)
export async function buscarDetalleParaEmpaque(id, detalleId, opciones = {}) {
    const venta = await Venta.findOne({
        where: UUID_REGEX.test(id) ? { id } : { numeroDocumento: id },
        attributes: [
            'id', 'numeroDocumento', 'statusDespacho', 'tipoEntrega', 'tipoDocumento', 'tipoVenta',
            'empacadorId', 'empacadoAt', 'empaqueIniciadoAt', 'empaqueVerificado',
            'fotoCajaAbiertaUrl', 'fotoCajaSelladaUrl', 'totalFinal',
        ],
        ...opciones,
    });
    if (!venta) return { venta: null, detalle: null };
    const detalle = await VentaDetalle.findOne({
        where: { id: detalleId, ventaId: venta.id },
        include: [
            {
                model: Producto,
                as: 'producto',
                attributes: [
                    'id', 'nombre', 'codigo', 'codigoBarras', 'codigoBarrasCaja', 'codigoBarrasBulto',
                    'presentacion', 'unidadesPorCaja', 'cajasPorBulto', 'unidadesPorBulto',
                    'imagen', 'inventarioAuditado', 'presentacionesVerificadasAt', 'grupoEquivalenciaId',
                ],
                include: [{ model: Marca, as: 'marca', attributes: ['id', 'nombre'] }],
            },
            { model: GrupoEquivalencia, as: 'grupoEquivalencia', attributes: ['id', 'nombre', 'imagen'], required: false },
        ],
        ...opciones,
    });
    return { venta, detalle };
}

// Las imágenes se guardan como nombre de archivo ("0899_1786496446230.jpg"): el navegador necesita la URL completa del Blob
const BLOB = process.env.NEXT_PUBLIC_IMG_BASE || '';
const aUrl = (ruta) => (!ruta ? null : (/^(https?:)?\/\//.test(ruta) || ruta.startsWith('data:')) ? ruta : `${BLOB}/${ruta}`);

// Foto que guía al empacador: la del producto; si no tiene, la de su grupo de equivalencia; en última instancia la de la marca
export const imagenDe = (producto) => aUrl(producto?.imagen || producto?.grupoEquivalencia?.imagen || producto?.marca?.imagen);

export const nombreDe = (detalle) => (detalle.isFicticio ? detalle.nombreFicticio : detalle.producto?.nombre) || 'Producto';

// La lógica de códigos y presentaciones vive en el módulo compartido (también la usan el portal y el wizard)
export { codigoCoincide, normalizarCodigo };

// Lo que hay que entregar por el renglón: [{ nivel, cantidad, unidadesCada, nombre }] ("2 cajas" o "50 unidades sueltas")
export const entregaDeDetalle = (detalle) => (detalle.isFicticio || !detalle.producto ? [] : entregaDe(detalle, detalle.producto));

// Códigos que sirven para este renglón según el nivel que se entrega: [{ nivel, codigo }] (vacío = el nivel exigido no tiene código)
export const codigosDelRenglon = (detalle) => {
    const entrega = entregaDeDetalle(detalle);
    return entrega.length ? codigosAceptados(entrega, detalle.producto) : [];
};

// Cómo se llama lo que el empacador tiene en la mano según el código que escaneó
function describirNivel(producto, nivel) {
    const p = presentacionDe(producto, nivel);
    if (nivel === 'UNIDAD') return `${presentacionesDe(producto)[0].singular.toUpperCase()} suelto(a)`;
    const und = presentacionesDe(producto)[0].corto === 'und' ? 'unidades' : presentacionesDe(producto)[0].corto;
    if (nivel === 'CAJA') return `una CAJA cerrada de ${p?.unidades ?? '?'} ${und}`;
    const cajas = Number(producto.cajasPorBulto) > 1 ? ` (${producto.cajasPorBulto} cajas)` : '';
    return `un BULTO cerrado de ${p?.unidades ?? '?'} ${und}${cajas}`;
}

// Lo que piden, sin ambigüedad: "1 BULTO cerrado de 1000 unidades (10 cajas)" o "50 UNIDADES SUELTAS"
function describirPedido(entrega, producto) {
    return entrega.map((e) => {
        if (e.nivel === 'UNIDAD') return `${e.cantidad} ${(e.cantidad === 1 ? presentacionesDe(producto)[0].singular : presentacionesDe(producto)[0].plural).toUpperCase()}${entrega.length > 1 ? ' SUELTOS' : ''}`;
        const nombre = e.nivel === 'CAJA' ? (e.cantidad === 1 ? 'CAJA cerrada' : 'CAJAS cerradas') : (e.cantidad === 1 ? 'BULTO cerrado' : 'BULTOS cerrados');
        const cajas = e.nivel === 'BULTO' && Number(producto.cajasPorBulto) > 1 ? ` (${producto.cajasPorBulto} cajas)` : '';
        return `${e.cantidad} ${nombre} de ${e.unidadesCada} ${e.unidadCorta === 'und' ? 'unidades' : e.unidadCorta}${e.cantidad === 1 ? "" : " c/u"}${cajas}`;
    }).join(' + ');
}

/**
 * Evalúa un código escaneado o tecleado contra el renglón. Separa dos preguntas:
 *  · ¿es el PRODUCTO correcto? (cualquiera de sus códigos lo confirma)
 *  · ¿es la PRESENTACIÓN correcta? (el código debe ser del nivel que se entrega)
 * Devuelve { productoOk, aceptado, nivelEscaneado, alerta: { tipo: 'error'|'aviso', titulo, detalle } | null }
 *  · Siempre manda el código de la presentación que piden (la de mayor nivel). Otro nivel del mismo producto se RECHAZA con alerta roja.
 *  · Solo si la presentación pedida NO tiene código registrado sirve el de otra presentación del mismo producto:
 *    si piden unidades, con aviso amarillo ("saca las unidades, no la entregues cerrada"); si piden cajas o bultos, la alerta roja se mantiene
 *    y la presentación queda por conteo y foto.
 */
export function evaluarCodigo(detalle, codigo, escaneado = false) {
    const producto = detalle.producto;
    const entrega = entregaDeDetalle(detalle);
    const conocidos = codigosDe(producto);
    const todos = Object.entries(conocidos).map(([nivel, cod]) => ({ nivel, codigo: cod }));
    const nivelEscaneado = nivelDelCodigo(todos, codigo, escaneado);
    const pedido = describirPedido(entrega, producto);

    if (!nivelEscaneado) {
        return { productoOk: false, aceptado: false, nivelEscaneado: null, alerta: { tipo: 'error', titulo: 'ESE CÓDIGO NO ES DE ESTE PRODUCTO', detalle: `Revisa que estés tomando el producto correcto. Te piden: ${pedido}.` } };
    }
    const mayor = nivelMayor(entrega);
    const tiene = describirNivel(producto, nivelEscaneado);

    if (mayor === 'UNIDAD') {
        if (nivelEscaneado === 'UNIDAD') return { productoOk: true, aceptado: true, nivelEscaneado, alerta: null };
        // La unidad SÍ tiene código: hay que escanear ese, no el de la caja o el bulto
        if (conocidos.UNIDAD) {
            const unidad = presentacionesDe(producto)[0].singular.toUpperCase();
            return {
                productoOk: true, aceptado: false, nivelEscaneado,
                alerta: {
                    tipo: 'error', titulo: '¡ESA NO ES LA PRESENTACIÓN QUE PIDEN!',
                    detalle: `Escaneaste ${tiene}. Lo que te piden es ${pedido}. No es lo mismo: trae las unidades sueltas, no una ${nivelEscaneado === 'CAJA' ? 'caja' : 'bulto'} cerrada. Escanea el código del ${unidad}.`,
                },
            };
        }
        // La unidad no tiene código: sirve el de la caja o el bulto de donde se sacan
        return {
            productoOk: true, aceptado: true, nivelEscaneado,
            alerta: { tipo: 'aviso', titulo: 'PRODUCTO CORRECTO, PERO SON UNIDADES', detalle: `Escaneaste ${tiene}. Te piden ${pedido}: saca esas unidades de ahí. NO entregues la ${nivelEscaneado === 'CAJA' ? 'caja' : 'unidad de bulto'} cerrada.` },
        };
    }
    if (nivelEscaneado === mayor) return { productoOk: true, aceptado: true, nivelEscaneado, alerta: null };

    const hayCodigoDelNivel = Boolean(conocidos[mayor]);
    const detalleBase = `Escaneaste ${tiene}. Lo que te piden es ${pedido}. No es lo mismo: ${mayor === 'BULTO' ? 'trae el BULTO completo, no una caja' : 'trae las CAJAS cerradas, no unidades sueltas'}.`;
    return {
        productoOk: true, aceptado: !hayCodigoDelNivel, nivelEscaneado,
        alerta: {
            tipo: 'error', titulo: '¡ESA NO ES LA PRESENTACIÓN QUE PIDEN!',
            detalle: hayCodigoDelNivel
                ? `${detalleBase} Escanea el código ${mayor === 'BULTO' ? 'del BULTO' : 'de la CAJA'}.`
                : `${detalleBase} Es el producto correcto, pero este nivel no tiene código de barras registrado: el sistema no puede comprobarlo, así que asegúrate de tomar exactamente ${pedido}.`,
        },
    };
}

// Deja constancia de un error del empacador (producto o presentación equivocados) para el reporte por empleado.
// El mismo error (mismo renglón, tipo y código) dentro de 2 minutos cuenta una sola vez: escanear y luego confirmar no lo duplica.
export async function registrarError({ venta, detalle, empacadorId, tipo, codigo }, transaction) {
    const cod = String(codigo || '').replace(/\s+/g, '').slice(0, 64) || null;
    const repetido = await EmpaqueError.findOne({
        where: { ventaDetalleId: detalle.id, empacadorId, tipo, codigo: cod, createdAt: { [Op.gte]: new Date(Date.now() - 2 * 60 * 1000) } }, transaction,
    });
    if (repetido) return;
    const entrega = entregaDeDetalle(detalle);
    let nivelEscaneado = null;
    if (cod && detalle.producto) {
        const todos = Object.entries(codigosDe(detalle.producto)).map(([nivel, c]) => ({ nivel, codigo: c }));
        nivelEscaneado = nivelDelCodigo(todos, cod, true);
    }
    await EmpaqueError.create({
        ventaId: venta.id, ventaDetalleId: detalle.id, empacadorId, productoId: detalle.productoId || null, tipo,
        nivelPedido: entrega.length ? nivelMayor(entrega) : null, nivelEscaneado, codigo: cod,
    }, { transaction });
}

// ¿Cómo se comprueba este renglón?
//   codigo: el producto trae el código de barras del NIVEL que se entrega (unidad, caja o bulto): se escanea o se escribe
//   marca : ese nivel no tiene código (p. ej. una hojilla de bisturí): se elige la marca que dice el empaque
//   manual: ni código de barras ni marca registrada
// OJO: el código interno (`codigo`, ej. 0483) NO sirve para esto: el empacador no lo ve en el producto físico.
export function modoVerificacion(detalle) {
    if (detalle.isFicticio || !detalle.producto) return 'manual';
    if (Object.keys(codigosDe(detalle.producto)).length) return 'codigo'; // cualquier código del producto (unidad, caja o bulto) sirve para identificarlo
    if (detalle.producto.marca?.nombre) return 'marca';
    return 'manual';
}

// Cuatro marcas para elegir (la correcta y tres distintas), en un orden estable por renglón para que no cambie al recargar
export async function opcionesDeMarca(detalle, nombresMarcas = null) {
    const correcta = detalle.producto.marca.nombre;
    let listaNombres = nombresMarcas;
    if (!Array.isArray(listaNombres)) {
        const otras = await Marca.findAll({ attributes: ['nombre'], limit: 40, raw: true });
        listaNombres = otras.map((m) => m.nombre);
    }
    const nombres = [...new Set(listaNombres.filter((n) => n && n !== correcta))];
    const orden = (n) => crypto.createHash('md5').update(`${detalle.id}:${n}`).digest('hex');
    const distractores = nombres.sort((a, b) => orden(a).localeCompare(orden(b))).slice(0, 3);
    return [correcta, ...distractores].sort((a, b) => orden(a).localeCompare(orden(b)));
}

// ¿Hay que preguntarle al empacador en qué presentaciones viene este producto? Cuando no tiene registrada la caja ni el bulto
// y nadie con el producto en la mano ha confirmado ya sus presentaciones (aunque sea «no aplica»).
export function faltanPresentaciones(detalle) {
    if (detalle.cualquierMarca) return false;
    const p = detalle.producto;
    if (detalle.isFicticio || !p || p.presentacionesVerificadasAt) return false;
    const tieneCaja = Number(p.unidadesPorCaja) > 0;
    const tieneBulto = Number(p.cajasPorBulto) > 0 || Number(p.unidadesPorBulto) > 1;
    return !(tieneCaja && tieneBulto);
}

/** Hermanos disponibles (no en falla) de un grupo de equivalencia para el empaque flexible. */
export async function cargarHermanosDisponiblesGrupo(grupoId, transaction) {
    if (!grupoId) return [];
    const rows = await Producto.findAll({
        where: { grupoEquivalenciaId: Number(grupoId) },
        attributes: [
            'id', 'nombre', 'codigo', 'codigoBarras', 'codigoBarrasCaja', 'codigoBarrasBulto',
            'imagen', 'stockAlmacen', 'inventarioAuditado', 'enFalla', 'unidadesPorCaja', 'unidadesPorBulto',
        ],
        include: [{ model: Marca, as: 'marca', attributes: ['id', 'nombre', 'imagen'] }],
        order: [['stockAlmacen', 'DESC'], ['nombre', 'ASC']],
        transaction,
    });
    return rows
        .filter((h) => !estaEnFalla(h))
        .map((h) => ({
            id: h.id,
            nombre: h.nombre,
            codigo: h.codigo,
            marca: h.marca?.nombre || null,
            imagen: imagenDe(h),
            stockAlmacen: Number(h.stockAlmacen) || 0,
            inventarioAuditado: Boolean(h.inventarioAuditado),
            unidadesPorCaja: Number(h.unidadesPorCaja) || 0,
            unidadesPorBulto: Number(h.unidadesPorBulto) || 0,
            tieneCodigo: Boolean(h.codigoBarras || h.codigoBarrasCaja || h.codigoBarrasBulto),
            codigos: codigosDe(h),
        }));
}

// Lo que falta para poder firmar el empaque (vacío = todo comprobado)
export async function faltantesDeEmpaque(venta, transaction, analisisPrecalculado = null) {
    const analisis = analisisPrecalculado !== undefined && analisisPrecalculado !== null
        ? analisisPrecalculado
        : await analizarEmpaqueConNotas(venta.id, transaction);
    if (analisis?.anuladaTotalParaEmpaque) return ['Esta factura fue anulada totalmente con nota de crédito'];
    const cambioPorDet = new Map((analisis?.cambios || []).map((c) => [c.detalleId, c]));
    const detallesActivos = venta.detalles.filter((d) => {
        const c = cambioPorDet.get(d.id);
        return c ? c.restante > 0 : Number(d.cantidad) > 0;
    });
    const items = await VentaEmpaqueItem.findAll({
        where: { ventaId: venta.id },
        attributes: ['ventaDetalleId', 'estado'],
        raw: true,
        transaction,
    });
    const porDetalle = new Map(items.map((i) => [i.ventaDetalleId, i]));
    const faltantes = [];
    const sinVerificar = detallesActivos.filter((d) => porDetalle.get(d.id)?.estado !== 'OK');
    if (sinVerificar.length) faltantes.push(`Faltan ${sinVerificar.length} producto(s) por verificar en el empaque paso a paso`);
    if (!venta.fotoCajaAbiertaUrl) faltantes.push('Falta la foto de la caja abierta con el contenido');
    if (!venta.fotoCajaSelladaUrl) faltantes.push('Falta la foto de la caja sellada');
    return faltantes;
}

// Borra todo el avance del wizard (cuando cambia el empacador, la evidencia de otra persona no se hereda)
export async function reiniciarEmpaque(venta, transaction) {
    await VentaEmpaqueItem.destroy({ where: { ventaId: venta.id }, transaction });
    venta.fotoCajaAbiertaUrl = null;
    venta.fotoCajaSelladaUrl = null;
    venta.empaqueIniciadoAt = null;
    venta.empaqueVerificado = false;
}
