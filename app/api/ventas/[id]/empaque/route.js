import { NextResponse } from 'next/server';
import { requerirStaff } from '@/app/api/inventario/_lib';
import { rolDe } from '@/app/constants/roles';
import { notificarCabezas } from '@/app/handlers/notificar';
import db from '@/models/index';
import { leerEfectosPendientes } from '@/app/api/_lib/aprobacion';
import { aplicarLote } from '@/app/api/inventario/productos/_lote';
import { nivelMayor, textoEntrega } from '@/app/constants/presentaciones';
import {
    buscarVentaParaEmpaque, codigosDelRenglon, faltanPresentaciones, entregaDeDetalle, evaluarCodigo, imagenDe, nombreDe, modoVerificacion, opcionesDeMarca, registrarError,
} from '../../_empaque';
import { asegurarColumnasEmpaqueNotas, analizarEmpaqueConNotas, detalleEfectivo } from '@/app/api/_lib/empaqueNotas';
import { emitirRealtime } from '@/app/api/_lib/realtime';

const { sequelize, Venta, VentaEmpaqueItem, Producto } = db;

export const dynamic = 'force-dynamic';

class ErrorEmpaque extends Error {
    constructor(mensaje, status = 400, extra = {}) { super(mensaje); this.status = status; this.extra = extra; }
}

const nombreEmpleado = (u) => (u?.empleado ? `${u.empleado.nombre} ${u.empleado.apellido}`.trim() : u?.user || null);

// ==========================================================
// GET: estado del empaque (lo que el wizard necesita y lo que administración revisa como evidencia)
// ==========================================================
export async function GET(request, { params }) {
    const acceso = await requerirStaff();
    if (acceso.error) return acceso.error;
    try {
        await asegurarColumnasEmpaqueNotas();
        const { id } = await params;
        const venta = await buscarVentaParaEmpaque(id);
        if (!venta) return NextResponse.json({ error: 'Documento no encontrado' }, { status: 404 });

        const yo = Number(acceso.sesion.id);
        const esVendedor = rolDe(acceso.sesion) === 'vendedor';
        // Un vendedor solo ve el empaque si es el suyo o si él vendió
        if (esVendedor && ![venta.empacadorId, venta.vendedorId].map(Number).includes(yo)) {
            return NextResponse.json({ error: 'Documento no encontrado' }, { status: 404 });
        }

        const [registros, analisis] = await Promise.all([
            VentaEmpaqueItem.findAll({ where: { ventaId: venta.id } }),
            analizarEmpaqueConNotas(venta.id),
        ]);
        const porDetalle = new Map(registros.map((r) => [r.ventaDetalleId, r]));
        const cambioPorDet = new Map((analisis?.cambios || []).map((c) => [c.detalleId, c]));

        const baseVenta = {
            id: venta.id, numeroDocumento: venta.numeroDocumento, statusDespacho: venta.statusDespacho,
            tipoEntrega: venta.tipoEntrega, quienRetira: venta.quienRetira || '',
            empacadorId: venta.empacadorId, empacadorNombre: nombreEmpleado(venta.empacador),
            empaqueIniciadoAt: venta.empaqueIniciadoAt, empacadoAt: venta.empacadoAt, empaqueVerificado: venta.empaqueVerificado, fotosVencidasAt: venta.fotosVencidasAt,
            fotoCajaAbiertaUrl: venta.fotoCajaAbiertaUrl, fotoCajaSelladaUrl: venta.fotoCajaSelladaUrl,
        };

        if (!venta.empacadoAt && analisis?.anuladaTotalParaEmpaque) {
            return NextResponse.json({
                venta: baseVenta,
                esEmpacador: Number(venta.empacadorId) === yo,
                items: [],
                itemsAnuladosPorNc: [],
                anuladaPorNc: true,
                ncResumen: analisis,
            });
        }

        const items = [];
        const itemsAnuladosPorNc = [];
        for (const d of venta.detalles) {
            const c = cambioPorDet.get(d.id);
            const cantEfectiva = c ? c.restante : Number(d.cantidad);
            if (!venta.empacadoAt && cantEfectiva <= 0) {
                itemsAnuladosPorNc.push({
                    detalleId: d.id,
                    nombre: nombreDe(d),
                    cantidadOriginal: c?.original ?? Number(d.cantidad),
                    acreditadoCxc: c?.acreditadoCxc ?? Number(d.cantidad),
                });
                continue;
            }
            const dEf = !venta.empacadoAt ? detalleEfectivo(d, cantEfectiva) : d;
            const r = porDetalle.get(d.id);
            const modo = modoVerificacion(dEf);
            const entrega = entregaDeDetalle(dEf);
            items.push({
                detalleId: d.id,
                productoCodigo: d.producto?.codigo || null,
                // Solo para el personal: si el stock de este producto ya se auditó (verde) o no (naranja: no mueve stock)
                inventarioAuditado: Boolean(d.producto?.inventarioAuditado),
                faltanPresentaciones: faltanPresentaciones(d),
                presentaciones: d.producto ? {
                    unidad: { codigo: d.producto.codigoBarras || null },
                    caja: { unidades: d.producto.unidadesPorCaja || null, codigo: d.producto.codigoBarrasCaja || null },
                    bulto: { cajas: d.producto.cajasPorBulto || null, unidades: d.producto.unidadesPorBulto > 1 ? d.producto.unidadesPorBulto : null, codigo: d.producto.codigoBarrasBulto || null },
                } : null,
                nombre: nombreDe(d),
                marca: d.producto?.marca?.nombre || null,
                imagen: imagenDe(d.producto),
                cantidadPedida: !venta.empacadoAt ? cantEfectiva : Number(d.cantidad),
                cantidadOriginal: c?.original ?? Number(d.cantidad),
                acreditadoCxc: c?.acreditadoCxc ?? 0,
                // Lo que hay que entregar, por nivel: "2 cajas" o "50 unidades sueltas" (con lo que trae cada una)
                entrega, entregaTexto: textoEntrega(entrega), nivelRequerido: entrega.length ? nivelMayor(entrega) : null,
                nivelesCodigo: modo === 'codigo' ? codigosDelRenglon(dEf).map((x) => x.nivel) : [],
                modo,
                // No se envía el código esperado: se valida en el servidor
                opcionesMarca: modo === 'marca' && r?.estado !== 'OK' ? await opcionesDeMarca(d) : null,
                estado: r?.estado || 'PENDIENTE',
                cantidadEmpacada: r?.cantidadEmpacada != null ? Number(r.cantidadEmpacada) : null,
                bultosEmpacados: r?.bultosEmpacados ?? null, cajasEmpacadas: r?.cajasEmpacadas ?? null, sueltasEmpacadas: r?.sueltasEmpacadas ?? null,
                nivelVerificado: r?.nivelVerificado || null,
                metodo: r?.metodo || null,
                intentosFallidos: r?.intentosFallidos || 0,
                observacion: r?.observacion || null,
                verificadoAt: r?.verificadoAt || null,
            });
        }

        return NextResponse.json({
            venta: baseVenta,
            esEmpacador: Number(venta.empacadorId) === yo,
            items,
            itemsAnuladosPorNc,
            anuladaPorNc: false,
            ncResumen: analisis,
        });
    } catch (error) {
        console.error('Error leyendo el empaque:', error);
        return NextResponse.json({ error: 'Error interno del servidor' }, { status: 500 });
    }
}

// ==========================================================
// POST: VERIFICAR_ITEM (solo el empacador asignado) · LIBERAR_ITEM (administración)
// ==========================================================
export async function POST(request, { params }) {
    const acceso = await requerirStaff();
    if (acceso.error) return acceso.error;
    const yo = Number(acceso.sesion.id);
    const esVendedor = rolDe(acceso.sesion) === 'vendedor';

    await asegurarColumnasEmpaqueNotas();
    const t = await sequelize.transaction();
    let novedad = null;
    try {
        const { id } = await params;
        const body = await request.json();
        const { accion, detalleId, codigo, escaneado, marcaElegida, cantidad, empacado, observacion } = body;

        const venta = await buscarVentaParaEmpaque(id, { transaction: t });
        if (!venta) throw new ErrorEmpaque('Documento no encontrado', 404);
        // Bloqueo de la fila (no se puede con los joins): dos toques seguidos no verifican el mismo renglón dos veces
        await Venta.findByPk(venta.id, { attributes: ['id'], transaction: t, lock: t.LOCK.UPDATE });
        const detalle = venta.detalles.find((d) => d.id === detalleId);
        if (!detalle) throw new ErrorEmpaque('Ese producto no pertenece a este pedido', 404);
        if (['Cancelado', 'Completado'].includes(venta.statusDespacho)) throw new ErrorEmpaque('Este pedido ya está cerrado', 409);
        if (await leerEfectosPendientes('VENTA', venta.id, t)) throw new ErrorEmpaque('Este pedido está por aprobar: se podrá empacar cuando administración apruebe la factura', 409);
        if (venta.empacadoAt) throw new ErrorEmpaque('El empaque ya fue firmado: la evidencia no se puede modificar', 409);
        const analisis = await analizarEmpaqueConNotas(venta.id, t);
        if (analisis?.anuladaTotalParaEmpaque) throw new ErrorEmpaque('Esta factura fue anulada totalmente con nota de crédito y ya no se empaca', 409);
        const cambioDet = analisis?.cambios?.find((c) => c.detalleId === detalle.id);
        const cantEfectiva = cambioDet ? cambioDet.restante : Number(detalle.cantidad);
        const detalleEf = detalleEfectivo(detalle, cantEfectiva);

        // ---- Administración libera un renglón con novedad para que el empacador lo vuelva a verificar ----
        if (accion === 'LIBERAR_ITEM') {
            if (esVendedor) throw new ErrorEmpaque('Tu rol no permite esta acción', 403);
            const reg = await VentaEmpaqueItem.findOne({ where: { ventaDetalleId: detalle.id }, transaction: t });
            if (!reg || reg.estado !== 'NOVEDAD') throw new ErrorEmpaque('Ese renglón no tiene una novedad pendiente', 409);
            reg.estado = 'PENDIENTE';
            reg.cantidadEmpacada = null;
            reg.bultosEmpacados = null; reg.cajasEmpacadas = null; reg.sueltasEmpacadas = null; reg.nivelVerificado = null;
            reg.observacion = `Novedad anterior: ${reg.observacion || 's/n'}`;
            await reg.save({ transaction: t });
            await t.commit();
            return NextResponse.json({ success: true });
        }

        if (!['VERIFICAR_ITEM', 'COMPROBAR_CODIGO', 'GUARDAR_PRESENTACIONES'].includes(accion)) throw new ErrorEmpaque('Acción no válida');
        if (Number(venta.empacadorId) !== yo) throw new ErrorEmpaque('Este empaque no está asignado a ti', 403);

        // El empacador, con el producto en la mano, dice en qué presentaciones viene (caja, bulto) y escanea sus códigos de barras.
        // Cada nivel puede ser 'SI' (con sus datos), 'NO_APLICA' o 'NO_SE'. Si ninguno queda en «no sé», el producto queda confirmado y
        // el empaque no vuelve a preguntarlo; con algún «no sé» se le vuelve a preguntar al siguiente que lo empaque.
        if (accion === 'GUARDAR_PRESENTACIONES') {
            if (!detalle.producto) throw new ErrorEmpaque('Este renglón no es un producto del inventario');
            const { confirmaProducto, unidad, caja, bulto } = await Promise.resolve(body);
            if (confirmaProducto !== true) throw new ErrorEmpaque('Confirma que el producto que tienes en la mano es exactamente el que dice la pantalla (marca y código)');
            const estados = ['SI', 'NO_APLICA', 'NO_SE'];
            if (!estados.includes(caja?.estado) || !estados.includes(bulto?.estado)) throw new ErrorEmpaque('Responde por la caja y por el bulto: sí, no aplica o no sé');
            const cambios = {};
            const entero = (v, que) => { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw new ErrorEmpaque(`Escribe ${que} (número entero de 1 en adelante)`); return n; };
            const codigo = (v) => String(v ?? '').replace(/s+/g, '').slice(0, 64);
            if (codigo(unidad?.codigo)) cambios.codigoBarras = codigo(unidad.codigo);
            if (caja.estado === 'SI') {
                cambios.unidadesPorCaja = entero(caja.unidades, 'cuántas unidades trae la caja');
                if (codigo(caja.codigo)) cambios.codigoBarrasCaja = codigo(caja.codigo);
            }
            if (bulto.estado === 'SI') {
                if (caja.estado === 'SI' || detalle.producto.unidadesPorCaja) {
                    cambios.cajasPorBulto = entero(bulto.cajas, 'cuántas cajas trae el bulto');
                } else {
                    cambios.unidadesPorBulto = entero(bulto.unidades, 'cuántas unidades trae el bulto');
                }
                if (codigo(bulto.codigo)) cambios.codigoBarrasBulto = codigo(bulto.codigo);
            }
            await t.commit(); // la validación y el guardado del producto usan su propia transacción
            if (Object.keys(cambios).length) {
                const r = await aplicarLote([{ id: detalle.producto.id, cambios }]);
                if (r.error) throw new ErrorEmpaque(r.error, r.status || 400);
                if (r.errores?.length) throw new ErrorEmpaque(r.errores[0].error, 400);
            }
            const completo = caja.estado !== 'NO_SE' && bulto.estado !== 'NO_SE';
            await Producto.update(
                { presentacionesVerificadasAt: completo ? new Date() : null, presentacionesVerificadasPorId: completo ? yo : null },
                { where: { id: detalle.producto.id } },
            );
            return NextResponse.json({ success: true, confirmado: completo });
        }

        // Evalúa el código (no cambia el renglón): el wizard lo usa al escanear para avisar de inmediato qué se tiene en la mano.
        // Si el producto o la presentación son equivocados queda constancia a nombre del empacador (reporte de errores).
        if (accion === 'COMPROBAR_CODIGO') {
            if (cantEfectiva <= 0) throw new ErrorEmpaque('Este producto fue retirado del pedido por una nota de crédito', 409);
            const ev = evaluarCodigo(detalleEf, codigo, Boolean(escaneado));
            if (!ev.productoOk) await registrarError({ venta, detalle: detalleEf, empacadorId: yo, tipo: 'PRODUCTO', codigo }, t);
            else if (ev.alerta?.tipo === 'error') await registrarError({ venta, detalle: detalleEf, empacadorId: yo, tipo: 'PRESENTACION', codigo }, t);
            await t.commit();
            return NextResponse.json({ aceptado: ev.aceptado, productoOk: ev.productoOk, alerta: ev.alerta });
        }

        if (cantEfectiva <= 0) throw new ErrorEmpaque('Este producto fue retirado del pedido por una nota de crédito', 409);

        const [reg] = await VentaEmpaqueItem.findOrCreate({
            where: { ventaDetalleId: detalle.id },
            defaults: { ventaId: venta.id, ventaDetalleId: detalle.id, cantidadPedida: cantEfectiva },
            transaction: t,
        });
        if (reg.estado === 'OK') throw new ErrorEmpaque('Este producto ya fue verificado', 409);
        if (reg.estado === 'NOVEDAD') throw new ErrorEmpaque('Este producto tiene una novedad reportada: espera a que administración la resuelva', 409);

        // 1) ¿Es el producto correcto?
        const modo = modoVerificacion(detalleEf);
        let metodo = 'manual';
        let coincide = true;
        let nivelVerificado = null;
        const entrega = entregaDeDetalle(detalleEf);
        let alerta = null;
        if (modo === 'codigo') {
            const ev = evaluarCodigo(detalleEf, codigo, Boolean(escaneado));
            alerta = ev.alerta;
            // Aunque se acepte (el nivel exigido no tiene código), tomar otra presentación es un error del empacador
            if (!ev.productoOk) await registrarError({ venta, detalle: detalleEf, empacadorId: yo, tipo: 'PRODUCTO', codigo }, t);
            else if (ev.alerta?.tipo === 'error') await registrarError({ venta, detalle: detalleEf, empacadorId: yo, tipo: 'PRESENTACION', codigo }, t);
            coincide = ev.aceptado;
            nivelVerificado = ev.aceptado ? ev.nivelEscaneado : null;
            metodo = escaneado && coincide ? 'escaneo' : 'codigo';
        } else if (modo === 'marca') {
            coincide = String(marcaElegida || '') === detalle.producto.marca.nombre;
            metodo = 'marca';
            if (!coincide) await registrarError({ venta, detalle: detalleEf, empacadorId: yo, tipo: 'MARCA' }, t);
        }
        if (!coincide) {
            // Se guarda el intento fallido (es un error que el sistema evitó) y se responde sin revertirlo
            reg.intentosFallidos += 1;
            await reg.save({ transaction: t });
            await t.commit();
            const msg = alerta ? `${alerta.titulo} ${alerta.detalle}` : (modo === 'codigo'
                ? 'Ese código de barras no corresponde al producto pedido. Revisa que estés tomando el producto correcto.'
                : 'Esa no es la marca del producto pedido. Revisa que estés tomando el producto correcto.');
            return NextResponse.json({ error: msg, alerta, intentosFallidos: reg.intentosFallidos }, { status: 422 });
        }

        // 2) ¿Lo que se metió coincide con lo pedido? El empacador cuenta por nivel (bultos, cajas, sueltas); sin desglose (clientes viejos) se compara el total
        const pedida = cantEfectiva;
        let cant;
        let coincideCantidad;
        if (empacado && typeof empacado === 'object') {
            const conteo = { BULTO: empacado.bultos, CAJA: empacado.cajas, UNIDAD: empacado.sueltas };
            for (const [nivel, v] of Object.entries(conteo)) {
                const n = Number(v ?? 0);
                if (!Number.isInteger(n) || n < 0 || n > 10000000) throw new ErrorEmpaque('Escribe cuántos bultos, cajas y unidades sueltas metiste (números enteros)');
                conteo[nivel] = n;
            }
            const factor = (n) => entrega.find((e) => e.nivel === n)?.unidadesCada || (n === 'UNIDAD' ? 1 : null);
            // Si se contó un nivel que el pedido no tiene, se convierte con lo que trae la ficha del producto
            const porNivel = { BULTO: factor('BULTO') || detalle.producto?.unidadesPorBulto || 0, CAJA: factor('CAJA') || detalle.producto?.unidadesPorCaja || 0, UNIDAD: 1 };
            cant = conteo.BULTO * porNivel.BULTO + conteo.CAJA * porNivel.CAJA + conteo.UNIDAD;
            const esperado = { BULTO: 0, CAJA: 0, UNIDAD: 0 };
            entrega.forEach((e) => { esperado[e.nivel] = e.cantidad; });
            coincideCantidad = ['BULTO', 'CAJA', 'UNIDAD'].every((n) => esperado[n] === conteo[n]);
            reg.bultosEmpacados = conteo.BULTO;
            reg.cajasEmpacadas = conteo.CAJA;
            reg.sueltasEmpacadas = conteo.UNIDAD;
        } else {
            cant = Number(cantidad);
            if (cantidad === '' || cantidad == null || !Number.isFinite(cant) || cant < 0) throw new ErrorEmpaque('Escribe cuántas unidades metiste');
            coincideCantidad = cant === pedida;
        }

        if (!venta.empaqueIniciadoAt) venta.empaqueIniciadoAt = new Date();
        reg.metodo = metodo;
        reg.nivelVerificado = nivelVerificado;
        reg.cantidadEmpacada = cant;
        reg.verificadoAt = new Date();

        if (!coincideCantidad) {
            const motivo = String(observacion || '').trim();
            if (motivo.length < 5) throw new ErrorEmpaque('La cantidad no coincide con lo pedido: explica el motivo', 400, { requiereMotivo: true });
            reg.estado = 'NOVEDAD';
            reg.observacion = motivo.slice(0, 500);
            novedad = { numero: venta.numeroDocumento, nombre: nombreDe(detalle), pedida, cant, entrega: textoEntrega(entrega), motivo: reg.observacion, ventaId: venta.id };
        } else {
            reg.estado = 'OK';
        }
        await reg.save({ transaction: t });
        await venta.save({ transaction: t });
        await t.commit();
        await emitirRealtime('empaque:cambio', { motivo: novedad ? 'novedad_empaque' : 'avance_empaque', ventaId: venta.id });

        if (novedad) {
            try {
                await notificarCabezas({
                    title: 'Novedad en un empaque ⚠️',
                    body: `Pedido ${novedad.numero}: "${novedad.nombre}" pedido ${novedad.entrega || novedad.pedida + ' und'} (${novedad.pedida} unidades), el empacador reporta ${novedad.cant} unidades. Motivo: ${novedad.motivo}`,
                    url: `/superuser/ventas/${novedad.ventaId}`, tipo: 'Alerta',
                });
            } catch (e) {
                console.error('No se pudo avisar la novedad de empaque:', e.message);
            }
        }
        return NextResponse.json({ success: true, estado: reg.estado });
    } catch (error) {
        if (!t.finished) await t.rollback();
        if (error instanceof ErrorEmpaque) return NextResponse.json({ error: error.message, ...error.extra }, { status: error.status });
        console.error('Error verificando el empaque:', error);
        return NextResponse.json({ error: 'Error interno del servidor' }, { status: 500 });
    }
}
