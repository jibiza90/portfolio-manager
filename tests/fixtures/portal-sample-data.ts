// Datos inventados para probar el area de cliente (nunca datos reales).
// Se construyen de forma coherente: saldo final = aportado - retirado + beneficio.
import type { ReportData } from '../../src/services/reportLinks';
import type { GeneralReferenceMonth } from '../../src/services/cloudPortfolio';
import type { ClientSpecialInvestment } from '../../src/utils/specialInvestments';
import type { PendingCashMovement } from '../../src/components/ReportView';

const SHORT = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

// Rentabilidad mensual (en %) de mayo 2025 a noviembre 2026.
const MONTHLY_RETURNS: Array<[string, number]> = [
  ['2025-05', 1.42], ['2025-06', 0.87], ['2025-07', 1.96], ['2025-08', -0.64], ['2025-09', 1.21],
  ['2025-10', 2.08], ['2025-11', 0.93], ['2025-12', 1.57], ['2026-01', 2.34], ['2026-02', -1.12],
  ['2026-03', 1.68], ['2026-04', 1.05], ['2026-05', 2.41], ['2026-06', 0.76], ['2026-07', 1.33],
  ['2026-08', 0.58], ['2026-09', 1.87], ['2026-10', -0.42], ['2026-11', 1.64]
];

const MOVEMENTS: Array<{ iso: string; type: 'increment' | 'decrement'; amount: number }> = [
  { iso: '2025-05-02', type: 'increment', amount: 250000 },
  { iso: '2025-09-15', type: 'increment', amount: 75000 },
  { iso: '2026-01-20', type: 'decrement', amount: 30000 },
  { iso: '2026-05-08', type: 'increment', amount: 120000 },
  { iso: '2026-08-21', type: 'decrement', amount: 45000 },
  { iso: '2026-10-06', type: 'increment', amount: 60000 },
  { iso: '2026-10-27', type: 'decrement', amount: 15000 }
];

const BREAKDOWN_START = '2026-04';
const round2 = (value: number) => Math.round(value * 100) / 100;

export const monthLabel = (key: string) => `${SHORT[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;

export const buildSampleReport = (clientId = 'client-002', overrides: Partial<ReportData> = {}): ReportData => {
  let balance = 0;
  let totalProfit = 0;
  const monthlyStats: ReportData['monthlyStats'] = [];
  const breakdowns: NonNullable<ReportData['contributionBreakdowns']> = [];
  const movements: ReportData['movements'] = [];

  MONTHLY_RETURNS.forEach(([key, pct]) => {
    const rate = pct / 100;
    const monthMovements = MOVEMENTS.filter((movement) => movement.iso.startsWith(key));
    const opening = balance;
    const contributions = monthMovements.filter((movement) => movement.type === 'increment');
    const withdrawals = monthMovements.filter((movement) => movement.type === 'decrement');
    const totalIn = contributions.reduce((sum, movement) => sum + movement.amount, 0);
    const totalOut = withdrawals.reduce((sum, movement) => sum + movement.amount, 0);
    const initialCapital = Math.max(0, opening - totalOut);
    const initialProfit = round2(initialCapital * rate);
    const contributionRows = contributions.map((movement) => ({
      iso: movement.iso,
      amount: movement.amount,
      returnPct: round2(rate * 0.55 * 10000) / 10000,
      profit: round2(movement.amount * rate * 0.55)
    }));
    const withdrawalRows = withdrawals.map((movement) => ({
      iso: movement.iso,
      amount: movement.amount,
      returnPct: round2(rate * 0.45 * 10000) / 10000,
      profit: round2(movement.amount * rate * 0.45)
    }));
    const profit = round2(
      initialProfit
      + contributionRows.reduce((sum, row) => sum + row.profit, 0)
      + withdrawalRows.reduce((sum, row) => sum + row.profit, 0)
    );
    balance = round2(opening + totalIn - totalOut + profit);
    totalProfit = round2(totalProfit + profit);
    monthMovements.forEach((movement) => {
      movements.push({ iso: movement.iso, type: movement.type, amount: movement.amount, balance });
    });
    monthlyStats.push({ month: monthLabel(key), profit, profitPct: pct, endBalance: balance, hasData: true });
    if (key >= BREAKDOWN_START && monthMovements.length > 0) {
      breakdowns.push({
        month: monthLabel(key),
        openingCapital: opening,
        initialCapital,
        initialReturnPct: rate,
        initialProfit,
        contributions: contributionRows,
        withdrawals: withdrawalRows,
        totalProfit: profit
      });
    }
  });

  const incrementos = MOVEMENTS.filter((movement) => movement.type === 'increment').reduce((sum, movement) => sum + movement.amount, 0);
  const decrementos = MOVEMENTS.filter((movement) => movement.type === 'decrement').reduce((sum, movement) => sum + movement.amount, 0);
  const last = monthlyStats[monthlyStats.length - 1];
  const twr = MONTHLY_RETURNS.reduce((factor, [, pct]) => factor * (1 + pct / 100), 1) - 1;
  const fixedNow = new Date('2026-12-18T10:00:00').getTime();

  return {
    clientId,
    clientName: 'Cliente Demo',
    clientCode: 'demo1',
    incrementos,
    decrementos,
    saldo: last.endBalance,
    beneficioTotal: totalProfit,
    rentabilidad: round2((totalProfit / (incrementos - decrementos)) * 100),
    rentabilidadDisponible: true,
    beneficioUltimoMes: last.profit,
    rentabilidadUltimoMes: last.profitPct,
    twrYtd: twr,
    monthlyStats,
    patrimonioEvolution: monthlyStats.map((month) => ({ month: month.month, balance: month.endBalance, hasData: true })),
    movements,
    contributionBreakdowns: breakdowns,
    createdAt: fixedNow,
    expiresAt: fixedNow + 86400000,
    ...overrides
  };
};

export const SAMPLE_PENDING: PendingCashMovement[] = [
  { iso: '2026-12-05', type: 'increment', amount: 20000 },
  { iso: '2026-12-12', type: 'decrement', amount: 5000 }
];

export const SAMPLE_GENERAL_REFERENCE: GeneralReferenceMonth[] = MONTHLY_RETURNS.map(([key, pct]) => ({
  month: key,
  returnPct: round2(pct * 1.04) / 100
}));

export const SAMPLE_SPECIAL_INVESTMENTS: ClientSpecialInvestment[] = [
  { id: 'esp-2', name: 'Oportunidad noviembre 2026', startIso: '2026-11-04', amount: 25000, status: 'open' },
  { id: 'esp-1', name: 'Caída septiembre 2026', startIso: '2026-09-09', amount: 40000, status: 'closed', closeIso: '2026-10-02', profit: 3200, commission: 320, netProfit: 2880, returned: 42880 }
];
