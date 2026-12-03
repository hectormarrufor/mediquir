'use client';

import { useEffect } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import {
    desregistrarOverlay,
    instalarGestorPopstate,
    registrarOverlay,
    registrarRuta,
} from '@/app/helpers/navegacionAtras';

const SELECTOR_DIALOGO = 'section[role="dialog"][aria-modal="true"].mantine-Modal-content, section[role="dialog"][aria-modal="true"].mantine-Drawer-content';

function esDialogoVisible(el) {
    if (!el || !el.isConnected) return false;
    if (el.closest('[data-atras-gestionado="true"]')) return false;
    const styleAttr = el.getAttribute('style') || '';
    if (/display\s*:\s*none/i.test(styleAttr)) return false;
    if (typeof window !== 'undefined') {
        const cs = window.getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    }
    return true;
}

function cerrarDialogoMantine(el) {
    if (!el || !el.isConnected) return;
    const root = el.closest('.mantine-Modal-root, .mantine-Drawer-root');
    const closeBtn = root?.querySelector('.mantine-Modal-close, .mantine-Drawer-close');
    if (closeBtn instanceof HTMLElement) {
        closeBtn.click();
        return;
    }
    const overlay = root?.querySelector('.mantine-Modal-overlay, .mantine-Drawer-overlay');
    if (overlay instanceof HTMLElement) {
        overlay.click();
        return;
    }
    // Solo usar Escape si no hay otros diálogos abiertos que puedan cerrarse a la vez
    const abiertos = Array.from(document.querySelectorAll(SELECTOR_DIALOGO)).filter(esDialogoVisible);
    if (abiertos.length <= 1 && document.body) {
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
    }
}

export default function GestorAtras() {
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const search = searchParams?.toString() || '';

    useEffect(() => {
        registrarRuta(pathname, search);
    }, [pathname, search]);

    useEffect(() => {
        if (typeof window === 'undefined' || typeof document === 'undefined') return undefined;

        const desinstalarPopstate = instalarGestorPopstate();
        const activos = new Map(); // HTMLElement -> overlayId

        const sincronizar = () => {
            const visibles = new Set(Array.from(document.querySelectorAll(SELECTOR_DIALOGO)).filter(esDialogoVisible));

            for (const [el, id] of activos.entries()) {
                if (!visibles.has(el)) {
                    activos.delete(el);
                    desregistrarOverlay(id);
                }
            }

            for (const el of visibles) {
                if (!activos.has(el)) {
                    const id = registrarOverlay(() => cerrarDialogoMantine(el));
                    if (id) activos.set(el, id);
                }
            }
        };

        sincronizar();
        const observer = new MutationObserver(sincronizar);
        observer.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['style', 'data-atras-gestionado'],
        });

        return () => {
            observer.disconnect();
            for (const id of activos.values()) {
                desregistrarOverlay(id);
            }
            activos.clear();
            desinstalarPopstate();
        };
    }, []);

    return null;
}
