import { useCallback, useSyncExternalStore } from 'react';

// Diseños del area de cliente que solo se prueban en demo1. El elegido se recuerda solo en este navegador
// (localStorage): nunca se guarda en Firebase. Para cualquier otro cliente siempre es 'actual'.

export type PortalDesignId = 'actual' | 'mejorado' | 'ginebra' | 'editorial' | 'club' | 'libre';

export interface PortalDesignOption {
  id: PortalDesignId;
  number: string;
  name: string;
  byClaude: boolean;
  swatches: string[];
}

export const PORTAL_DESIGNS: PortalDesignOption[] = [
  { id: 'actual', number: '', name: 'Actual', byClaude: false, swatches: ['#0b2a36', '#0f6d7a', '#eef5f6'] },
  { id: 'mejorado', number: 'Diseño 1', name: 'Actual mejorado', byClaude: true, swatches: ['#082530', '#0f6d74', '#f3f7f7'] },
  { id: 'ginebra', number: 'Diseño 2', name: 'Ginebra', byClaude: true, swatches: ['#101b2d', '#a88b57', '#f8f5ee'] },
  { id: 'editorial', number: 'Diseño 3', name: 'Editorial', byClaude: true, swatches: ['#000000', '#8a8a8a', '#ffffff'] },
  { id: 'club', number: 'Diseño 4', name: 'Club inglés', byClaude: true, swatches: ['#1f3b2d', '#a7843e', '#f3ecdf'] },
  { id: 'libre', number: 'Diseño 5', name: 'Libre', byClaude: true, swatches: ['#14233a', '#2a5a8c', '#f5f6f4'] }
];

const STORAGE_KEY = 'jigsa-demo-portal-design';
const CHANGE_EVENT = 'jigsa-demo-portal-design-change';
const isDesignId = (value: unknown): value is PortalDesignId => PORTAL_DESIGNS.some((design) => design.id === value);
// Si el navegador no deja guardar, el diseño elegido se recuerda mientras la pagina siga abierta.
let unsavedDesign: PortalDesignId | null = null;

export const readPortalDesign = (): PortalDesignId => {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (isDesignId(stored)) return stored;
  } catch {
    // sin almacenamiento
  }
  return unsavedDesign ?? 'actual';
};

export const savePortalDesign = (id: PortalDesignId) => {
  unsavedDesign = id;
  try {
    window.localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // Sin almacenamiento: el diseño solo dura mientras la pagina este abierta.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
};

// Diseño elegido. Si enabled es false (cualquier cliente que no sea demo1) devuelve siempre 'actual' sin leer nada.
export const usePortalDesign = (enabled: boolean): PortalDesignId => {
  const subscribe = useCallback((onChange: () => void) => {
    if (!enabled) return () => undefined;
    window.addEventListener(CHANGE_EVENT, onChange);
    window.addEventListener('storage', onChange);
    return () => {
      window.removeEventListener(CHANGE_EVENT, onChange);
      window.removeEventListener('storage', onChange);
    };
  }, [enabled]);
  const getSnapshot = useCallback(() => (enabled ? readPortalDesign() : 'actual'), [enabled]);
  return useSyncExternalStore(subscribe, getSnapshot, () => 'actual' as PortalDesignId);
};
