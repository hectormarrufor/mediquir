import { after, NextResponse } from 'next/server';
import { requerirStaff } from '@/app/api/inventario/_lib';
import { rolDe } from '@/app/constants/roles';
import { notificarCabezas } from '@/app/handlers/notificar';
import db from '@/models/index';
import { leerEfectosPendientes } from '@/app/api/_lib/aprobacion';
import { aplicarLote } from '@/app/api/inventario/productos/_lote';
import { nivelMayor, textoEntrega } from '@/app/constants/presentaciones';
import {
    buscarVentaParaEmpaque, buscarDetalleParaEmpaque, cargarHermanosDisponiblesGrupo, codigosDelRenglon, faltanPresentaciones,
    entregaDeDetalle, evaluarCodigo, imagenDe, nombreDe, modoVerificacion, opcionesDeMarca, registrarError,
} from '../../_empaque';
import { codigoCoincide } from '@/app/constants/presentaciones';
import { asegurarColumnasEmpaqueNotas, analizarEmpaqueConNotas, detalleEfectivo } from '@/app/api/_lib/empaqueNotas';
import { emitirRealtime } from '@/app/api/_lib/realtime';

const { sequelize, Venta, VentaEmpaqueItem, Producto, NotaFiscal, Marca } = db;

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

        const [registros, analisis, marcasRows] = await Promise.all([
            VentaEmpaqueItem.findAll({ where: { ventaId: venta.id } }),
            analizarEmpaqueConNotas(venta.id),
            Marca.findAll({ attributes: ['nombre'], limit: 40, raw: true }),
        ]);
        const marcasNombres = marcasRows.map((m) => m.nombre);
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
            const modo = d.cualquierMarca ? 'grupo' : modoVerificacion(dEf);
            const entrega = entregaDeDetalle(dEf);
            const hermanosGrupo = d.cualquierMarca && d.grupoEquivalenciaId
                ? (await cargarHermanosDisponiblesGrupo(d.grupoEquivalenciaId)).map(({ codigos, ...pub }) => pub)
                : null;
            items.push({
                detalleId: d.id,
                cualquierMarca: Boolean(d.cualquierMarca),
                grupoEquivalenciaId: d.grupoEquivalenciaId || null,
                hermanosGrupo,
                repartoMarcas: r?.repartoMarcas || null,
                productoCodigo: d.cualquierMarca ? null : (d.producto?.codigo || null),
                // Solo para el personal: si el stock de este producto ya se auditó (verde) o no (naranja: no mueve stock)
                inventarioAuditado: Boolean(d.producto?.inventarioAuditado),
                faltanPresentaciones: faltanPresentaciones(d),
                presentaciones: d.producto ? {
                    unidad: { codigo: d.producto.codigoBarras || null },
                    caja: { unidades: d.producto.unidadesPorCaja || null, codigo: d.producto.codigoBarrasCaja || null },
                    bulto: { cajas: d.producto.cajasPorBulto || null, unidades: d.producto.unidadesPorBulto > 1 ? d.producto.unidadesPorBulto : null, codigo: d.producto.codigoBarrasBulto || null },
                } : null,
                nombre: d.cualquierMarca && d.grupoEquivalencia?.nombre ? d.grupoEquivalencia.nombre : nombreDe(d),
                marca: d.cualquierMarca ? null : (d.producto?.marca?.nombre || null),
                imagen: d.cualquierMarca && d.grupoEquivalencia?.imagen
                    ? imagenDe({ imagen: d.grupoEquivalencia.imagen })
                    : imagenDe(d.producto),
                cantidadPedida: !venta.empacadoAt ? cantEfectiva : Number(d.cantidad),
                cantidadOriginal: c?.original ?? Number(d.cantidad),
                acreditadoCxc: c?.acreditadoCxc ?? 0,
                // Lo que hay que entregar, por nivel: "2 cajas" o "50 unidades sueltas" (con lo que trae cada una)
                entrega, entregaTexto: textoEntrega(entrega), nivelRequerido: entrega.length ? nivelMayor(entrega) : null,
                nivelesCodigo: modo === 'codigo' ? codigosDelRenglon(dEf).map((x) => x.nivel) : [],
                modo,
                // No se envía el código esperado: se valida en el servidor
                opcionesMarca: modo === 'marca' && r?.estado !== 'OK' ? await opcionesDeMarca(d, marcasNombres) : null,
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
    const { id } = await params;
    const body = await request.json().catch(() => null);
    if (!body) return NextResponse.json({ error: 'Solicitud inválida' }, { status: 400 });
    const { accion, detalleId, codigo, escaneado, marcaElegida, cantidad, empacado, observacion } = body;

    // Fast-path sin transacción ni bloqueo para COMPROBAR_CODIGO: carga solo 1 renglón y valida en el acto
    if (accion === 'COMPROBAR_CODIGO') {
        try {
            const { venta, detalle } = await buscarDetalleParaEmpaque(id, detalleId);
            if (!venta) return NextResponse.json({ error: 'Documento no encontrado' }, { status: 404 });
            if (!detalle) return NextResponse.json({ error: 'Ese producto no pertenece a este pedido' }, { status: 404 });
            if (['Cancelado', 'Completado'].includes(venta.statusDespacho)) return NextResponse.json({ error: 'Este pedido ya está cerrado' }, { status: 409 });
            if (venta.empacadoAt) return NextResponse.json({ error: 'El empaque ya fue firmado: la evidencia no se puede modificar' }, { status: 409 });
            if (Number(venta.empacadorId) !== yo) return NextResponse.json({ error: 'Este empaque no está asignado a ti' }, { status: 403 });

            const ncCount = await NotaFiscal.count({
                where: { ventaId: venta.id, origen: 'VENTA', tipo: 'CREDITO', estado: 'EMITIDA' },
            });
            let detalleEf = detalle;
            let cantEfectiva = Number(detalle.cantidad);
            if (ncCount > 0) {
                const analisis = await analizarEmpaqueConNotas(venta.id);
                if (analisis?.anuladaTotalParaEmpaque) {
                    return NextResponse.json({ error: 'Esta factura fue anulada totalmente con nota de crédito y ya no se empaca' }, { status: 409 });
                }
                const cambioDet = analisis?.cambios?.find((c) => c.detalleId === detalle.id);
                cantEfectiva = cambioDet ? cambioDet.restante : cantEfectiva;
                detalleEf = detalleEfectivo(detalle, cantEfectiva);
            }
            if (cantEfectiva <= 0) {
                return NextResponse.json({ error: 'Este producto fue retirado del pedido por una nota de crédito' }, { status: 409 });
            }

            if (detalle.cualquierMarca && detalle.grupoEquivalenciaId) {
                const hermanos = await cargarHermanosDisponiblesGrupo(detalle.grupoEquivalenciaId);
                const match = hermanos.find((h) => Object.values(h.codigos || {}).some((c) => c && codigoCoincide(c, codigo, Boolean(escaneado))));
                if (!match) {
                    return NextResponse.json({
                        aceptado: false,
                        productoOk: false,
                        alerta: { tipo: 'error', titulo: 'NO PERTENECE AL GRUPO', detalle: 'Ese código no coincide con ninguna marca disponible de este grupo de equivalencia.' },
                    });
                }
                return NextResponse.json({
                    aceptado: true,
                    productoOk: true,
                    hermanoId: match.id,
                    hermanoNombre: match.nombre,
                    marca: match.marca,
                    alerta: { tipo: 'ok', titulo: 'MARCA VÁLIDA DEL GRUPO', detalle: `${match.marca || match.nombre} (disp: ${match.stockAlmacen})` },
                });
            }

            const ev = evaluarCodigo(detalleEf, codigo, Boolean(escaneado));
            if (!ev.productoOk) await registrarError({ venta, detalle: detalleEf, empacadorId: yo, tipo: 'PRODUCTO', codigo });
            else if (ev.alerta?.tipo === 'error') await registrarError({ venta, detalle: detalleEf, empacadorId: yo, tipo: 'PRESENTACION', codigo });
            return NextResponse.json({ aceptado: ev.aceptado, productoOk: ev.productoOk, alerta: ev.alerta });
        } catch (error) {
            console.error('Error comprobando código:', error);
            return NextResponse.json({ error: 'Error interno del servidor' }, { status: 500 });
        }
    }

    const t = await sequelize.transaction();
    let novedad = null;
    try {
        const { venta, detalle } = await buscarDetalleParaEmpaque(id, detalleId, { transaction: t });
        if (!venta) throw new ErrorEmpaque('Documento no encontrado', 404);
        if (!detalle) throw new ErrorEmpaque('Ese producto no pertenece a este pedido', 404);
        if (['Cancelado', 'Completado'].includes(venta.statusDespacho)) throw new ErrorEmpaque('Este pedido ya está cerrado', 409);
        if (venta.empacadoAt) throw new ErrorEmpaque('El empaque ya fue firmado: la evidencia no se puede modificar', 409);

        // Bloqueo de la fila (no se puede con joins) + verificación de aprobación pendiente y existencia de NCs en paralelo
        const [, pendienteAprobar, ncCount] = await Promise.all([
            Venta.findByPk(venta.id, { attributes: ['id'], transaction: t, lock: t.LOCK.UPDATE }),
            leerEfectosPendientes('VENTA', venta.id, t),
            NotaFiscal.count({ where: { ventaId: venta.id, origen: 'VENTA', tipo: 'CREDITO', estado: 'EMITIDA' }, transaction: t }),
        ]);
        if (pendienteAprobar) throw new ErrorEmpaque('Este pedido está por aprobar: se podrá empacar cuando administración apruebe la factura', 409);

        let cantEfectiva = Number(detalle.cantidad);
        let detalleEf = detalle;
        if (ncCount > 0) {
            const analisis = await analizarEmpaqueConNotas(venta.id, t);
            if (analisis?.anuladaTotalParaEmpaque) throw new ErrorEmpaque('Esta factura fue anulada totalmente con nota de crédito y ya no se empaca', 409);
            const cambioDet = analisis?.cambios?.find((c) => c.detalleId === detalle.id);
            cantEfectiva = cambioDet ? cambioDet.restante : cantEfectiva;
            detalleEf = detalleEfectivo(detalle, cantEfectiva);
        }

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

        if (!['VERIFICAR_ITEM', 'GUARDAR_PRESENTACIONES'].includes(accion)) throw new ErrorEmpaque('Acción no válida');
        if (Number(venta.empacadorId) !== yo) throw new ErrorEmpaque('Este empaque no está asignado a ti', 403);

        if (accion === 'GUARDAR_PRESENTACIONES') {
            if (!detalle.producto) throw new ErrorEmpaque('Este renglón no es un producto del inventario');
            const { confirmaProducto, unidad, caja, bulto } = body;
            if (confirmaProducto !== true) throw new ErrorEmpaque('Confirma que el producto que tienes en la mano es exactamente el que dice la pantalla (marca y código)');
            const estados = ['SI', 'NO_APLICA', 'NO_SE'];
            if (!estados.includes(caja?.estado) || !estados.includes(bulto?.estado)) throw new ErrorEmpaque('Responde por la caja y por el bulto: sí, no aplica o no sé');
            const cambios = {};
            const entero = (v, que) => { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw new ErrorEmpaque(`Escribe ${que} (número entero de 1 en adelante)`); return n; };
            const limpiarCod = (v) => String(v ?? '').replace(/\s+/g, '').slice(0, 64);
            if (limpiarCod(unidad?.codigo)) cambios.codigoBarras = limpiarCod(unidad.codigo);
            if (caja.estado === 'SI') {
                cambios.unidadesPorCaja = entero(caja.unidades, 'cuántas unidades trae la caja');
                if (limpiarCod(caja.codigo)) cambios.codigoBarrasCaja = limpiarCod(caja.codigo);
            }
            if (bulto.estado === 'SI') {
                if (caja.estado === 'SI' || detalle.producto.unidadesPorCaja) {
                    cambios.cajasPorBulto = entero(bulto.cajas, 'cuántas cajas trae el bulto');
                } else {
                    cambios.unidadesPorBulto = entero(bulto.unidades, 'cuántas unidades trae el bulto');
                }
                if (limpiarCod(bulto.codigo)) cambios.codigoBarrasBulto = limpiarCod(bulto.codigo);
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

        if (cantEfectiva <= 0) throw new ErrorEmpaque('Este producto fue retirado del pedido por una nota de crédito', 409);

        const [reg] = await VentaEmpaqueItem.findOrCreate({
            where: { ventaDetalleId: detalle.id },
            defaults: { ventaId: venta.id, ventaDetalleId: detalle.id, cantidadPedida: cantEfectiva },
            transaction: t,
        });
        if (reg.estado === 'OK') throw new ErrorEmpaque('Este producto ya fue verificado', 409);
        if (reg.estado === 'NOVEDAD') throw new ErrorEmpaque('Este producto tiene una novedad reportada: espera a que administración la resuelva', 409);

        // 1) ¿Es el producto correcto?
        const modo = detalle.cualquierMarca ? 'grupo' : modoVerificacion(detalleEf);
        let metodo = 'manual';
        let coincide = true;
        let nivelVerificado = null;
        const entrega = entregaDeDetalle(detalleEf);
        let alerta = null;
        let repartoNormalizado = null;
        if (modo === 'grupo') {
            const hermanos = await cargarHermanosDisponiblesGrupo(detalle.grupoEquivalenciaId, t);
            const porIdH = new Map(hermanos.map((h) => [h.id, h]));
            const rep = Array.isArray(body.repartoMarcas) ? body.repartoMarcas : [];
            if (!rep.length) throw new ErrorEmpaque('Selecciona al menos una marca disponible del grupo para empacar.');
            const acumuladoH = new Map();
            for (const entry of rep) {
                const pid = Number(entry?.productoId);
                const c = Number(entry?.cantidad);
                const h = porIdH.get(pid);
                if (!h) throw new ErrorEmpaque('Alguna marca elegida no está disponible en este grupo (o está en falla).', 400);
                if (!Number.isInteger(c) || c < 1) throw new ErrorEmpaque(`Cantidad inválida para "${h.nombre}" (entero mayor a 0).`, 400);
                acumuladoH.set(pid, (acumuladoH.get(pid) || 0) + c);
            }
            repartoNormalizado = [...acumuladoH.entries()].map(([productoId, cantidadH]) => {
                const h = porIdH.get(productoId);
                return { productoId, nombre: h.nombre, marca: h.marca || null, cantidad: cantidadH };
            });
            metodo = escaneado ? 'escaneo' : 'marca';
            coincide = true;
        } else if (modo === 'codigo') {
            const ev = evaluarCodigo(detalleEf, codigo, Boolean(escaneado));
            alerta = ev.alerta;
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
            reg.intentosFallidos += 1;
            await reg.save({ transaction: t });
            await t.commit();
            const msg = alerta ? `${alerta.titulo} ${alerta.detalle}` : (modo === 'codigo'
                ? 'Ese código de barras no corresponde al producto pedido. Revisa que estés tomando el producto correcto.'
                : 'Esa no es la marca del producto pedido. Revisa que estés tomando el producto correcto.');
            return NextResponse.json({ error: msg, alerta, intentosFallidos: reg.intentosFallidos }, { status: 422 });
        }

        // 2) ¿Lo que se metió coincide con lo pedido?
        const pedida = cantEfectiva;
        let cant;
        let coincideCantidad;
        if (repartoNormalizado) {
            cant = repartoNormalizado.reduce((acc, r) => acc + r.cantidad, 0);
            coincideCantidad = cant === pedida;
            reg.repartoMarcas = repartoNormalizado;
        } else if (empacado && typeof empacado === 'object') {
            const conteo = { BULTO: empacado.bultos, CAJA: empacado.cajas, UNIDAD: empacado.sueltas };
            for (const [nivel, v] of Object.entries(conteo)) {
                const n = Number(v ?? 0);
                if (!Number.isInteger(n) || n < 0 || n > 10000000) throw new ErrorEmpaque('Escribe cuántos bultos, cajas y unidades sueltas metiste (números enteros)');
                conteo[nivel] = n;
            }
            const factor = (n) => entrega.find((e) => e.nivel === n)?.unidadesCada || (n === 'UNIDAD' ? 1 : null);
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

        const inicioNuevo = !venta.empaqueIniciadoAt;
        if (inicioNuevo) venta.empaqueIniciadoAt = new Date();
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

        if (inicioNuevo) {
            await Promise.all([
                reg.save({ transaction: t }),
                venta.save({ fields: ['empaqueIniciadoAt'], transaction: t }),
            ]);
        } else {
            await reg.save({ transaction: t });
        }
        await t.commit();

        const ventaIdRef = venta.id;
        const novedadCopy = novedad;
        after(async () => {
            const tareas = [
                emitirRealtime('empaque:cambio', { motivo: novedadCopy ? 'novedad_empaque' : 'avance_empaque', ventaId: ventaIdRef }),
            ];
            if (novedadCopy) {
                tareas.push(
                    notificarCabezas({
                        title: 'Novedad en un empaque ⚠️',
                        body: `Pedido ${novedadCopy.numero}: "${novedadCopy.nombre}" pedido ${novedadCopy.entrega || novedadCopy.pedida + ' und'} (${novedadCopy.pedida} unidades), el empacador reporta ${novedadCopy.cant} unidades. Motivo: ${novedadCopy.motivo}`,
                        url: `/superuser/ventas/${novedadCopy.ventaId}`,
                        tipo: 'Alerta',
                    }).catch((e) => console.error('No se pudo avisar la novedad de empaque:', e?.message))
                );
            }
            await Promise.allSettled(tareas);
        });

        return NextResponse.json({
            success: true,
            estado: reg.estado,
            empaqueIniciadoAt: venta.empaqueIniciadoAt,
            itemActualizado: {
                detalleId: detalle.id,
                estado: reg.estado,
                cantidadEmpacada: Number(reg.cantidadEmpacada),
                bultosEmpacados: reg.bultosEmpacados ?? null,
                cajasEmpacadas: reg.cajasEmpacadas ?? null,
                sueltasEmpacadas: reg.sueltasEmpacadas ?? null,
                nivelVerificado: reg.nivelVerificado || null,
                metodo: reg.metodo || null,
                repartoMarcas: reg.repartoMarcas || null,
                observacion: reg.observacion || null,
                verificadoAt: reg.verificadoAt,
            },
        });
    } catch (error) {
        if (!t.finished) await t.rollback();
        if (error instanceof ErrorEmpaque) return NextResponse.json({ error: error.message, ...error.extra }, { status: error.status });
        console.error('Error verificando el empaque:', error);
        return NextResponse.json({ error: 'Error interno del servidor' }, { status: 500 });
    }
}
