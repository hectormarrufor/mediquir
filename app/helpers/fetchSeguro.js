// Helper para llamadas fetch con timeout y cancelación compatible con React Query (signal).
// Evita peticiones colgadas indefinidamente cuando cambia la red o un endpoint tarda demasiado.

export async function fetchConTimeout(url, { timeoutMs = 15000, signal: externalSignal, ...opciones } = {}) {
    const ctrl = new AbortController();
    let vencioTimeout = false;

    const abortarPorExterno = () => ctrl.abort(externalSignal?.reason);
    if (externalSignal) {
        if (externalSignal.aborted) {
            ctrl.abort(externalSignal.reason);
        } else {
            externalSignal.addEventListener('abort', abortarPorExterno, { once: true });
        }
    }

    const timer = timeoutMs > 0
        ? setTimeout(() => {
            vencioTimeout = true;
            ctrl.abort();
        }, timeoutMs)
        : null;

    try {
        return await fetch(url, { ...opciones, signal: ctrl.signal });
    } catch (err) {
        if (vencioTimeout) {
            const timeoutErr = new Error('La consulta tardó demasiado. Intenta nuevamente.');
            timeoutErr.code = 'ETIMEDOUT';
            throw timeoutErr;
        }
        throw err;
    } finally {
        if (timer) clearTimeout(timer);
        if (externalSignal) externalSignal.removeEventListener('abort', abortarPorExterno);
    }
}

export async function fetchJson(url, opciones = {}) {
    const res = await fetchConTimeout(url, opciones);
    const cuerpo = await res.json().catch(() => ({}));
    if (!res.ok) {
        const err = new Error(cuerpo?.error || cuerpo?.message || 'No se pudo completar la operación');
        err.status = res.status;
        err.data = cuerpo;
        throw err;
    }
    return cuerpo;
}
