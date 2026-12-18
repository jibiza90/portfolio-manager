import { useEffect, useRef, useState } from 'react';
import type { PortalDesignId } from './portalDesigns';

// Estilos (y letras) de cada diseño: se cargan solo cuando demo1 elige ese diseño.
type StyledDesign = Exclude<PortalDesignId, 'actual'>;
const STYLE_LOADERS: Record<StyledDesign, () => Promise<unknown>> = {
  mejorado: () => import('./designs/mejorado/mejorado.css'),
  ginebra: () => import('./designs/ginebra/ginebra.css'),
  editorial: () => import('./designs/editorial/editorial.css'),
  club: () => import('./designs/club/club.css'),
  libre: () => import('./designs/libre/libre.css')
};
const loadedStyles = new Set<PortalDesignId>();

export const useDesignStyles = (design: PortalDesignId) => {
  const [ready, setReady] = useState(() => design === 'actual' || loadedStyles.has(design));
  useEffect(() => {
    if (design === 'actual' || loadedStyles.has(design)) {
      setReady(true);
      return undefined;
    }
    let active = true;
    setReady(false);
    void STYLE_LOADERS[design]()
      .catch(() => undefined)
      .then(() => {
        loadedStyles.add(design);
        if (active) setReady(true);
      });
    return () => {
      active = false;
    };
  }, [design]);
  return ready;
};

// Marca el diseño en <html> mientras esta abierto, para dar estilo a las ventanas y globos que salen fuera
// del contenido (justificantes, globos de ayuda...). Se quita al cerrar.
const documentDesignUsers = new Map<string, number>();
export const useDocumentDesign = (design: PortalDesignId) => {
  useEffect(() => {
    if (design === 'actual') return undefined;
    const root = document.documentElement;
    documentDesignUsers.set(design, (documentDesignUsers.get(design) ?? 0) + 1);
    root.setAttribute('data-cpd', design);
    return () => {
      const remaining = (documentDesignUsers.get(design) ?? 1) - 1;
      if (remaining <= 0) documentDesignUsers.delete(design);
      else documentDesignUsers.set(design, remaining);
      if (root.getAttribute('data-cpd') === design && remaining <= 0) {
        const other = [...documentDesignUsers.keys()][0];
        if (other) root.setAttribute('data-cpd', other);
        else root.removeAttribute('data-cpd');
      }
    };
  }, [design]);
};

export const prefersReducedMotion = () =>
  typeof window !== 'undefined' && (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);

// Numero que aparece poco a poco (una sola vez). Al terminar muestra exactamente el valor final.
export const useCountUp = (target: number, durationMs = 1500) => {
  const [value, setValue] = useState(() => (prefersReducedMotion() ? target : 0));
  const fromRef = useRef(value);
  useEffect(() => {
    if (prefersReducedMotion() || !Number.isFinite(target)) {
      setValue(target);
      fromRef.current = target;
      return undefined;
    }
    const from = fromRef.current;
    const startedAt = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / durationMs);
      const eased = 1 - Math.pow(1 - progress, 4);
      const next = progress >= 1 ? target : from + (target - from) * eased;
      setValue(next);
      fromRef.current = next;
      if (progress < 1) frame = window.requestAnimationFrame(step);
    };
    frame = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(frame);
  }, [target, durationMs]);
  return value;
};

// Iniciales del titular para el monograma (solo presentacion).
export const getInitials = (name: string, fallback: string) => {
  const words = (name || '').trim().split(/\s+/).filter((word) => /^[\p{L}]/u.test(word));
  if (words.length >= 2) return `${words[0][0]}${words[words.length - 1][0]}`.toUpperCase();
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (fallback || '').replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2).toUpperCase();
};
