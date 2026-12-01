import { expect, test } from '@playwright/test';
import { buildClientReportData, getLastClosedMonth } from '../src/utils/clientReport';
import { buildPendingCashMovements } from '../src/utils/pendingCashMovements';
import { buildSnapshot } from '../src/utils/snapshot';
import type { MonthlyHistoryEntry, Movement } from '../src/types';

// Datos inventados: nada de clientes reales.
const ID = 'client-090';
const OTHER = 'client-091';

const report = (
  movements: Record<string, Movement>,
  history: Record<string, MonthlyHistoryEntry>,
  closed = true
) => {
  const movementsByClient = { [ID]: movements, [OTHER]: { '2026-09-01': { increment: 50_000 } } };
  const historyByClient = { [ID]: history, [OTHER]: history };
  const snapshot = buildSnapshot({}, movementsByClient, historyByClient);
  const closedThrough = closed ? getLastClosedMonth(historyByClient) : undefined;
  return buildClientReportData(ID, 'all', {}, snapshot, historyByClient, undefined, closedThrough)!;
};
const round = (value: number) => Math.round(value * 100) / 100;
const shownMonths = (data: ReturnType<typeof report>) =>
  data.monthlyStats.filter((item) => item.hasData && (item.profit || item.profitPct || item.endBalance));

test('a movement in a month without a return is not shown as a month at 0 %, only as provisional', () => {
  const movements = { '2026-09-01': { increment: 100_000 }, '2026-11-01': { decrement: 5_000 } };
  const history = { '2026-09': { returnPct: 0.02 }, '2026-10': { returnPct: 0.05 } };

  // Antes: noviembre salia como un mes al 0 %.
  expect(shownMonths(report(movements, history, false)).map((item) => item.monthKey)).toContain('2026-11');

  const data = report(movements, history);
  expect(shownMonths(data).map((item) => item.monthKey)).toEqual(['2026-09', '2026-10']);
  expect(round(data.saldo)).toBe(107_100);
  expect(data.decrementos).toBe(0);
  expect(data.movements.map((item) => item.iso)).toEqual(['2026-09-01']);
  // El cliente ve la retirada como provisional: 107.100 - 5.000.
  expect(buildPendingCashMovements(movements, data.movements)).toEqual([{ iso: '2026-11-01', type: 'decrement', amount: 5_000 }]);

  // Cuando se pone la rentabilidad de noviembre, ya es un mes normal: 102.100 x 1 %.
  const closedNovember = report(movements, { ...history, '2026-11': { returnPct: 0.01 } });
  expect(shownMonths(closedNovember).map((item) => item.monthKey)).toEqual(['2026-09', '2026-10', '2026-11']);
  expect(round(closedNovember.saldo)).toBe(103_121);
  expect(buildPendingCashMovements(movements, closedNovember.movements)).toEqual([]);
});

test('an extra contribution in the middle of the month without its own return earns 0 % that month', () => {
  const history = { '2026-09': { returnPct: 0.02 }, '2026-10': { returnPct: 0.05 } };
  const october = (data: ReturnType<typeof report>) => shownMonths(data).find((item) => item.monthKey === '2026-10')!;

  // Dia 15 sin % propio: los 10.000 no ganan nada. 102.000 x 5 % = 5.100 y el saldo cuadra.
  const midMonth = report({ '2026-09-01': { increment: 100_000 }, '2026-10-15': { increment: 10_000 } }, history);
  expect(round(october(midMonth).profit)).toBe(5_100);
  expect(october(midMonth).profitPct).toBeCloseTo(5, 6);
  expect(round(midMonth.saldo)).toBe(102_000 + 10_000 + 5_100);

  // Con % propio, manda el suyo: 5.100 + 10.000 x 2,5 %.
  const ownReturn = report({ '2026-09-01': { increment: 100_000 }, '2026-10-15': { increment: 10_000, incrementReturnPct: 0.025 } }, history);
  expect(round(october(ownReturn).profit)).toBe(5_350);

  // El dia 1 gana el mes entero, como siempre: 112.000 x 5 %.
  const firstDay = report({ '2026-09-01': { increment: 100_000 }, '2026-10-01': { increment: 10_000 } }, history);
  expect(round(october(firstDay).profit)).toBe(5_600);

  // La primera aportacion de un cliente nuevo no cambia: gana la rentabilidad de su mes.
  const newClient = report({ '2026-10-15': { increment: 10_000 } }, { '2026-10': { returnPct: 0.05 } });
  expect(round(october(newClient).profit)).toBe(500);

  // Si el mismo dia entra y sale lo mismo, se compensa: 102.000 x 5 %.
  const sameDay = report({ '2026-09-01': { increment: 100_000 }, '2026-10-10': { increment: 10_000, decrement: 10_000 } }, history);
  expect(round(october(sameDay).profit)).toBe(5_100);

  // Antes de abril 2026 no cambia nada.
  const old = report(
    { '2025-09-01': { increment: 100_000 }, '2025-10-15': { increment: 10_000 } },
    { '2025-09': { returnPct: 0.02 }, '2025-10': { returnPct: 0.05 } }
  );
  expect(round(old.saldo)).toBe(117_600);
});
