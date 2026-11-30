import type { ClientDayRow, MonthlyHistoryEntry, Movement } from '../types';
import { calculateAllMonthsTWR } from './twr';

const MONTH_NAMES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
export const MONTHLY_HISTORY_TOLERANCE = 0.5;

export interface MonthlyStatPoint {
  monthKey: string;
  month: string;
  monthLabel: string;
  monthNum: number;
  profit: number;
  profitPct: number;
  simpleProfitPct: number;
  endBalance: number;
  hasData: boolean;
}

export interface PatrimonyPoint {
  month: string;
  monthLabel: string;
  balance?: number;
  hasData: boolean;
}

interface MonthlyStatsResult {
  monthlyStats: MonthlyStatPoint[];
  patrimonioEvolution: PatrimonyPoint[];
  lastMonth: MonthlyStatPoint | null;
}

interface MonthlyStatsOptions {
  forceHistoryReturn?: boolean;
}

export function normalizeMonthlyReturnPct(value?: number) {
  if (value === undefined || Number.isNaN(value)) return undefined;
  return Math.abs(value) > 1 ? value / 100 : value;
}

export function getDominantMonthlyReturn(values: Array<number | undefined>) {
  const normalized = values
    .map((value) => normalizeMonthlyReturnPct(value))
    .filter((value): value is number => value !== undefined);
  if (normalized.length === 0) return undefined;

  const groups = new Map<string, { value: number; count: number }>();
  normalized.forEach((value) => {
    const key = value.toFixed(10);
    const current = groups.get(key);
    groups.set(key, { value, count: (current?.count ?? 0) + 1 });
  });

  const ranked = [...groups.values()].sort((a, b) => b.count - a.count);
  if (ranked.length === 1) return ranked[0].value;
  return ranked[0].count > ranked[1].count ? ranked[0].value : undefined;
}

export function hasMonthlyHistoryValue(entry?: MonthlyHistoryEntry) {
  return !!entry && (entry.finalBalance !== undefined || entry.returnPct !== undefined);
}

const hasMeaningfulMovement = (movement: Movement) =>
  (movement.increment ?? 0) !== 0 ||
  (movement.decrement ?? 0) !== 0 ||
  movement.manualProfit !== undefined ||
  movement.manualProfitPct !== undefined;

export function getStandaloneContributionReturnForMonth(
  movements: Record<string, Movement>,
  monthlyHistory: Record<string, MonthlyHistoryEntry>,
  monthKey: string
) {
  const hasEarlierMovement = Object.entries(movements).some(
    ([iso, movement]) => iso.slice(0, 7) < monthKey && hasMeaningfulMovement(movement)
  );
  const hasEarlierHistory = Object.entries(monthlyHistory).some(
    ([month, entry]) => month < monthKey && hasMonthlyHistoryValue(entry)
  );
  if (hasEarlierMovement || hasEarlierHistory) return undefined;

  const monthMovements = Object.entries(movements)
    .filter(([iso, movement]) => iso.slice(0, 7) === monthKey && hasMeaningfulMovement(movement))
    .map(([, movement]) => movement);
  const contributions = monthMovements.filter((movement) => (movement.increment ?? 0) > 0);
  if (
    contributions.length === 0 ||
    monthMovements.some((movement) =>
      (movement.decrement ?? 0) > 0 ||
      movement.manualProfit !== undefined ||
      movement.manualProfitPct !== undefined
    )
  ) {
    return undefined;
  }
  if (contributions.some((movement) => normalizeMonthlyReturnPct(movement.incrementReturnPct) === undefined)) {
    return undefined;
  }

  const invested = contributions.reduce((sum, movement) => sum + (movement.increment ?? 0), 0);
  if (invested <= 0) return undefined;

  const profit = contributions.reduce(
    (sum, movement) =>
      sum + (movement.increment ?? 0) * (normalizeMonthlyReturnPct(movement.incrementReturnPct) ?? 0),
    0
  );
  return profit / invested;
}

// Rentabilidad del mes de un cliente: si empezo ese mes y su aportacion tiene rentabilidad propia, manda la suya;
// si no, la guardada en su historico mensual. Es la misma regla que usa el informe del cliente.
export function getClientMonthReturnPct(
  movements: Record<string, Movement>,
  monthlyHistory: Record<string, MonthlyHistoryEntry>,
  monthKey: string
) {
  return getStandaloneContributionReturnForMonth(movements, monthlyHistory, monthKey) ??
    normalizeMonthlyReturnPct(monthlyHistory[monthKey]?.returnPct);
}

export function canHonorMonthlyHistoryReturn(baseStart: number | undefined, entry?: MonthlyHistoryEntry) {
  const normalizedReturn = normalizeMonthlyReturnPct(entry?.returnPct);
  if (entry?.finalBalance === undefined || normalizedReturn === undefined || normalizedReturn <= -1) {
    return false;
  }

  const derivedBase = entry.finalBalance / (1 + normalizedReturn);
  if (baseStart === undefined || Math.abs(baseStart) <= MONTHLY_HISTORY_TOLERANCE) {
    return true;
  }

  return Math.abs(derivedBase - baseStart) <= MONTHLY_HISTORY_TOLERANCE;
}

export function buildMonthlyStatsForMonths(
  rows: ClientDayRow[],
  monthlyHistory: Record<string, MonthlyHistoryEntry>,
  monthKeys: string[],
  options: MonthlyStatsOptions = {}
): MonthlyStatsResult {
  const forceHistoryReturn = options.forceHistoryReturn === true;
  const trackedMonths = [...monthKeys].sort((a, b) => (a > b ? 1 : -1));
  const trackedMonthSet = new Set(trackedMonths);
  const scopedRows = rows.filter((row) => trackedMonthSet.has(row.iso.slice(0, 7)));
  const movementsFromRows = Object.fromEntries(
    rows.map((row) => [row.iso, {
      increment: row.increment,
      incrementReturnPct: row.incrementReturnPct,
      decrement: row.decrement,
      decrementReturnPct: row.decrementReturnPct,
      manualProfit: row.manualProfit,
      manualProfitPct: row.manualProfitPct
    }])
  );
  const byMonth = new Map<string, {
    profit: number;
    baseStart?: number;
    finalEnd?: number;
    hasIncrementReturnOverride?: boolean;
    hasDecrementReturnOverride?: boolean;
    hasDecrement?: boolean;
    manualReturnAdjustment?: number;
  }>();
  const twrByMonth = new Map(calculateAllMonthsTWR(scopedRows).map((item) => [item.month, item.twr]));
  let lastKnownFinal: number | undefined;

  scopedRows.forEach((row) => {
    const monthKey = row.iso.slice(0, 7);
    if (!byMonth.has(monthKey)) {
      byMonth.set(monthKey, { profit: 0, baseStart: undefined, finalEnd: undefined });
    }

    const entry = byMonth.get(monthKey)!;
    if (row.profit !== undefined) entry.profit += row.profit;
    if (entry.baseStart === undefined && row.baseBalance !== undefined && row.baseBalance > 0) {
      entry.baseStart = row.baseBalance;
    }
    if (row.finalBalance !== undefined && row.finalBalance > 0) {
      entry.finalEnd = row.finalBalance;
      lastKnownFinal = row.finalBalance;
    }
    if ((row.increment ?? 0) > 0 && row.incrementReturnPct !== undefined) {
      entry.hasIncrementReturnOverride = true;
    }
    if ((row.decrement ?? 0) > 0 && row.decrementReturnPct !== undefined) {
      entry.hasDecrementReturnOverride = true;
    }
    if ((row.decrement ?? 0) > 0) entry.hasDecrement = true;
    const manualReturnPct = normalizeMonthlyReturnPct(row.manualProfitPct);
    if (manualReturnPct !== undefined) {
      entry.manualReturnAdjustment = (entry.manualReturnAdjustment ?? 0) + manualReturnPct;
    }
  });

  const monthlyStats: MonthlyStatPoint[] = [];

  trackedMonths.forEach((monthKey) => {
    const year = Number.parseInt(monthKey.slice(0, 4), 10);
    const month = Number.parseInt(monthKey.slice(5, 7), 10);
    const derivedEntry = byMonth.get(monthKey);
    const historyEntry = monthlyHistory[monthKey];
    const normalizedHistoryReturn = normalizeMonthlyReturnPct(historyEntry?.returnPct);
    const standaloneContributionReturn = getStandaloneContributionReturnForMonth(
      movementsFromRows,
      monthlyHistory,
      monthKey
    );
    const effectiveHistoryReturn = standaloneContributionReturn ?? normalizedHistoryReturn;
    const monthlyTwr = twrByMonth.get(monthKey);
    const hasManualReturnAdjustment = Math.abs(derivedEntry?.manualReturnAdjustment ?? 0) > 0.0000001;
    const hasCustomFlowReturn =
      monthKey >= '2026-04' &&
      effectiveHistoryReturn !== undefined &&
      (derivedEntry?.hasIncrementReturnOverride === true || derivedEntry?.hasDecrementReturnOverride === true);

    let profit = derivedEntry?.profit ?? 0;
    let baseStart = derivedEntry?.baseStart;
    let finalEnd = derivedEntry?.finalEnd;

    if ((baseStart === undefined || baseStart === 0) && monthlyStats.length > 0) {
      const prevWithBalance = [...monthlyStats].reverse().find((item) => item.endBalance > 0);
      baseStart = prevWithBalance?.endBalance;
    }

    if ((baseStart === undefined || baseStart === 0) && finalEnd !== undefined && finalEnd > 0) {
      baseStart = Math.max(1, finalEnd - profit);
    }

    if (historyEntry?.finalBalance !== undefined && !hasManualReturnAdjustment && !hasCustomFlowReturn) {
      finalEnd = historyEntry.finalBalance;
    }

    const canUseHistoryReturn = canHonorMonthlyHistoryReturn(baseStart, historyEntry);
    if (forceHistoryReturn && effectiveHistoryReturn !== undefined) {
      if (hasManualReturnAdjustment && derivedEntry) {
        // El % manual se suma al TWR visible del cliente, pero el saldo/profit
        // se conserva derivado de la ficha para no afectar al general.
      } else if (hasCustomFlowReturn) {
        // Desde abril 2026, si una aportacion tiene rentabilidad propia, el saldo
        // se conserva derivado de la ficha: posicion inicial x rentabilidad mensual
        // + aportacion x rentabilidad propia.
      } else if (historyEntry?.finalBalance !== undefined && effectiveHistoryReturn > -1) {
        finalEnd = historyEntry.finalBalance;
        baseStart = historyEntry.finalBalance / (1 + effectiveHistoryReturn);
        profit = historyEntry.finalBalance - baseStart;
      } else if (derivedEntry?.hasDecrement) {
        // Mes con retirada: lo retirado ya no da beneficio ese mes. Se conserva el beneficio de la ficha
        // (antes salia saldo inicial x rentabilidad, de mas, y no cuadraba con el saldo final).
      } else if (derivedEntry?.hasIncrementReturnOverride) {
        // El historico fija la rentabilidad mensual, pero cada ingreso con override
        // aporta su propio beneficio en euros; conservamos el saldo/profit derivado.
      } else {
        if ((baseStart === undefined || baseStart === 0) && finalEnd !== undefined && finalEnd > 0 && effectiveHistoryReturn > -1) {
          baseStart = finalEnd / (1 + effectiveHistoryReturn);
        }
        if (baseStart !== undefined && baseStart > 0) {
          profit = baseStart * effectiveHistoryReturn;
          if (finalEnd === undefined || finalEnd === 0) {
            finalEnd = baseStart + profit;
          }
        }
      }
    } else if (canUseHistoryReturn && historyEntry?.finalBalance !== undefined && normalizedHistoryReturn !== undefined) {
      baseStart = historyEntry.finalBalance / (1 + normalizedHistoryReturn);
      profit = historyEntry.finalBalance - baseStart;
    }

    const safeBase = baseStart ?? 0;
    const simpleProfitPct = safeBase > 0 ? profit / safeBase : 0;
    const shouldUseHistoryReturn =
      effectiveHistoryReturn !== undefined &&
      (
        standaloneContributionReturn !== undefined ||
        forceHistoryReturn ||
        canUseHistoryReturn ||
        derivedEntry?.hasIncrementReturnOverride ||
        derivedEntry?.hasDecrementReturnOverride
      );
    const baseProfitPct = shouldUseHistoryReturn ? effectiveHistoryReturn : monthlyTwr ?? simpleProfitPct;
    const profitPct = baseProfitPct + (shouldUseHistoryReturn ? derivedEntry?.manualReturnAdjustment ?? 0 : 0);
    const hasData = !!derivedEntry || hasMonthlyHistoryValue(historyEntry);

    if (finalEnd !== undefined && finalEnd > 0) {
      lastKnownFinal = finalEnd;
    }

    monthlyStats.push({
      monthKey,
      month: MONTH_NAMES[month - 1],
      monthLabel: `${MONTH_NAMES[month - 1]} ${year}`,
      monthNum: month,
      profit,
      profitPct: profitPct * 100,
      simpleProfitPct: simpleProfitPct * 100,
      endBalance: finalEnd ?? 0,
      hasData
    });
  });

  let running = lastKnownFinal;
  const patrimonioEvolution = monthlyStats.map((item) => {
    if (item.endBalance > 0) {
      running = item.endBalance;
      return { month: item.month, monthLabel: item.monthLabel, balance: item.endBalance, hasData: true };
    }

    return { month: item.month, monthLabel: item.monthLabel, balance: undefined, hasData: false };
  });

  const monthlyWithData = monthlyStats.filter((item) => item.hasData && (item.profit !== 0 || item.profitPct !== 0 || item.endBalance !== 0));

  return {
    monthlyStats,
    patrimonioEvolution,
    lastMonth: monthlyWithData.length > 0 ? monthlyWithData[monthlyWithData.length - 1] : null
  };
}

export function buildMonthlyStatsForYear(
  rows: ClientDayRow[],
  monthlyHistory: Record<string, MonthlyHistoryEntry>,
  year: number,
  options: MonthlyStatsOptions = {}
): MonthlyStatsResult {
  const monthKeys = Array.from({ length: 12 }, (_, index) => `${year}-${String(index + 1).padStart(2, '0')}`);
  return buildMonthlyStatsForMonths(rows, monthlyHistory, monthKeys, options);
}
