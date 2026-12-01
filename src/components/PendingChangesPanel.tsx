import React, { useState } from 'react';
import type { ClientPendingChanges } from '../utils/publicationDiff';

// Desplegable "Ver qué cambia" de la barra de publicar: lista, cliente por cliente, lo que vera distinto
// si se publica ahora. Solo lee; no publica nada.

interface Props {
  load: () => Promise<ClientPendingChanges[]>;
  nameOf: (clientId: string) => string;
  // Mensaje cuando ningun cliente vera nada distinto (p. ej. solo hay una mejora interna de la web).
  emptyText: string;
}

export const PendingChangesPanel: React.FC<Props> = ({ load, nameOf, emptyText }) => {
  const [open, setOpen] = useState(false);
  const [changes, setChanges] = useState<ClientPendingChanges[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = async () => {
    setChanges(null);
    setError(null);
    try {
      setChanges(await load());
    } catch (loadError) {
      console.error('No se pudieron calcular los cambios pendientes', loadError);
      setError('No se han podido calcular los cambios. No se ha publicado nada.');
    }
  };

  const toggle = () => {
    const nextOpen = !open;
    setOpen(nextOpen);
    if (nextOpen) void refresh();
  };

  const sorted = changes ? [...changes].sort((left, right) => nameOf(left.clientId).localeCompare(nameOf(right.clientId), 'es')) : [];

  return (
    <div className="pending-changes">
      <button type="button" className="pending-changes-toggle" aria-expanded={open} onClick={toggle}>
        {open ? 'Ocultar los cambios' : 'Ver qué cambia para cada cliente'}
      </button>
      {open ? (
        <div className="pending-changes-body" role="region" aria-label="Cambios pendientes de publicar">
          {error ? <p className="pending-changes-note is-error" role="alert">{error}</p> : null}
          {!changes && !error ? <p className="pending-changes-note" role="status">Calculando lo que cambiará…</p> : null}
          {changes && changes.length === 0 ? <p className="pending-changes-note">{emptyText}</p> : null}
          {changes && changes.length > 0 ? (
            <>
              <p className="pending-changes-note">
                {changes.length === 1 ? '1 cliente verá cambios' : `${changes.length} clientes verán cambios`} al publicar:
              </p>
              <ul className="pending-changes-list">
                {sorted.map((item) => (
                  <li key={item.clientId}>
                    <strong>{nameOf(item.clientId)}</strong>
                    <ul>
                      {item.lines.map((line, index) => <li key={index}>{line}</li>)}
                    </ul>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
