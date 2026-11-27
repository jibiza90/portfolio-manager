export interface ClientProfile {
  id: string;
  name: string;
}

const STORAGE_KEY = 'portfolio-clients';
const DELETED_STORAGE_KEY = 'portfolio-deleted-clients';
export const DEMO_CLIENT_ID = 'client-001';
const LEGACY_DEMO_CLIENT_ID = 'client-demo';

// Cliente 001 funciona como demo visible, pero queda fuera de todos los totales reales.
export const isDemoClient = (clientId: string) =>
  clientId === DEMO_CLIENT_ID || clientId === LEGACY_DEMO_CLIENT_ID;

// Demostracion /invitado: cliente ficticio que nunca existe en la cartera ni en la base de datos.
export const GUEST_CLIENT_ID = 'invitado';

// Novedades del informe (tablas por año, justificantes, informacion fiscal, pantalla completa, globo de novedades,
// rentabilidad total sobre todo lo aportado...). Se probaron en demo1 y desde el 31/10/2026 las ven todos los clientes.
// Si hubiera que quitarselas a alguien, se hace aqui.
export const hasNewReportFeatures = (_clientId: string) => true;

// Area de cliente en catalan: cada cliente elige su idioma al entrar. Se probo en demo1 y desde el 10/11/2026
// lo tienen todos los clientes (la demostracion /invitado va aparte y sigue en castellano).
export const hasLanguageChoice = (clientId: string) => clientId !== GUEST_CLIENT_ID;

// Inversiones especiales en el informe del cliente. Se probaron en demo1 y desde el 27/11/2026 las tienen todos:
// cada cliente solo ve las inversiones en las que participa (sin ninguna, no le sale la pestaña).
export const hasSpecialInvestments = (clientId: string) => clientId !== GUEST_CLIENT_ID;

// Clientes especiales que la comprobacion antes de publicar no revisa (llevan su propio calculo).
export const PUBLICATION_CHECK_EXCLUDED_CLIENT_IDS = new Set(['client-012']);

// Clientes que cuentan en el total de la cartera pero no para calcular la participacion del resto.
const PARTICIPATION_EXCLUDED_CLIENT_IDS = new Set(['client-003']);
export const isExcludedFromParticipation = (clientId: string) => PARTICIPATION_EXCLUDED_CLIENT_IDS.has(clientId);

const numberedClients = Array.from({ length: 100 }, (_, index) => {
  const padded = String(index + 1).padStart(3, '0');
  return {
    id: `client-${padded}`,
    name: `Cliente ${padded}`
  };
});

const defaultClients: ClientProfile[] = [
  ...numberedClients,
  { id: LEGACY_DEMO_CLIENT_ID, name: 'Cliente Demo' }
];

const loadDeletedClientIds = (): string[] => {
  if (typeof window === 'undefined') return [];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(DELETED_STORAGE_KEY) ?? '[]') as unknown;
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
};

const persistDeletedClientIds = (clientIds: string[]) => {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(DELETED_STORAGE_KEY, JSON.stringify([...new Set(clientIds)]));
};

const mergeWithDefaultClients = (clients: ClientProfile[], deletedClientIds: string[]) => {
  const deleted = new Set(deletedClientIds);
  const merged = new Map<string, ClientProfile>();
  defaultClients.forEach((client) => {
    if (!deleted.has(client.id)) merged.set(client.id, client);
  });
  clients.forEach((client) => {
    if (!deleted.has(client.id)) merged.set(client.id, client);
  });
  const ordered = Array.from(merged.values()).filter((client) => client.id !== LEGACY_DEMO_CLIENT_ID);
  const demoClient = merged.get(LEGACY_DEMO_CLIENT_ID);
  return demoClient ? [...ordered, demoClient] : ordered;
};

const loadClients = (): ClientProfile[] => {
  if (typeof window === 'undefined') return defaultClients;

  try {
    const deletedClientIds = loadDeletedClientIds();
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return mergeWithDefaultClients([], deletedClientIds);
    const parsed = JSON.parse(raw) as ClientProfile[];
    if (!Array.isArray(parsed)) return mergeWithDefaultClients([], deletedClientIds);
    const valid = parsed.filter((c) => typeof c?.id === 'string' && typeof c?.name === 'string');
    const merged = mergeWithDefaultClients(valid, deletedClientIds);
    if (merged.length !== valid.length) persistClients(merged);
    return merged;
  } catch {
    return mergeWithDefaultClients([], loadDeletedClientIds());
  }
};

const persistClients = (clients: ClientProfile[]) => {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(clients));
};

export const CLIENTS: ClientProfile[] = loadClients();

export const addClientProfile = (name?: string): ClientProfile => {
  const deletedClientIds = loadDeletedClientIds();
  const maxIdx = [...CLIENTS.map((client) => client.id), ...deletedClientIds].reduce((max, clientId) => {
    const match = clientId.match(/client-(\d+)/);
    const idx = match ? Number.parseInt(match[1], 10) : 0;
    return Number.isFinite(idx) ? Math.max(max, idx) : max;
  }, 0);

  const next = maxIdx + 1;
  const id = `client-${String(next).padStart(3, '0')}`;
  const fallbackName = `Cliente ${String(next).padStart(3, '0')}`;
  const trimmed = name?.trim();
  const profile: ClientProfile = { id, name: trimmed ? trimmed : fallbackName };

  CLIENTS.push(profile);
  persistClients(CLIENTS);
  return profile;
};

export const removeClientProfile = (clientId: string): boolean => {
  if (isDemoClient(clientId)) return false;
  const idx = CLIENTS.findIndex((c) => c.id === clientId);
  if (idx < 0) return false;
  CLIENTS.splice(idx, 1);
  persistDeletedClientIds([...loadDeletedClientIds(), clientId]);
  persistClients(CLIENTS);
  return true;
};
