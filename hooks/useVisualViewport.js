'use client';

import { useEffect } from 'react';

const TIPOS_NO_TEXTO = new Set([
    'checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'file', 'hidden', 'image', 'color',
]);

const esMovil = () =>
    typeof window !== 'undefined' &&
    (window.matchMedia('(pointer: coarse)').matches || window.innerWidth <= 768);

const esEditable = (el) => {
    if (!(el instanceof HTMLElement)) return false;
    if (el.hasAttribute('disabled') || el.hasAttribute('readonly')) return false;
    if (el.isContentEditable) return true;
    const tag = el.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (tag === 'INPUT') {
        const tipo = (el.getAttribute('type') || 'text').toLowerCase();
        return !TIPOS_NO_TEXTO.has(tipo);
    }
    return false;
};

const encontrarScrollable = (el) => {
    let nodo = el?.parentElement;
    while (nodo && nodo !== document.body && nodo !== document.documentElement) {
        const { overflowY } = window.getComputedStyle(nodo);
        if (
            (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') &&
            nodo.scrollHeight > nodo.clientHeight + 4
        ) {
            return nodo;
        }
        nodo = nodo.parentElement;
    }
    return null;
};

// Se usa UNA sola vez (en ClientLayout). Detecta el teclado virtual (iOS Safari, Android Chrome y WebView/PWA),
// publica --vv-height / --vv-top / --vv-kb en <html> con data-teclado y centra en el área visible el campo enfocado.
export default function useVisualViewport() {
    useEffect(() => {
        if (typeof window === 'undefined') return undefined;
        const v = window.visualViewport;
        const root = document.documentElement;

        let baseHeight = Math.max(window.innerHeight, v?.height || 0);
        let lastWidth = window.innerWidth;
        let ultimoFoco = 0;
        let tecladoAbierto = false;
        let timers = [];
        let rafId = 0;

        const limpiarTimers = () => {
            timers.forEach((id) => clearTimeout(id));
            timers = [];
            if (rafId) {
                cancelAnimationFrame(rafId);
                rafId = 0;
            }
        };

        const centrarElemento = (el, behavior = 'smooth') => {
            if (!el || !el.isConnected || document.activeElement !== el || !esMovil()) return;
            const rect = el.getBoundingClientRect();
            if (rect.height === 0) return;

            const vTop = v ? v.offsetTop : 0;
            const vHeight = v ? v.height : window.innerHeight;
            const targetY = vTop + vHeight * 0.45;
            const delta = rect.top + rect.height / 2 - targetY;
            if (Math.abs(delta) < 20) return;

            const scrollable = encontrarScrollable(el);
            if (scrollable) {
                const maxTop = Math.max(0, scrollable.scrollHeight - scrollable.clientHeight);
                const destino = Math.max(0, Math.min(maxTop, scrollable.scrollTop + delta));
                scrollable.scrollTo({ top: destino, behavior });
            } else {
                window.scrollBy({ top: delta, behavior });
            }
        };

        const actualizar = () => {
            const ancho = window.innerWidth;
            const vh = v ? v.height : window.innerHeight;
            const vTop = v ? v.offsetTop : 0;

            if (Math.abs(ancho - lastWidth) > 50) {
                lastWidth = ancho;
                baseHeight = Math.max(window.innerHeight, vh);
            } else if (!esEditable(document.activeElement)) {
                baseHeight = Math.max(baseHeight, window.innerHeight, vh);
            }

            if (baseHeight - vh > 100) {
                tecladoAbierto = true;
                root.setAttribute('data-teclado', '');
                root.style.setProperty('--vv-height', `${vh}px`);
                root.style.setProperty('--vv-top', `${vTop}px`);
                root.style.setProperty('--vv-kb', `${Math.max(0, Math.round(baseHeight - vh))}px`);
            } else {
                tecladoAbierto = false;
                root.removeAttribute('data-teclado');
                root.style.removeProperty('--vv-height');
                root.style.removeProperty('--vv-top');
                root.style.removeProperty('--vv-kb');
            }
        };

        const onViewportResize = () => {
            actualizar();
            if (tecladoAbierto && esEditable(document.activeElement) && Date.now() - ultimoFoco < 1000) {
                if (rafId) cancelAnimationFrame(rafId);
                rafId = requestAnimationFrame(() => {
                    rafId = 0;
                    centrarElemento(document.activeElement, 'smooth');
                });
            }
        };

        const onFocusIn = (e) => {
            const target = e.target;
            if (!esMovil() || !esEditable(target)) return;
            ultimoFoco = Date.now();
            limpiarTimers();
            timers.push(
                setTimeout(() => centrarElemento(target, 'smooth'), 120),
                setTimeout(() => centrarElemento(target, 'smooth'), 350),
            );
        };

        const onFocusOut = () => {
            limpiarTimers();
            timers.push(setTimeout(actualizar, 150));
        };

        actualizar();
        document.addEventListener('focusin', onFocusIn);
        document.addEventListener('focusout', onFocusOut);
        v?.addEventListener('resize', onViewportResize);
        v?.addEventListener('scroll', actualizar);

        return () => {
            limpiarTimers();
            document.removeEventListener('focusin', onFocusIn);
            document.removeEventListener('focusout', onFocusOut);
            v?.removeEventListener('resize', onViewportResize);
            v?.removeEventListener('scroll', actualizar);
            root.removeAttribute('data-teclado');
            root.style.removeProperty('--vv-height');
            root.style.removeProperty('--vv-top');
            root.style.removeProperty('--vv-kb');
        };
    }, []);
}
