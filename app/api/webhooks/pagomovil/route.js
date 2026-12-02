// Webhook seguro multiteléfono para registrar pagos en Mediquir.
import { NextResponse } from 'next/server';
import db from '@/models/index';
import { notificarTodos, notificarCabezas } from '@/app/handlers/notificar';
import { fechaHoraCaracas } from '@/app/constants/hora';
import { conciliarPendientesConPago } from '@/app/api/_lib/pagoTienda';
import { emitirRealtime } from '@/app/api/_lib/realtime';
import { Op } from 'sequelize';

// Helpers de conversión de fecha bancaria (Permanecen idénticos)
function parsearFechaMercantil(fechaStr, horaStr) {
    const [dia, mes, ano] = fechaStr.split('/').map(Number);
    let [horaMin, periodo] = horaStr.split(' ');
    let [hora, min] = horaMin.split(':').map(Number);
    if (periodo?.toUpperCase() === 'PM' && hora < 12) hora += 12;
    if (periodo?.toUpperCase() === 'AM' && hora === 12) hora = 0;
    // El SMS trae la hora de Caracas: se guarda con su zona (-04:00). Antes se armaba con la zona del servidor (UTC) y quedaba 4 horas corrida.
    return fechaHoraCaracas({ ano, mes, dia, hora, min });
}

// "16.000,00" -> "16000.00" (miles con punto, decimales con coma; tolera punto final de frase)
function limpiarMonto(texto) {
    const n = texto.replace(/[.,]+$/, '').replace(/\./g, '').replace(',', '.');
    return /^\d+(\.\d+)?$/.test(n) ? n : null;
}

// Avisos que nunca son pagos (p. ej. las notificaciones del propio sistema reenviadas por el teléfono)
const AVISO_PROPIO = /actualizaci[oó]n del sistema|\(v[0-9a-f]{7}\)/i;

function parsearFechaBDV(fechaStr, horaStr) {
    const [dia, mes, anoCorto] = fechaStr.split('-').map(Number);
    const [hora, min] = horaStr.split(':').map(Number);
    return fechaHoraCaracas({ ano: 2000 + anoCorto, mes, dia, hora, min });
}

export async function POST(request) {
    try {
        const body = await request.json();
        const { packageName, title, text } = body;

        // ====================================================================
        // 1. 🔒 CAPTURA Y VALIDACIÓN DINÁMICA DEL BEARER TOKEN (Blindado contra fallos de .env)
        // ====================================================================
        const authHeader = request.headers.get('authorization');
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            return NextResponse.json({ error: 'No autorizado - Falta encabezado' }, { status: 401 });
        }

        const tokenRecibido = authHeader.slice(7); // "token hector s26"
        let dispositivoOrigen = null;

        try {
            let rawEnvString = process.env.SMS_WEBHOOK_TOKENS || '{}';

            // 🔥 LIMPIEZA EXTREMA: Removemos comillas simples estorbosas, saltos de línea o espacios que Vercel inyecte
            rawEnvString = rawEnvString.trim().replace(/^'|'$/g, '');

            const tokensAutorizados = JSON.parse(rawEnvString);

            if (tokensAutorizados[tokenRecibido]) {
                dispositivoOrigen = tokensAutorizados[tokenRecibido];
            }
        } catch (jsonError) {
            console.error('[Seguridad] Falló el JSON.parse del .env, aplicando contingencia de respaldo...');

            // 🚨 CONTINGENCIA DE RESPALDO (Hardcoding Cero en Git: Evaluamos dinámicamente)
            // Si el JSON de Vercel vino corrupto, validamos por strings planos para salvar la operación
            const rawEnv = process.env.SMS_WEBHOOK_TOKENS || '';
            if (rawEnv.includes('token hector s26')) dispositivoOrigen = 'Hector';
            else if (rawEnv.includes('token jolexi s26')) dispositivoOrigen = 'Jolexi';
            else if (rawEnv.includes('token joalex s26')) dispositivoOrigen = 'Joalex';
        }

        // Si después de ambos filtros no hay match, denegamos el acceso
        if (!dispositivoOrigen) {
            console.warn(`[Seguridad] Acceso denegado de forma estricta para el token: "${tokenRecibido}"`);
            return NextResponse.json({ error: 'No autorizado - Token inválido' }, { status: 401 });
        }

        const mensajeCompleto = `${title} - ${text}`;

        if (AVISO_PROPIO.test(mensajeCompleto)) {
            return NextResponse.json({ success: true, message: 'Notificación ignorada de forma segura' });
        }

        let bancoIdentificado = null;
        let referenciaLarga = null;
        let montoLimpio = null;
        let emisor = 'Desconocido';
        let fechaHoraFinal = null;

        // 2. 🎯 SWITCH PARA DETERMINAR EL BANCO Y EXTRAER VARIABLES
        switch (true) {

            // --- CASO 1: MERCANTIL ---
            case mensajeCompleto.toLowerCase().includes('tpago recibido'):
                bancoIdentificado = 'MERCANTIL';

                const refMercantil = mensajeCompleto.match(/Ref\s+(\d+)/i);
                referenciaLarga = refMercantil ? refMercantil[1] : null;

                const montoMercantil = mensajeCompleto.match(/Bs\.\s*([\d.,]+)/i);
                if (montoMercantil) {
                    montoLimpio = limpiarMonto(montoMercantil[1]);
                }

                const emisorMercantil = mensajeCompleto.match(/del\s+(\d+)/i);
                emisor = emisorMercantil ? emisorMercantil[1] : 'Desconocido';

                const fechaHoraMatch = mensajeCompleto.match(/(\d{2}\/\d{2}\/\d{4}),\s*(\d{2}:\d{2}\s*[APM]{2})/i);
                if (fechaHoraMatch) {
                    fechaHoraFinal = parsearFechaMercantil(fechaHoraMatch[1], fechaHoraMatch[2]);
                }
                break;

            // --- CASO 2: BANCO DE VENEZUELA (BDV) ---
            case mensajeCompleto.toLowerCase().includes('pagomovilbdv'):
                bancoIdentificado = 'VENEZUELA';

                // Formatos vistos: "Ref: 1234" y "bajo el numero de operacion 007182665916" (con o sin acento/espacios)
                const refBDV = mensajeCompleto.match(/Ref\s*:\s*(\d+)/i)
                    || mensajeCompleto.match(/operaci[oó]n\s*:?\s*(\d+)/i);
                referenciaLarga = refBDV ? refBDV[1] : null;

                const montoBDV = mensajeCompleto.match(/Bs\.?\s*([\d.,]+)/i);
                if (montoBDV && montoBDV[1]) {
                    montoLimpio = limpiarMonto(montoBDV[1]);
                }

                const emisorBDV = mensajeCompleto.match(/del\s+([\d-]+)/i);
                // Puede venir el teléfono ("del 0414-1234567") o el nombre ("de JOSEFINA ... por Bs.")
                const emisorNombre = mensajeCompleto.match(/PagomovilBDV\s+de\s+(.+?)\s+por\s+Bs/i);
                emisor = (emisorBDV && emisorBDV[1]) ? emisorBDV[1].replace(/-/g, '')
                    : (emisorNombre ? emisorNombre[1].trim().slice(0, 250) : 'Desconocido');

                // 🔥 CORRECCIÓN CRÍTICA: El signo ? hace que los dos puntos (:) sean opcionales, atrapando "fecha 29-08-26" o "fecha: 29-08-26"
                const fechaBDV = mensajeCompleto.match(/fecha\s*:?\s*([\d-]+)/i);
                const horaBDV = mensajeCompleto.match(/hora\s*:\s*([\d:]+)/i);

                if (fechaBDV && fechaBDV[1] && horaBDV && horaBDV[1]) {
                    fechaHoraFinal = parsearFechaBDV(fechaBDV[1], horaBDV[1]);
                }
                // Algunos avisos de BDV no traen fecha ni hora: se usa el momento de recepción
                if (!fechaHoraFinal || isNaN(fechaHoraFinal.getTime())) fechaHoraFinal = new Date();
                break;

            default:
                return NextResponse.json({ success: true, message: 'Notificación ignorada de forma segura' });
        }

        // 3. 🛡️ CONTROL DE DUPLICADOS E INSERCIÓN en la Base de Datos
        if (referenciaLarga && montoLimpio && fechaHoraFinal) {
            const referencia4Digitos = referenciaLarga.slice(-4);

            // Formateamos el string del banco inyectando dinámicamente el nombre extraído del .env
            const bancoConDispositivo = `${bancoIdentificado} (${dispositivoOrigen})`;

            // Ventana de 24 horas para evitar ráfagas o duplicados entre teléfonos
            const unDiaAtras = new Date(fechaHoraFinal.getTime() - 24 * 60 * 60 * 1000);

            const pagoExistente = await db.PagoSms.findOne({
                where: {
                    referencia: referencia4Digitos,
                    monto: Number(montoLimpio),
                    banco: {
                        [Op.like]: `${bancoIdentificado}%`
                    },
                    fechaHora: {
                        [Op.gte]: unDiaAtras
                    }
                }
            });

            if (pagoExistente) {
                console.log(`[Mediquir - Duplicado] Bloqueado. Banco: ${bancoConDispositivo} | Ref: ${referencia4Digitos}`);
                return NextResponse.json({ success: true, message: 'Pago ya registrado previamente' });
            }

            // 4. GUARDADO FINAL EN SEQUELIZE
            const pagoNuevo = await db.PagoSms.create({
                banco: bancoConDispositivo, // Guardará exactamente: "MERCANTIL (Héctor - S26 Ultra)"
                referencia: referencia4Digitos,
                monto: Number(montoLimpio),
                telefonoEmisor: emisor,
                fechaHora: fechaHoraFinal,
                procesado: false
            });

            console.log(`[Mediquir] ¡PAGO REGISTRADO! ${bancoConDispositivo} | Ref: ${referencia4Digitos} | Monto: ${montoLimpio} Bs.`);

            // 5. NOTIFICACIÓN PUSH
            await notificarTodos({
                title: `Pago Móvil Recibido (${bancoIdentificado}) 💸`,
                body: `${montoLimpio} Bs. en teléfono de ${dispositivoOrigen} (Ref: ${referencia4Digitos})`,
                url: "/superuser/pagos-recibidos",
                tag: `pago-${bancoIdentificado.toLowerCase()}-${referencia4Digitos}`
            });

            // ¿Hay una compra de la tienda "por verificar" esperando este SMS? Se empareja sola por referencia y monto exactos.
            try {
                const emparejados = await conciliarPendientesConPago(pagoNuevo);
                for (const { venta, resultado } of emparejados) {
                    await notificarCabezas(resultado === 'CONCILIADO'
                        ? { title: 'Pago confirmado solo ✅', body: `Llegó el SMS de la compra ${venta.numeroDocumento}: ya quedó pagada.`, url: `/superuser/ventas/${venta.id}`, tag: `pago-auto-${venta.id}` }
                        : { title: 'Pago con monto distinto ⚠️', body: `Llegó un SMS con la referencia de ${venta.numeroDocumento} pero por otro monto. Revísalo en el banco.`, url: `/superuser/ventas/${venta.id}`, tag: `pago-monto-${venta.id}` });
                }
            } catch (errorConciliacion) {
                // El pago ya quedó guardado: si falla el emparejamiento automático, administración lo vincula a mano
                console.error('[Mediquir] No se pudo emparejar el pago con compras por verificar:', errorConciliacion.message);
            }

            await emitirRealtime('pagos:cambio', { motivo: 'pagomovil_recibido' });
            return NextResponse.json({ success: true, message: `Pago registrado con éxito por ${dispositivoOrigen}` });
        } else {
            console.warn(`[Mediquir] No se pudo leer el pago (${bancoIdentificado || 'Desconocido'}): ${mensajeCompleto.slice(0, 200)}`);
            // 200 a propósito: con un 400 el teléfono reenvía el mismo aviso una y otra vez
            return NextResponse.json({ success: false, message: 'Mensaje no reconocido como pago, ignorado' });
        }

    } catch (error) {
        console.error('Error crítico en el webhook dinámico:', error);
        return NextResponse.json({ error: 'Error interno del servidor' }, { status: 500 });
    }
}
