import { createContext } from 'react';

// Lo que el marco del area de cliente (demo1, diseño Luz) presta al contenido: los botones de documentos
// y si la visita guiada esta abierta. Fuera de ese marco vale null y no cambia nada.
export interface PortalShellActions {
  pdf: { disabled: boolean; busy: boolean; title?: string; onDownload: () => void };
  fiscal: { show: boolean; onOpen: () => void };
  touring: boolean;
}

export const PortalShellContext = createContext<PortalShellActions | null>(null);
