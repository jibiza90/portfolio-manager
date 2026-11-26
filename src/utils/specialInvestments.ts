// Inversiones especiales: operaciones temporales (por ejemplo cuando la bolsa cae mucho) en las que solo
// entran los clientes que hacen una aportacion adicional para ese caso. Van aparte de la cuenta normal:
// no tocan su saldo, su rentabilidad ni su TWR.
//
// - Puede haber varias abiertas a la vez, pero cada cliente solo puede estar en una al mismo tiempo.
// - Al cerrarla se pone una rentabilidad, igual para todos, y a cada cliente se le devuelve
//   capital + beneficio - comision. La comision es un % sobre el beneficio y se elige para cada
//   cliente (0 %, 5 %, 8 % u otro).
// - El cliente nunca ve el % de comision ni la rentabilidad aplicada: solo importes.

export interface SpecialParticipant {
  clientId: string;
  amount: number;
  // % sobre el beneficio de este cliente (8 = 8 %). null = sin comision.
  commissionPct: number | null;
}

export interface SpecialInvestment {
  id: string;
  name: string;
  startIso: string;
  participants: SpecialParticipant[];
  closeIso?: string;
  // Rentabilidad de la operacion en % (12 = +12 %), igual para todos. Solo al cerrar.
  returnPct?: number;
  createdAt: number;
}

export interface SpecialInvestmentsState {
  investments: SpecialInvestment[];
}

export const EMPTY_SPECIAL_STATE: SpecialInvestmentsState = { investments: [] };

const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const isIso = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const cleanPct = (value: unknown): number | null => (isNumber(value) && value > 0 ? value : null);

export const isSpecialOpen = (investment: SpecialInvestment) => !investment.closeIso;

export interface SpecialSettlement {
  amount: number;
  profit: number;
  commission: number;
  netProfit: number;
  returned: number;
}

// Lo que se devuelve a un cliente al cerrar: capital + beneficio - comision (la comision solo si hay beneficio).
export const settleParticipant = (amount: number, returnPct: number, commissionPct: number | null): SpecialSettlement => {
  const profit = round2(amount * returnPct / 100);
  const commission = profit > 0 && commissionPct ? round2(profit * commissionPct / 100) : 0;
  const netProfit = round2(profit - commission);
  return { amount: round2(amount), profit, commission, netProfit, returned: round2(amount + netProfit) };
};

// Periodo en que el cliente esta dentro (abierta = hasta hoy y en adelante).
const overlaps = (a: SpecialInvestment, b: SpecialInvestment) => {
  const aEnd = a.closeIso ?? '9999-12-31';
  const bEnd = b.closeIso ?? '9999-12-31';
  return a.startIso <= bEnd && b.startIso <= aEnd;
};

// Inversion en la que ya esta el cliente en esas fechas (cada cliente, solo una a la vez).
export const findConflict = (
  state: SpecialInvestmentsState,
  clientId: string,
  target: SpecialInvestment
): SpecialInvestment | null => state.investments.find((other) => (
  other.id !== target.id &&
  other.participants.some((participant) => participant.clientId === clientId) &&
  overlaps(other, target)
)) ?? null;

export const newSpecialId = () => `esp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export const sanitizeSpecialState = (raw: unknown): SpecialInvestmentsState => {
  const data = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const list = Array.isArray(data.investments) ? data.investments : [];
  const investments = list.flatMap((item): SpecialInvestment[] => {
    const value = item as (Partial<SpecialInvestment> & { commissionPct?: unknown }) | null;
    if (!value || typeof value.id !== 'string' || typeof value.name !== 'string' || !isIso(value.startIso)) return [];
    // Antes la comision era una sola para toda la inversion: si un cliente no tiene la suya, se usa esa.
    const fallbackPct = cleanPct(value.commissionPct);
    const participants = Array.isArray(value.participants)
      ? value.participants.flatMap((raw): SpecialParticipant[] => {
        const p = raw as Partial<SpecialParticipant> | null;
        if (!p || typeof p.clientId !== 'string' || !isNumber(p.amount) || p.amount <= 0) return [];
        return [{ clientId: p.clientId, amount: p.amount, commissionPct: p.commissionPct === undefined ? fallbackPct : cleanPct(p.commissionPct) }];
      })
      : [];
    const closed = isIso(value.closeIso) && isNumber(value.returnPct);
    return [{
      id: value.id,
      name: value.name,
      startIso: value.startIso,
      participants,
      ...(closed ? { closeIso: value.closeIso, returnPct: value.returnPct } : {}),
      createdAt: isNumber(value.createdAt) ? value.createdAt : 0
    }];
  });
  return { investments };
};

// Firestore no acepta campos undefined.
export const toFirestoreSpecialState = (state: SpecialInvestmentsState) => ({
  investments: state.investments.map((investment) => Object.fromEntries(
    Object.entries({
      ...investment,
      participants: investment.participants.map((p) => ({ clientId: p.clientId, amount: p.amount, commissionPct: p.commissionPct ?? null }))
    })
      .filter(([, value]) => value !== undefined)
  ))
});

// --- Lo que se publica a cada cliente (sin % de comision ni rentabilidad) ---

export interface ClientSpecialInvestment {
  id: string;
  name: string;
  startIso: string;
  amount: number;
  status: 'open' | 'closed';
  closeIso?: string;
  profit?: number;
  commission?: number;
  netProfit?: number;
  returned?: number;
}

export const buildClientSpecialInvestments = (state: SpecialInvestmentsState, clientId: string): ClientSpecialInvestment[] =>
  state.investments
    .flatMap((investment) => investment.participants
      .filter((participant) => participant.clientId === clientId)
      .map((participant): ClientSpecialInvestment => {
        if (investment.closeIso && investment.returnPct !== undefined) {
          const settlement = settleParticipant(participant.amount, investment.returnPct, participant.commissionPct);
          return {
            id: investment.id,
            name: investment.name,
            startIso: investment.startIso,
            amount: settlement.amount,
            status: 'closed',
            closeIso: investment.closeIso,
            profit: settlement.profit,
            commission: settlement.commission,
            netProfit: settlement.netProfit,
            returned: settlement.returned
          };
        }
        return { id: investment.id, name: investment.name, startIso: investment.startIso, amount: round2(participant.amount), status: 'open' };
      }))
    .sort((a, b) => b.startIso.localeCompare(a.startIso));

// Lee lo publicado (puede venir de versiones anteriores sin este campo).
export const sanitizeClientSpecialInvestments = (raw: unknown): ClientSpecialInvestment[] => {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item): ClientSpecialInvestment[] => {
    const value = item as Partial<ClientSpecialInvestment> | null;
    if (!value || typeof value.id !== 'string' || typeof value.name !== 'string' || !isIso(value.startIso) || !isNumber(value.amount)) return [];
    if (value.status === 'closed' && isIso(value.closeIso) && isNumber(value.profit) && isNumber(value.commission) && isNumber(value.returned)) {
      return [{
        id: value.id, name: value.name, startIso: value.startIso, amount: value.amount, status: 'closed', closeIso: value.closeIso,
        profit: value.profit, commission: value.commission, netProfit: isNumber(value.netProfit) ? value.netProfit : round2(value.profit - value.commission), returned: value.returned
      }];
    }
    return [{ id: value.id, name: value.name, startIso: value.startIso, amount: value.amount, status: 'open' }];
  });
};

// Beneficio neto (beneficio - comision) de las inversiones especiales devueltas en un año: va a la informacion fiscal.
export const specialNetProfitInYear = (items: ClientSpecialInvestment[], year: number) => round2(items
  .filter((item) => item.status === 'closed' && item.closeIso?.startsWith(`${year}-`))
  .reduce((sum, item) => sum + (item.netProfit ?? 0), 0));

// --- Cifras para tus KPIs (aparte de las del fondo) ---

export interface SpecialKpis {
  openCount: number;
  closedCount: number;
  capitalNow: number;
  clientsNow: number;
  closedCapital: number;
  closedProfit: number;
  commissionEarned: number;
  returnedTotal: number;
  rows: Array<{
    id: string;
    name: string;
    startIso: string;
    closeIso?: string;
    clients: number;
    capital: number;
    returnPct?: number;
    profit?: number;
    commission?: number;
    returned?: number;
  }>;
}

export const buildSpecialKpis = (state: SpecialInvestmentsState, excluded: (clientId: string) => boolean = () => false): SpecialKpis => {
  const rows = state.investments
    .map((investment) => {
      const participants = investment.participants.filter((participant) => !excluded(participant.clientId));
      const capital = round2(participants.reduce((sum, participant) => sum + participant.amount, 0));
      if (investment.closeIso && investment.returnPct !== undefined) {
        const settled = participants.map((participant) => settleParticipant(participant.amount, investment.returnPct ?? 0, participant.commissionPct));
        return {
          id: investment.id, name: investment.name, startIso: investment.startIso, closeIso: investment.closeIso,
          clients: participants.length, capital, returnPct: investment.returnPct,
          profit: round2(settled.reduce((sum, item) => sum + item.profit, 0)),
          commission: round2(settled.reduce((sum, item) => sum + item.commission, 0)),
          returned: round2(settled.reduce((sum, item) => sum + item.returned, 0))
        };
      }
      return { id: investment.id, name: investment.name, startIso: investment.startIso, clients: participants.length, capital };
    })
    .sort((a, b) => b.startIso.localeCompare(a.startIso));
  const open = rows.filter((row) => !row.closeIso);
  const closed = rows.filter((row) => row.closeIso);
  return {
    openCount: open.length,
    closedCount: closed.length,
    capitalNow: round2(open.reduce((sum, row) => sum + row.capital, 0)),
    clientsNow: open.reduce((sum, row) => sum + row.clients, 0),
    closedCapital: round2(closed.reduce((sum, row) => sum + row.capital, 0)),
    closedProfit: round2(closed.reduce((sum, row) => sum + (row.profit ?? 0), 0)),
    commissionEarned: round2(closed.reduce((sum, row) => sum + (row.commission ?? 0), 0)),
    returnedTotal: round2(closed.reduce((sum, row) => sum + (row.returned ?? 0), 0)),
    rows
  };
};

// Publicar solo las inversiones especiales: lo unico que se escribe en el informe de cada cliente.
// Solo clientes con la pestaña activada y que ya tienen informe publicado.
export const buildSpecialOnlyWrites = (
  clientIds: string[],
  publishedClientIds: Set<string>,
  isEnabled: (clientId: string) => boolean,
  state: SpecialInvestmentsState
): Array<{ clientId: string; data: { specialInvestments: ClientSpecialInvestment[] } }> =>
  clientIds
    .filter((clientId) => isEnabled(clientId) && publishedClientIds.has(clientId))
    .map((clientId) => ({ clientId, data: { specialInvestments: buildClientSpecialInvestments(state, clientId) } }));
