// Agencias de envíos y rutas habituales con las que trabaja Mediquir
export const AGENCIAS_ENVIO = [
    'Transporte Chacón',
    'Transumica',
    'Transporte Carrillo',
    'Transporte Sígueme',
    'Chofer de Maracaibo',
    'Chofer de Coro',
    'Chofer de Cabimas',
    'Sr. Alexis',
    'Zoom',
    'Transporte propio',
];

export const AGENCIAS_ENVIO_CON_OTRA = [
    ...AGENCIAS_ENVIO,
    'Otra agencia / chofer',
];

// Clave canónica insensible a mayúsculas, acentos, puntos y espacios extra
export function claveAgencia(valor) {
    return String(valor ?? '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[.,/]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

const OFICIAL_POR_CLAVE = new Map(AGENCIAS_ENVIO.map((a) => [claveAgencia(a), a]));

const ALIAS_AGENCIAS = [
    [/\b(maracaibo|mcbo|mbo)\b/, 'Chofer de Maracaibo'],
    [/\bcoro\b/, 'Chofer de Coro'],
    [/\bcabimas\b/, 'Chofer de Cabimas'],
    [/\b(alexis|ventura)\b/, 'Sr. Alexis'],
    [/\b(sigueme|sigame)\b/, 'Transporte Sígueme'],
    [/\bchacon\b/, 'Transporte Chacón'],
    [/\bcarrillo\b/, 'Transporte Carrillo'],
    [/\btransumica\b/, 'Transumica'],
    [/\bzoom\b/, 'Zoom'],
    [/\b(transporte\s+propio|propio)\b/, 'Transporte propio'],
];

function normalizarSegmento(segmento) {
    const limpio = String(segmento ?? '').trim().replace(/\s+/g, ' ').slice(0, 120);
    if (!limpio) return '';
    const clave = claveAgencia(limpio);
    if (OFICIAL_POR_CLAVE.has(clave)) return OFICIAL_POR_CLAVE.get(clave);
    for (const [regex, oficial] of ALIAS_AGENCIAS) {
        if (regex.test(clave)) return oficial;
    }
    return limpio;
}

// Unifica variantes parecidas (ej. "Chofer De Mcbo", "CHOFER MARACAIBO" -> "Chofer de Maracaibo")
export function normalizarAgenciaEnvio(valor) {
    const raw = String(valor ?? '').trim().replace(/\s+/g, ' ');
    if (!raw) return '';
    if (raw.includes(' + ')) {
        const vistos = new Set();
        const salida = [];
        for (const parte of raw.split(/\s+\+\s+/)) {
            const norm = normalizarSegmento(parte);
            if (!norm) continue;
            const c = claveAgencia(norm);
            if (!vistos.has(c)) {
                vistos.add(c);
                salida.push(norm);
            }
        }
        return salida.join(' + ').slice(0, 120);
    }
    return normalizarSegmento(raw);
}
