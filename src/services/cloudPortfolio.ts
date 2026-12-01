import { Movement, MonthlyHistoryEntry, PersistedState, PortfolioSnapshot } from '../types';
import { hasSpecialInvestments, isDemoClient } from '../constants/clients';
import { auth, db, firebase, firebaseConfig, functions } from './firebaseApp';
import { buildClientReportData, getLastClosedMonth, toClientReportPayload, type ClientContactInfo } from '../utils/clientReport';
import { getDominantMonthlyReturn } from '../utils/monthlyHistory';
import {
  getInitialClientPosition,
  hasClosedClientPeriod
} from '../utils/initialClientPosition';
import { buildPendingCashMovements } from '../utils/pendingCashMovements';
import { StaleWriteConflictError } from './writeConflict';
import {
  buildClientSpecialInvestments,
  buildSpecialOnlyWrites,
  EMPTY_SPECIAL_STATE,
  sanitizeClientSpecialInvestments,
  type ClientSpecialInvestment,
  type SpecialInvestmentsState
} from '../utils/specialInvestments';
import type { PublishedOverviewLike } from '../utils/publicationDiff';

const DOC_PATH = 'portfolio/state';
const PUBLICATION_DOC_PATH = 'portfolio/client-publication';
const CLIENT_OVERVIEW_COLLECTION = 'portfolio_client_overviews';
const CONTACTS_STORAGE_KEY = 'portfolio-contacts';
const GENERAL_REFERENCE_CLIENT_ID = 'client-004';
// 5: beneficio de los meses con retirada corregido (hay que volver a publicar para que lo vean los clientes).
export const CLIENT_PUBLICATION_PAYLOAD_VERSION = 5;
export const INITIAL_CLIENT_PUBLICATION_MODE = 'initial-provisional';

export interface GeneralReferenceMonth {
  month: string;
  returnPct: number;
}

const emptyPersisted: PersistedState = { finalByDay: {}, movementsByClient: {}, monthlyHistoryByClient: {} };

const sanitizePersistedState = (data?: Partial<PersistedState> | null): PersistedState => ({
  finalByDay: data?.finalByDay ?? {},
  movementsByClient: data?.movementsByClient ?? {},
  monthlyHistoryByClient: data?.monthlyHistoryByClient ?? {},
  revision: data?.revision,
  updatedAt: data?.updatedAt
});

const readLocalContacts = (): Record<string, ClientContactInfo> => {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(CONTACTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, ClientContactInfo>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

const contactFullName = (contact?: ClientContactInfo) =>
  `${contact?.name ?? ''} ${contact?.surname ?? ''}`.trim();

const isMeaningfulDisplayName = (value?: string) => {
  const clean = value?.trim() ?? '';
  return clean.length > 0 && !/^cliente\s+\d+$/i.test(clean) && !/^client-\d+$/i.test(clean);
};

const buildGeneralReferenceMonthly = (
  clients: Array<{ id: string }>,
  monthlyHistoryByClient: Record<string, Record<string, MonthlyHistoryEntry>>
): GeneralReferenceMonth[] => {
  const realClientIds = clients.filter((client) => !isDemoClient(client.id)).map((client) => client.id);
  const months = new Set(
    realClientIds.flatMap((clientId) => Object.keys(monthlyHistoryByClient[clientId] ?? {}))
  );

  return [...months]
    .sort()
    .map((month) => ({
      month,
      returnPct: getDominantMonthlyReturn(
        realClientIds.map((clientId) => monthlyHistoryByClient[clientId]?.[month]?.returnPct)
      )
    }))
    .filter((item): item is GeneralReferenceMonth => item.returnPct !== undefined);
};

// Aportaciones y retiradas de cada dia, sacadas de las filas del cliente.
const movementsFromRows = (rows: PortfolioSnapshot['clientRowsById'][string]): Record<string, Movement> =>
  Object.fromEntries(rows
    .filter((row) => (row.increment ?? 0) > 0 || (row.decrement ?? 0) > 0)
    .map((row) => [row.iso, { increment: row.increment, decrement: row.decrement }]));

const buildClientOverview = (
  snapshot: PortfolioSnapshot,
  clientId: string,
  clientName: string,
  monthlyHistory: Record<string, MonthlyHistoryEntry>,
  contact?: ClientContactInfo,
  generalReferenceMonthly?: GeneralReferenceMonth[],
  specialInvestments?: ClientSpecialInvestment[],
  closedThrough?: string
) => {
  const localContact = contact ?? readLocalContacts()[clientId];
  const displayName = contactFullName(localContact) || clientName;
  const report = buildClientReportData(
    clientId,
    'all',
    localContact ? { [clientId]: localContact } : {},
    snapshot,
    { [clientId]: monthlyHistory },
    displayName,
    closedThrough
  );

  return {
    clientId,
    clientName: report?.name ?? displayName,
    report: report ? toClientReportPayload(report) : null,
    showContributionJourney: localContact?.showContributionJourney === true,
    ...(generalReferenceMonthly?.length ? { generalReferenceMonthly } : {}),
    // Inversiones especiales del cliente (sin % de comision ni rentabilidad). Lista vacia si no tiene.
    specialInvestments: specialInvestments ?? [],
    updatedAt: Date.now()
  };
};

export const fetchPortfolioState = async (): Promise<PersistedState> => {
  const doc = await db.doc(DOC_PATH).get();
  if (!doc.exists) return emptyPersisted;
  return sanitizePersistedState(doc.data() as Partial<PersistedState>);
};

export const savePortfolioState = async (
  state: PersistedState,
  expectedRevision?: string | null
) => {
  const docRef = db.doc(DOC_PATH);
  await db.runTransaction(async (transaction) => {
    const current = await transaction.get(docRef);
    const currentRevision = current.exists
      ? String((current.data() as Partial<PersistedState>).revision ?? '')
      : null;

    if (expectedRevision !== undefined && currentRevision !== expectedRevision) {
      throw new StaleWriteConflictError('La cartera ha cambiado en otra pestaña o dispositivo.');
    }

    // Overwrite the state document so deleted nested fields are really removed in Firestore.
    transaction.set(docRef, state);
  });
};

export interface ClientPublicationState {
  revision: string;
  contactsRevision: string;
  publishedAt: number;
  publishedBy?: string;
  payloadVersion?: number;
  // Version de las inversiones especiales publicada ('' si no hay ninguna).
  specialRevision?: string;
}

export const fetchClientContributionJourneyVisibility = async (clientId: string): Promise<boolean | null> => {
  const doc = await db.collection(CLIENT_OVERVIEW_COLLECTION).doc(clientId).get();
  if (!doc.exists) return null;
  const value = doc.data()?.showContributionJourney;
  return typeof value === 'boolean' ? value : null;
};

export const setClientContributionJourneyVisibility = async (
  clientId: string,
  enabled: boolean
) => {
  await db.collection(CLIENT_OVERVIEW_COLLECTION).doc(clientId).set({
    showContributionJourney: enabled,
    uiSettingsUpdatedAt: Date.now()
  }, { merge: true });
};

// Lo publicado la ultima vez para cada cliente (para la comprobacion antes de publicar). Solo lee.
export const fetchPublishedReports = async (): Promise<Record<string, Record<string, unknown> | null>> => {
  const snapshot = await db.collection(CLIENT_OVERVIEW_COLLECTION).get();
  return Object.fromEntries(snapshot.docs.map((doc) => [doc.id, (doc.data().report as Record<string, unknown> | null | undefined) ?? null]));
};

// "Ver qué cambia": lo que ve hoy cada cliente (nombre, informe y operaciones puntuales). Solo lee.
export const fetchPublishedOverviews = async (): Promise<Record<string, PublishedOverviewLike>> => {
  const snapshot = await db.collection(CLIENT_OVERVIEW_COLLECTION).get();
  return Object.fromEntries(snapshot.docs.map((doc) => {
    const data = doc.data();
    return [doc.id, {
      clientName: typeof data.clientName === 'string' ? data.clientName : undefined,
      report: (data.report as PublishedOverviewLike['report']) ?? null,
      specialInvestments: sanitizeClientSpecialInvestments(data.specialInvestments)
    }];
  }));
};

// Lo que vera cada cliente si se publica ahora: se monta igual que al publicar, pero no se guarda nada.
export const buildPendingOverviews = (
  snapshot: PortfolioSnapshot,
  clients: Array<{ id: string; name: string }>,
  monthlyHistoryByClient: Record<string, Record<string, MonthlyHistoryEntry>>,
  contacts: Record<string, ClientContactInfo>,
  specialState: SpecialInvestmentsState,
  published: Record<string, PublishedOverviewLike>
): Record<string, PublishedOverviewLike> =>
  Object.fromEntries(clients.map((client) => {
    const previousName = published[client.id]?.clientName?.trim();
    const displayName = contactFullName(contacts[client.id]) ||
      (isMeaningfulDisplayName(previousName) ? previousName : '') ||
      client.name;
    const overview = buildClientOverview(
      snapshot,
      client.id,
      displayName ?? client.name,
      monthlyHistoryByClient[client.id] ?? {},
      { ...(contacts[client.id] ?? {}) },
      undefined,
      hasSpecialInvestments(client.id) ? buildClientSpecialInvestments(specialState, client.id) : [],
      getLastClosedMonth(monthlyHistoryByClient)
    );
    return [client.id, { clientName: overview.clientName, report: overview.report, specialInvestments: overview.specialInvestments }];
  }));

export const fetchClientPublicationState = async (): Promise<ClientPublicationState | null> => {
  const doc = await db.doc(PUBLICATION_DOC_PATH).get();
  if (!doc.exists) return null;
  const data = doc.data() as Partial<ClientPublicationState>;
  if (!data.revision || !data.contactsRevision || !data.publishedAt) return null;
  return {
    revision: data.revision,
    contactsRevision: data.contactsRevision,
    publishedAt: data.publishedAt,
    publishedBy: data.publishedBy,
    payloadVersion: Number(data.payloadVersion ?? 0),
    specialRevision: typeof data.specialRevision === 'string' ? data.specialRevision : ''
  };
};

export const ensureClientPublicationBaseline = async (
  revision: string,
  contactsRevision: string
): Promise<ClientPublicationState> => {
  const docRef = db.doc(PUBLICATION_DOC_PATH);
  return db.runTransaction(async (transaction) => {
    const current = await transaction.get(docRef);
    if (current.exists) {
      const data = current.data() as Partial<ClientPublicationState>;
      if (data.revision && data.contactsRevision && data.publishedAt) {
        return data as ClientPublicationState;
      }
    }

    const baseline: ClientPublicationState = {
      revision,
      contactsRevision,
      publishedAt: Date.now(),
      publishedBy: auth.currentUser?.uid ?? '',
      payloadVersion: CLIENT_PUBLICATION_PAYLOAD_VERSION
    };
    transaction.set(docRef, baseline);
    return baseline;
  });
};

export const publishClientOverviews = async (
  snapshot: PortfolioSnapshot,
  clients: Array<{ id: string; name: string }>,
  monthlyHistoryByClient: Record<string, Record<string, MonthlyHistoryEntry>>,
  contacts: Record<string, ClientContactInfo> = readLocalContacts(),
  publication: { revision: string; contactsRevision: string; specialRevision?: string },
  specialState: SpecialInvestmentsState = EMPTY_SPECIAL_STATE
): Promise<ClientPublicationState> => {
  const publishedAt = Date.now();
  const publicationState: ClientPublicationState = {
    ...publication,
    specialRevision: publication.specialRevision ?? '',
    publishedAt,
    publishedBy: auth.currentUser?.uid ?? '',
    payloadVersion: CLIENT_PUBLICATION_PAYLOAD_VERSION
  };
  const [accessProfiles, existingOverviews] = await Promise.all([
    db.collection('access_profiles').where('role', '==', 'client').get(),
    db.collection(CLIENT_OVERVIEW_COLLECTION).get()
  ]);
  const profileByClientId = new Map<string, AccessProfile>();
  accessProfiles.docs.forEach((profileDoc) => {
    const profile = profileDoc.data() as AccessProfile;
    if (profile.clientId && !profileByClientId.has(profile.clientId)) {
      profileByClientId.set(profile.clientId, profile);
    }
  });
  const overviewNameByClientId = new Map(
    existingOverviews.docs.map((overviewDoc) => [
      overviewDoc.id,
      String(overviewDoc.data().clientName ?? '').trim()
    ])
  );
  const overviewContributionJourneyByClientId = new Map(
    existingOverviews.docs.map((overviewDoc) => [
      overviewDoc.id,
      typeof overviewDoc.data().showContributionJourney === 'boolean'
        ? overviewDoc.data().showContributionJourney as boolean
        : null
    ])
  );
  const generalReferenceMonthly = buildGeneralReferenceMonthly(clients, monthlyHistoryByClient);
  const closedThrough = getLastClosedMonth(monthlyHistoryByClient);
  const batch = db.batch();
  clients.forEach((client) => {
    const storedDisplayName = profileByClientId.get(client.id)?.displayName?.trim();
    const previousOverviewName = overviewNameByClientId.get(client.id);
    const authoritativeName = contactFullName(contacts[client.id]);
    const displayName = authoritativeName ||
      (isMeaningfulDisplayName(storedDisplayName) ? storedDisplayName : '') ||
      (isMeaningfulDisplayName(previousOverviewName) ? previousOverviewName : '') ||
      client.name;
    const storedContributionJourney = overviewContributionJourneyByClientId.get(client.id);
    const effectiveContact = {
      ...(contacts[client.id] ?? {}),
      showContributionJourney: storedContributionJourney ?? contacts[client.id]?.showContributionJourney === true
    };
    const docRef = db.collection(CLIENT_OVERVIEW_COLLECTION).doc(client.id);
    const overview = buildClientOverview(
      snapshot,
      client.id,
      displayName,
      monthlyHistoryByClient[client.id] ?? {},
      effectiveContact,
      client.id === GENERAL_REFERENCE_CLIENT_ID ? generalReferenceMonthly : undefined,
      hasSpecialInvestments(client.id) ? buildClientSpecialInvestments(specialState, client.id) : [],
      closedThrough
    );
    // Movimientos de un mes aun sin cerrar: no entran en el informe, el cliente los sigue viendo como provisionales.
    const pendingCashMovements = overview.report
      ? buildPendingCashMovements(movementsFromRows(snapshot.clientRowsById[client.id] ?? []), overview.report.movements)
      : [];
    batch.set(docRef, pendingCashMovements.length > 0
      ? { ...overview, pendingCashMovements, pendingCashUpdatedAt: publishedAt }
      : overview);
  });
  accessProfiles.docs.forEach((profileDoc) => {
    const data = profileDoc.data() as AccessProfile;
    if (!data.clientId) return;
    const contactName = contactFullName(contacts[data.clientId]);
    const previousOverviewName = overviewNameByClientId.get(data.clientId);
    const displayName = contactName ||
      (isMeaningfulDisplayName(data.displayName) ? data.displayName?.trim() : '') ||
      (isMeaningfulDisplayName(previousOverviewName) ? previousOverviewName : '');
    if (!displayName) return;
    batch.set(profileDoc.ref, { displayName, updatedAt: publishedAt }, { merge: true });
  });
  batch.set(db.doc(PUBLICATION_DOC_PATH), publicationState);
  await batch.commit();
  return publicationState;
};

// Publica SOLO las inversiones especiales: cambia el campo specialInvestments de cada cliente y nada mas
// (ni saldos, ni meses, ni nombres). Lo demas que haya pendiente sigue pendiente.
export const publishSpecialInvestmentsOnly = async (
  clients: Array<{ id: string }>,
  specialState: SpecialInvestmentsState,
  specialRevision: string
): Promise<ClientPublicationState | null> => {
  const docRef = db.doc(PUBLICATION_DOC_PATH);
  const existingOverviews = await db.collection(CLIENT_OVERVIEW_COLLECTION).get();
  const existingIds = new Set(existingOverviews.docs.map((overviewDoc) => overviewDoc.id));
  const batch = db.batch();
  // Solo clientes que ya tienen informe publicado: no se crea ningun informe a medias.
  buildSpecialOnlyWrites(clients.map((client) => client.id), existingIds, hasSpecialInvestments, specialState)
    .forEach(({ clientId, data }) => {
      batch.set(db.collection(CLIENT_OVERVIEW_COLLECTION).doc(clientId), data, { merge: true });
    });
  batch.set(docRef, { specialRevision }, { merge: true });
  await batch.commit();
  return fetchClientPublicationState();
};

export const syncInitialClientOverviews = async (
  clients: Array<{ id: string; name: string }>,
  movementsByClient: Record<string, Record<string, Movement>>,
  monthlyHistoryByClient: Record<string, Record<string, MonthlyHistoryEntry>>,
  contacts: Record<string, ClientContactInfo> = readLocalContacts()
) => {
  const publishedAt = Date.now();
  const clientIds = new Set(clients.map((client) => client.id));
  const [overviewDocs, accessProfiles] = await Promise.all([
    db.collection(CLIENT_OVERVIEW_COLLECTION).get(),
    db.collection('access_profiles').where('role', '==', 'client').get(),
  ]);
  const provisionalDocs = overviewDocs.docs.filter(
    (overviewDoc) => overviewDoc.data().publicationMode === INITIAL_CLIENT_PUBLICATION_MODE
  );
  const provisionalByClientId = new Map(
    provisionalDocs.map((provisionalDoc) => [provisionalDoc.id, provisionalDoc.data()])
  );
  const overviewByClientId = new Map(
    overviewDocs.docs.map((overviewDoc) => [overviewDoc.id, overviewDoc])
  );
  const profileNameByClientId = new Map<string, string>();
  accessProfiles.docs.forEach((profileDoc) => {
    const profile = profileDoc.data() as AccessProfile;
    const displayName = profile.displayName?.trim();
    if (profile.clientId && isMeaningfulDisplayName(displayName)) {
      profileNameByClientId.set(profile.clientId, displayName ?? '');
    }
  });
  const batch = db.batch();
  let operationCount = 0;

  clients.forEach((client) => {
    if (isDemoClient(client.id)) return;
    const position = getInitialClientPosition(
      movementsByClient[client.id] ?? {},
      monthlyHistoryByClient[client.id] ?? {}
    );
    if (!position) return;

    const existing = provisionalByClientId.get(client.id);
    const existingName = String(existing?.clientName ?? '').trim();
    const displayName = contactFullName(contacts[client.id]) ||
      profileNameByClientId.get(client.id) ||
      (isMeaningfulDisplayName(existingName) ? existingName : '') ||
      client.name;
    const existingPosition = existing?.initialPosition as Partial<typeof position> | undefined;
    if (
      JSON.stringify(existingPosition) === JSON.stringify(position) &&
      existing?.clientName === displayName
    ) return;

    const docRef = db.collection(CLIENT_OVERVIEW_COLLECTION).doc(client.id);
    batch.set(docRef, {
      clientId: client.id,
      clientName: displayName,
      // Se conservan las inversiones especiales ya publicadas.
      ...(Array.isArray(existing?.specialInvestments) ? { specialInvestments: existing.specialInvestments } : {}),
      publicationMode: INITIAL_CLIENT_PUBLICATION_MODE,
      initialPosition: position,
      report: null,
      currentBalance: position.amount,
      cumulativeProfit: 0,
      dailyProfit: 0,
      dailyProfitPct: 0,
      participation: 0,
      totalIncrements: position.totalIncrements,
      totalDecrements: position.totalDecrements,
      ytdReturnPct: 0,
      twrYtd: 0,
      showContributionJourney: typeof existing?.showContributionJourney === 'boolean'
        ? existing.showContributionJourney
        : contacts[client.id]?.showContributionJourney === true,
      latestProfitMonth: null,
      latestReturnMonth: null,
      monthly: [],
      twrMonthly: [],
      rows: position.movements.map((movement) => {
        const date = new Date(`${movement.iso}T12:00:00`);
        const label = Number.isNaN(date.getTime())
          ? movement.iso
          : date.toLocaleDateString('es-ES', { day: '2-digit', month: 'short' }).replace('.', '');
        return {
          iso: movement.iso,
          label,
          increment: movement.increment ?? null,
          incrementReturnPct: null,
          decrement: movement.decrement ?? null,
          decrementReturnPct: null,
          baseBalance: movement.balance,
          finalBalance: movement.balance,
          profit: null,
          profitPct: null,
          sharePct: null,
          cumulativeProfit: null
        };
      }),
      updatedAt: publishedAt
    });
    operationCount += 1;
  });

  provisionalDocs.forEach((provisionalDoc) => {
    const clientId = provisionalDoc.id;
    const history = monthlyHistoryByClient[clientId] ?? {};
    const movements = movementsByClient[clientId] ?? {};
    if (
      !clientIds.has(clientId) ||
      (!hasClosedClientPeriod(history) && !getInitialClientPosition(movements, history))
    ) {
      batch.delete(provisionalDoc.ref);
      operationCount += 1;
    }
  });

  clients.forEach((client) => {
    const overviewDoc = overviewByClientId.get(client.id);
    if (!overviewDoc) return;
    const overview = overviewDoc.data() as {
      report?: { movements?: Array<{ iso: string; type: string; amount: number }> } | null;
      pendingCashMovements?: Array<{ iso: string; type: string; amount: number }>;
    };
    const publishedMovements = overview.report?.movements;
    if (!publishedMovements) return;

    const pendingCashMovements = buildPendingCashMovements(
      movementsByClient[client.id] ?? {},
      publishedMovements
    );
    const existingPending = overview.pendingCashMovements ?? [];
    if (JSON.stringify(existingPending) !== JSON.stringify(pendingCashMovements)) {
      batch.set(overviewDoc.ref, pendingCashMovements.length > 0
        ? {
            pendingCashMovements,
            pendingCashUpdatedAt: publishedAt
          }
        : {
            pendingCashMovements: firebase.firestore.FieldValue.delete(),
            pendingCashUpdatedAt: firebase.firestore.FieldValue.delete()
          }, { merge: true });
      operationCount += 1;
    }
  });

  if (operationCount > 0) await batch.commit();
  return operationCount;
};

export interface AccessProfile {
  role: 'admin' | 'client';
  clientId?: string;
  displayName?: string;
  email?: string;
  loginId?: string;
  active?: boolean;
  createdAt?: number;
  updatedAt?: number;
}

export interface AccessProfileRecord extends AccessProfile {
  uid: string;
}

export const listClientAccessProfiles = async (): Promise<AccessProfileRecord[]> => {
  const snapshot = await db.collection('access_profiles').where('role', '==', 'client').get();
  return snapshot.docs
    .map((doc) => {
      const data = doc.data() as AccessProfile;
      return {
        uid: doc.id,
        ...data,
        loginId: data.loginId ?? loginIdFromAuthEmail(data.email)
      };
    })
    .filter((profile) => profile.active !== false);
};

export const fetchAccessProfile = async (uid: string): Promise<AccessProfile | null> => {
  const doc = await db.collection('access_profiles').doc(uid).get();
  if (!doc.exists) return null;
  const data = doc.data() as AccessProfile;
  return {
    ...data,
    loginId: data.loginId ?? loginIdFromAuthEmail(data.email)
  };
};

export const fetchClientAccessProfile = async (clientId: string): Promise<AccessProfileRecord | null> => {
  const snapshot = await db
    .collection('access_profiles')
    .where('clientId', '==', clientId)
    .where('role', '==', 'client')
    .limit(1)
    .get();

  const doc = snapshot.docs[0];
  if (!doc) return null;
  const data = doc.data() as AccessProfile;
  return {
    uid: doc.id,
    ...data,
    loginId: data.loginId ?? loginIdFromAuthEmail(data.email)
  };
};

export const subscribeClientOverview = (
  clientId: string,
  onValue: (value: Record<string, unknown> | null) => void,
  onError: (error: unknown) => void
) =>
  db
    .collection(CLIENT_OVERVIEW_COLLECTION)
    .doc(clientId)
    .onSnapshot(
      (doc) => {
        onValue(doc.exists ? (doc.data() as Record<string, unknown>) : null);
      },
      (error) => onError(error)
    );

const normalizeEmail = (value: string) => value.trim().toLowerCase();
const CLIENT_LOGIN_DOMAIN = 'clients.portfolio-manager.local';

export const normalizeLoginId = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

export const isValidLoginId = (value: string) => /^[a-z0-9]{4,20}$/.test(normalizeLoginId(value));
export const buildClientAuthEmail = (loginId: string) => `${normalizeLoginId(loginId)}@${CLIENT_LOGIN_DOMAIN}`;
export const loginIdFromAuthEmail = (value?: string | null) => {
  const email = normalizeEmail(value ?? '');
  const suffix = `@${CLIENT_LOGIN_DOMAIN}`;
  if (!email.endsWith(suffix)) return '';
  return email.slice(0, -suffix.length);
};

const upsertAccessProfile = async (uid: string, profile: AccessProfile) => {
  const now = Date.now();
  await db
    .collection('access_profiles')
    .doc(uid)
    .set(
      {
        ...profile,
        updatedAt: now,
        createdAt: profile.createdAt ?? now
      },
      { merge: true }
    );
};

export interface ProvisionClientAccessInput {
  loginId: string;
  password: string;
  clientId: string;
  displayName?: string;
}

export interface ProvisionClientAccessResult {
  ok: boolean;
  uid?: string;
  createdAuthUser?: boolean;
  linkedExistingProfile?: boolean;
  reason?: string;
}

export const provisionClientAccess = async (
  input: ProvisionClientAccessInput
): Promise<ProvisionClientAccessResult> => {
  const loginId = normalizeLoginId(input.loginId);
  const password = input.password;
  const clientId = input.clientId.trim();
  const displayName = input.displayName?.trim() ?? '';

  if (!isValidLoginId(loginId)) {
    return { ok: false, reason: 'login_id_invalid' };
  }
  if (!clientId) {
    return { ok: false, reason: 'client_invalid' };
  }
  if (!password || password.length < 6) {
    return { ok: false, reason: 'password_short' };
  }

  try {
    const existingProfile = await fetchClientAccessProfile(clientId);
    if (existingProfile) {
      await upsertAccessProfile(existingProfile.uid, {
        role: 'client',
        clientId,
        displayName: displayName || undefined,
        email: buildClientAuthEmail(loginId),
        loginId,
        active: true,
        createdAt: existingProfile.createdAt
      });
      return { ok: true, uid: existingProfile.uid, createdAuthUser: false, linkedExistingProfile: true };
    }

    const secondaryName = `client-provision-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const secondaryApp = firebase.initializeApp(firebaseConfig, secondaryName);
    try {
      const credential = await secondaryApp.auth().createUserWithEmailAndPassword(buildClientAuthEmail(loginId), password);
      const uid = credential.user?.uid;
      if (!uid) return { ok: false, reason: 'auth_user_missing' };

      await upsertAccessProfile(uid, {
        role: 'client',
        clientId,
        displayName: displayName || undefined,
        email: buildClientAuthEmail(loginId),
        loginId,
        active: true
      });
      return { ok: true, uid, createdAuthUser: true, linkedExistingProfile: false };
    } finally {
      await secondaryApp.auth().signOut().catch(() => undefined);
      await secondaryApp.delete().catch(() => undefined);
    }
  } catch (error) {
    const code = typeof error === 'object' && error && 'code' in error ? String((error as { code?: string }).code) : '';
    if (code.includes('permission-denied')) return { ok: false, reason: 'permission_denied' };
    if (code.includes('weak-password')) return { ok: false, reason: 'password_weak' };
    if (code.includes('email-already-in-use')) return { ok: false, reason: 'login_exists_without_profile' };
    console.error('Error provisioning client access', error);
    return { ok: false, reason: 'unknown' };
  }
};

export interface SetClientPasswordInput {
  uid: string;
  password: string;
}

export interface SetClientPasswordResult {
  ok: boolean;
  reason?: string;
}

export const setClientPassword = async (
  input: SetClientPasswordInput
): Promise<SetClientPasswordResult> => {
  const password = input.password.trim();
  const uid = input.uid.trim();

  if (!uid) return { ok: false, reason: 'uid_missing' };
  if (!password || password.length < 6) {
    return { ok: false, reason: 'password_short' };
  }

  try {
    const callable = functions.httpsCallable('setClientPassword');
    await callable({
      uid,
      password
    });
    return { ok: true };
  } catch (error) {
    const code =
      typeof error === 'object' && error && 'code' in error
        ? String((error as { code?: string }).code)
        : '';

    if (code.includes('permission-denied')) return { ok: false, reason: 'permission_denied' };
    if (code.includes('not-found')) return { ok: false, reason: 'profile_not_found' };
    if (code.includes('invalid-argument')) return { ok: false, reason: 'password_invalid' };
    console.error('Error setting client password', error);
    return { ok: false, reason: 'unknown' };
  }
};

export const revokeClientAccess = async (uid: string) => {
  await db.collection('access_profiles').doc(uid).delete();
};

export interface ArchiveClientInput {
  clientId: string;
  clientName: string;
  contact?: Record<string, unknown>;
  guarantee?: number;
  commissionCharged?: number;
  commissionSettled?: boolean;
  followUp?: unknown[];
  movements?: Record<string, Movement>;
  monthlyHistory?: Record<string, MonthlyHistoryEntry>;
}

export const archiveClientAndRevokeAccess = async (input: ArchiveClientInput) => {
  const clientId = input.clientId.trim();
  if (!clientId) throw new Error('client_id_required');

  const [accessProfiles, reportLinks] = await Promise.all([
    db.collection('access_profiles').where('clientId', '==', clientId).where('role', '==', 'client').get(),
    db.collection('reportLinks').where('clientId', '==', clientId).get()
  ]);
  const archivedAt = Date.now();
  const archiveRef = db.collection('portfolio_archived_clients').doc(clientId);
  const batch = db.batch();
  const archiveData = JSON.parse(JSON.stringify(input)) as ArchiveClientInput;

  batch.set(archiveRef, {
    ...archiveData,
    clientId,
    archivedAt,
    archivedBy: auth.currentUser?.uid ?? '',
    accessProfiles: accessProfiles.docs.map((profileDoc) => ({
      uid: profileDoc.id,
      ...profileDoc.data()
    }))
  });
  batch.delete(db.collection(CLIENT_OVERVIEW_COLLECTION).doc(clientId));
  accessProfiles.docs.forEach((profileDoc) => {
    batch.set(profileDoc.ref, { active: false, archivedAt, updatedAt: archivedAt }, { merge: true });
  });
  await batch.commit();

  for (let index = 0; index < reportLinks.docs.length; index += 450) {
    const deleteBatch = db.batch();
    reportLinks.docs.slice(index, index + 450).forEach((reportDoc) => deleteBatch.delete(reportDoc.ref));
    await deleteBatch.commit();
  }
};
