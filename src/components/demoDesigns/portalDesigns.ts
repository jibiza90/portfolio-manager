import { useCallback, useSyncExternalStore } from 'react';

// Diseño del area de cliente que solo se prueba en demo1: "Luz" (el nuevo) o el actual. Lo elegido se recuerda
// solo en este navegador (localStorage), nunca en Firebase. Para cualquier otro cliente siempre es 'actual'.

export type PortalDesignId = 'actual' | 'luz';

const STORAGE_KEY = 'jigsa-demo-design';
const CHANGE_EVENT = 'jigsa-demo-design-change';
const isDesignId = (value: unknown): value is PortalDesignId => value === 'actual' || value === 'luz';
// Si el navegador no deja guardar, lo elegido se recuerda mientras la pagina siga abierta.
let unsavedDesign: PortalDesignId | null = null;

const readPortalDesign = (): PortalDesignId => {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (isDesignId(stored)) return stored;
  } catch {
    // sin almacenamiento
  }
  return unsavedDesign ?? 'luz';
};

export const savePortalDesign = (id: PortalDesignId) => {
  unsavedDesign = id;
  try {
    window.localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // Sin almacenamiento: solo dura mientras la pagina este abierta.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
};

// Si enabled es false (cualquier cliente que no sea demo1) devuelve siempre 'actual' sin leer nada.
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
