import { CLIENTS, DEMO_CLIENT_ID, isDemoClient } from '../constants/clients';
import { PortfolioSnapshot, MonthlyHistoryEntry } from '../types';
import { calculateAllMonthsTWR } from './twr';
import { buildMonthlyStatsForMonths, buildMonthlyStatsForYear, normalizeMonthlyReturnPct } from './monthlyHistory';
import { getYearFromIso, YEAR } from './dates';

const CONTRIBUTION_BREAKDOWN_START_MONTH = '2026-04';

export type ClientContactInfo = {
  name?: string;
  surname?: string;
  email?: string;
  phone?: string;
  showContributionJourney?: boolean;
};

export interface ClientReportData {
  id: string;
  code: string;
  name: string;
  contact?: ClientContactInfo;
  incrementos: number;
  decrementos: number;
  saldo: number;
  beneficioTotal: number;
  rentabilidad: number;
  rentabilidadDisponible: boolean;
  monthlyStats: ReturnType<typeof buildMonthlyStatsForMonths>['monthlyStats'];
  movements: Array<{ iso: string; type: 'increment' | 'decrement'; amount: number; balance: number; returnPct?: number }>;
  contributionBreakdowns: Array<{
    month: string;
    monthLabel: string;
    openingCapital: number;
    initialCapital: number;
    initialReturnPct: number;
    initialProfit: number;
    contributions: Array<{ iso: string; amount: number; returnPct: number; profit: number }>;
    withdrawals: Array<{ iso: string; amount: number; returnPct?: number; profit: number }>;
    totalProfit: number;
  }>;
  patrimonioEvolution: ReturnType<typeof buildMonthlyStatsForMonths>['patrimonioEvolution'];
  beneficioUltimoMes: number;
  rentabilidadUltimoMes: number;
  twrYtd: number;
  showContributionJourney: boolean;
  twrMonthly: Array<{ month: string; twr: number; periods: Array<unknown> }>;
}

export interface ClientReportPayload {
  clientId: string;
  clientName: string;
  clientCode: string;
  incrementos: number;
  decrementos: number;
  saldo: number;
  beneficioTotal: number;
  rentabilidad: number;
  rentabilidadDisponible: boolean;
  beneficioUltimoMes: number;
  rentabilidadUltimoMes: number;
  twrYtd: number;
  showContributionJourney: boolean;
  monthlyStats: Array<{
    month: string;
    profit: number;
    profitPct: number;
    endBalance: number;
    hasData: boolean;
  }>;
  patrimonioEvolution: Array<{
    month: string;
    balance: number;
    hasData: boolean;
  }>;
  movements: Array<{
    iso: string;
    type: 'increment' | 'decrement';
    amount: number;
    balance: number;
    returnPct?: number;
  }>;
  contributionBreakdowns: Array<{
    month: string;
    openingCapital: number;
    initialCapital: number;
    initialReturnPct: number;
    initialProfit: number;
    contributions: Array<{
      iso: string;
      amount: number;
      returnPct: number;
      profit: number;
    }>;
    withdrawals: Array<{
      iso: string;
      amount: number;
      returnPct?: number;
      profit: number;
    }>;
    totalProfit: number;
  }>;
}

const buildAvailableYears = (rows: PortfolioSnapshot['clientRowsById'][string], monthlyHistory: Record<string, MonthlyHistoryEntry>) => {
  const years = new Set<number>();
  rows.forEach((row) => years.add(getYearFromIso(row.iso)));
  Object.keys(monthlyHistory).forEach((monthKey) => years.add(Number.parseInt(monthKey.slice(0, 4), 10)));
  const sorted = Array.from(years).filter((year) => Number.isFinite(year)).sort((a, b) => a - b);
  return sorted.length > 0 ? sorted : [YEAR];
};

// Ultimo mes cerrado: el ultimo con rentabilidad o saldo puesto en algun cliente real.
// Lo que venga despues (p. ej. una retirada del dia 1 del mes siguiente) aun no es un mes para el cliente:
// lo ve como movimiento provisional, no como un mes al 0 %.
export const getLastClosedMonth = (
  monthlyHistoryByClient: Record<string, Record<string, MonthlyHistoryEntry>>
): string | undefined =>
  Object.entries(monthlyHistoryByClient)
    .filter(([clientId]) => !isDemoClient(clientId))
    .flatMap(([, months]) => Object.entries(months ?? {})
      .filter(([, entry]) => typeof entry?.returnPct === 'number' || typeof entry?.finalBalance === 'number')
      .map(([month]) => month))
    .sort()
    .pop();

export function buildClientReportData(
  clientId: string,
  selectedYear: number | 'all',
  contacts: Record<string, ClientContactInfo>,
  snapshot: PortfolioSnapshot,
  monthlyHistoryByClient: Record<string, Record<string, MonthlyHistoryEntry>>,
  fallbackName?: string,
  // Mes hasta el que se informa (incluido). Lo de despues queda fuera del informe.
  closedThrough?: string
): ClientReportData | null {
  const client = CLIENTS.find((entry) => entry.id === clientId);
  const rows = (snapshot.clientRowsById[clientId] || [])
    .filter((row) => !closedThrough || row.iso.slice(0, 7) <= closedThrough);
  const monthlyHistory = monthlyHistoryByClient[clientId] ?? {};
  const availableYears = buildAvailableYears(rows, monthlyHistory);
  const periodRows = selectedYear === 'all'
    ? rows
    : rows.filter((row) => row.iso.startsWith(`${selectedYear}-`));
  const incrementos = periodRows.reduce((sum, row) => sum + (row.increment || 0), 0);
  const decrementos = periodRows.reduce((sum, row) => sum + (row.decrement || 0), 0);
  const openingRow = selectedYear === 'all'
    ? undefined
    : [...rows]
        .reverse()
        .find((row) => row.iso < `${selectedYear}-01-01` && (row.finalBalance !== undefined || row.baseBalance !== undefined));
  const openingBalance = openingRow?.finalBalance ?? openingRow?.baseBalance ?? 0;
  const validRows = [...periodRows].reverse();
  const lastWithFinal = validRows.find((row) => row.finalBalance !== undefined);
  const lastWithBase = validRows.find((row) => row.baseBalance !== undefined);
  const saldo = lastWithFinal?.finalBalance ?? lastWithBase?.baseBalance ?? openingBalance;
  const beneficioTotal = saldo + decrementos - incrementos - openingBalance;
  const capitalNeto = openingBalance + incrementos - decrementos;
  const rentabilidadDisponible = capitalNeto > 0;
  const rentabilidad = rentabilidadDisponible ? (beneficioTotal / capitalNeto) * 100 : 0;

  const periodYears = selectedYear === 'all' ? availableYears : [selectedYear];
  const periodMonthKeys = periodYears.flatMap((year) =>
    Array.from({ length: 12 }, (_, index) => `${year}-${String(index + 1).padStart(2, '0')}`)
  );
  const { monthlyStats, patrimonioEvolution, lastMonth } =
    selectedYear === 'all'
      ? buildMonthlyStatsForMonths(rows, monthlyHistory, periodMonthKeys, { forceHistoryReturn: true })
      : buildMonthlyStatsForYear(rows, monthlyHistory, selectedYear, { forceHistoryReturn: true });

  const movements: ClientReportData['movements'] = [];
  [...periodRows].sort((a, b) => a.iso.localeCompare(b.iso)).forEach((row) => {
    if (row.increment && row.increment > 0) {
      movements.push({
        iso: row.iso,
        type: 'increment',
        amount: row.increment,
        balance: row.finalBalance || 0,
        returnPct: normalizeMonthlyReturnPct(row.incrementReturnPct)
      });
    }
    if (row.decrement && row.decrement > 0) {
      movements.push({
        iso: row.iso,
        type: 'decrement',
        amount: row.decrement,
        balance: row.finalBalance || 0,
        returnPct: normalizeMonthlyReturnPct(row.decrementReturnPct)
      });
    }
  });

  const rowsByMonth = new Map<string, typeof periodRows>();
  [...periodRows].sort((a, b) => a.iso.localeCompare(b.iso)).forEach((row) => {
    const monthKey = row.iso.slice(0, 7);
    rowsByMonth.set(monthKey, [...(rowsByMonth.get(monthKey) ?? []), row]);
  });

  const contributionBreakdownStartMonth = clientId === DEMO_CLIENT_ID ? '0000-00' : CONTRIBUTION_BREAKDOWN_START_MONTH;
  const contributionBreakdowns: ClientReportData['contributionBreakdowns'] = monthlyStats
    .map((monthStat) => {
      const monthRows = rowsByMonth.get(monthStat.monthKey) ?? [];
      const contributionRows = monthRows.filter((row) => (row.increment ?? 0) > 0);
      const allWithdrawalRows = monthRows.filter((row) => (row.decrement ?? 0) > 0);
      const hasCustomContribution = contributionRows.some(
        (row) => normalizeMonthlyReturnPct(row.incrementReturnPct) !== undefined
      );
      const withdrawalRows = allWithdrawalRows.filter(
        (row) => normalizeMonthlyReturnPct(row.decrementReturnPct) !== undefined
      );
      if (
        !monthStat.hasData ||
        monthStat.monthKey < contributionBreakdownStartMonth ||
        (!hasCustomContribution && withdrawalRows.length === 0)
      ) return null;

      const firstRow = monthRows[0];
      const openingCapital = Math.max(
        0,
        (firstRow?.baseBalance ?? 0) - (firstRow?.increment ?? 0) + (firstRow?.decrement ?? 0)
      );
      const totalMonthProfit = monthStat.profit ?? 0;
      const fallbackReturnPct = (monthStat.profitPct ?? 0) / 100;
      const totalWithdrawals = allWithdrawalRows.reduce((sum, row) => sum + (row.decrement ?? 0), 0);
      const initialCapital = Math.max(0, openingCapital - totalWithdrawals);
      const initialReturnPct = fallbackReturnPct;
      const initialProfit = initialCapital * initialReturnPct;
      const contributions = contributionRows.map((row) => {
        const amount = row.increment ?? 0;
        const returnPct = normalizeMonthlyReturnPct(row.incrementReturnPct) ?? fallbackReturnPct;
        return {
          iso: row.iso,
          amount,
          returnPct,
          profit: amount * returnPct
        };
      });
      const withdrawals = withdrawalRows.map((row) => {
        const amount = row.decrement ?? 0;
        const returnPct = normalizeMonthlyReturnPct(row.decrementReturnPct);
        return {
          iso: row.iso,
          amount,
          ...(returnPct !== undefined ? { returnPct } : {}),
          profit: amount * (returnPct ?? 0)
        };
      });
      const totalProfit = totalMonthProfit;

      return {
        month: monthStat.monthKey,
        monthLabel: monthStat.monthLabel,
        openingCapital,
        initialCapital,
        initialReturnPct,
        initialProfit,
        contributions,
        withdrawals,
        totalProfit
      };
    })
    .filter((item): item is Exclude<typeof item, null> => item !== null);

  const contact = contacts[clientId];
  const contactName = contact && (contact.name || contact.surname) ? `${contact.name ?? ''} ${contact.surname ?? ''}`.trim() : '';
  const displayName = contactName || fallbackName || client?.name || clientId;
  const twrMonths = monthlyStats.filter((item) => item.hasData && (item.profit !== 0 || item.profitPct !== 0 || item.endBalance !== 0));
  const twrYtd = twrMonths.reduce((acc, item) => acc * (1 + (item.profitPct ?? 0) / 100), 1) - 1;
  const twrPeriodsByMonth = new Map(calculateAllMonthsTWR(periodRows).map((item) => [item.month, item.periods]));
  const twrMonthly = monthlyStats
    .filter((item) => item.hasData)
    .map((item) => ({
      month: item.monthKey,
      twr: (item.profitPct ?? 0) / 100,
      periods: twrPeriodsByMonth.get(item.monthKey) ?? []
    }));

  return {
    id: clientId,
    code: displayName,
    name: displayName,
    contact,
    incrementos,
    decrementos,
    saldo,
    beneficioTotal,
    rentabilidad,
    rentabilidadDisponible,
    monthlyStats,
    movements,
    contributionBreakdowns,
    patrimonioEvolution,
    beneficioUltimoMes: lastMonth?.profit ?? 0,
    rentabilidadUltimoMes: lastMonth?.profitPct ?? 0,
    twrYtd,
    showContributionJourney: contact?.showContributionJourney === true,
    twrMonthly
  };
}

export function toClientReportPayload(data: ClientReportData): ClientReportPayload {
  const monthlyStats = data.monthlyStats.filter(
    (item) => item.hasData && (item.profit !== 0 || item.profitPct !== 0 || item.endBalance !== 0)
  );
  const patrimonioEvolution = data.patrimonioEvolution.filter(
    (item) => item.hasData && (item.balance ?? 0) !== 0
  );

  return {
    clientId: data.id,
    clientName: data.name,
    clientCode: data.code,
    incrementos: data.incrementos ?? 0,
    decrementos: data.decrementos ?? 0,
    saldo: data.saldo ?? 0,
    beneficioTotal: data.beneficioTotal ?? 0,
    rentabilidad: data.rentabilidad ?? 0,
    rentabilidadDisponible: data.rentabilidadDisponible,
    beneficioUltimoMes: data.beneficioUltimoMes ?? 0,
    rentabilidadUltimoMes: data.rentabilidadUltimoMes ?? 0,
    twrYtd: data.twrYtd ?? 0,
    showContributionJourney: data.showContributionJourney === true,
    monthlyStats: monthlyStats.map((item) => ({
      month: item.monthLabel,
      profit: item.profit ?? 0,
      profitPct: item.profitPct ?? 0,
      endBalance: item.endBalance ?? 0,
      hasData: item.hasData ?? false
    })),
    patrimonioEvolution: patrimonioEvolution.map((item) => ({
      month: item.monthLabel,
      balance: item.balance ?? 0,
      hasData: item.hasData ?? false
    })),
    movements: data.movements.map((item) => ({
      iso: item.iso,
      type: item.type,
      amount: item.amount ?? 0,
      balance: item.balance ?? 0,
      ...(item.returnPct !== undefined ? { returnPct: item.returnPct } : {})
    })),
    contributionBreakdowns: data.contributionBreakdowns.map((item) => ({
      month: item.monthLabel,
      openingCapital: item.openingCapital ?? item.initialCapital ?? 0,
      initialCapital: item.initialCapital ?? 0,
      initialReturnPct: item.initialReturnPct ?? 0,
      initialProfit: item.initialProfit ?? 0,
      contributions: item.contributions.map((contribution) => ({
        iso: contribution.iso,
        amount: contribution.amount ?? 0,
        returnPct: contribution.returnPct ?? 0,
        profit: contribution.profit ?? 0
      })),
      withdrawals: item.withdrawals.map((withdrawal) => ({
        iso: withdrawal.iso,
        amount: withdrawal.amount ?? 0,
        ...(withdrawal.returnPct !== undefined ? { returnPct: withdrawal.returnPct } : {}),
        profit: withdrawal.profit ?? 0
      })),
      totalProfit: item.totalProfit ?? 0
    }))
  };
}
