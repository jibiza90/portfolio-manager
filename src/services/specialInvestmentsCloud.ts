import { useCallback, useEffect, useState } from 'react';
import {
  EMPTY_SPECIAL_STATE,
  sanitizeSpecialState,
  toFirestoreSpecialState,
  type SpecialInvestmentsState
} from '../utils/specialInvestments';
import { db } from './firebaseApp';

// Inversiones especiales del admin. Van en la coleccion `portfolio`, que solo puede leer y escribir el admin.
// Es un documento aparte: no toca los datos de los clientes. Al cliente le llega con "Publicar actualizaciones".
export const SPECIAL_INVESTMENTS_DOC_PATH = 'portfolio/special-investments';

// Aplica un cambio sobre la ultima version guardada (si hay otra pestaña abierta, no se pisan).
export const updateSpecialInvestments = async (change: (current: SpecialInvestmentsState) => SpecialInvestmentsState) => {
  const ref = db.doc(SPECIAL_INVESTMENTS_DOC_PATH);
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const current = snapshot.exists ? sanitizeSpecialState(snapshot.data()) : EMPTY_SPECIAL_STATE;
    transaction.set(ref, { ...toFirestoreSpecialState(change(current)), updatedAt: Date.now() });
  });
};

export const fetchSpecialInvestments = async (): Promise<SpecialInvestmentsState> => {
  const snapshot = await db.doc(SPECIAL_INVESTMENTS_DOC_PATH).get();
  return snapshot.exists ? sanitizeSpecialState(snapshot.data()) : EMPTY_SPECIAL_STATE;
};

export const useSpecialInvestments = (enabled: boolean) => {
  const [state, setState] = useState<SpecialInvestmentsState>(EMPTY_SPECIAL_STATE);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) return undefined;
    return db.doc(SPECIAL_INVESTMENTS_DOC_PATH).onSnapshot(
      (snapshot) => {
        setState(snapshot.exists ? sanitizeSpecialState(snapshot.data()) : EMPTY_SPECIAL_STATE);
        setLoaded(true);
        setError(null);
      },
      () => setError('No se pudieron cargar las inversiones especiales.')
    );
  }, [enabled]);

  const update = useCallback(async (change: (current: SpecialInvestmentsState) => SpecialInvestmentsState) => {
    try {
      await updateSpecialInvestments(change);
      setError(null);
    } catch (cause) {
      console.error('No se pudieron guardar las inversiones especiales', cause);
      setError('No se pudo guardar. Inténtalo de nuevo.');
      throw cause;
    }
  }, []);

  return { state, loaded, error, update };
};
