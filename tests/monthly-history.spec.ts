import { expect, test } from '@playwright/test';
import {
  buildMonthlyStatsForMonths,
  getClientMonthReturnPct,
  getStandaloneContributionReturnForMonth
} from '../src/utils/monthlyHistory';
import { buildSnapshot } from '../src/utils/snapshot';

test('uses the contribution return for a new client first month', () => {
  const result = getStandaloneContributionReturnForMonth(
    {
      '2026-09-18': { increment: 30_000, incrementReturnPct: 0.0193 }
    },
    {
      '2026-09': { returnPct: 0.0584 }
    },
    '2026-09'
  );

  expect(result).toBeCloseTo(0.0193, 10);
});

test('weights multiple first-month contributions by invested capital', () => {
  const result = getStandaloneContributionReturnForMonth(
    {
      '2026-09-05': { increment: 20_000, incrementReturnPct: 0.03 },
      '2026-09-20': { increment: 10_000, incrementReturnPct: 0.01 }
    },
    {},
    '2026-09'
  );

  expect(result).toBeCloseTo(700 / 30_000, 10);
});

test('keeps the monthly return for an existing client with a later contribution', () => {
  const result = getStandaloneContributionReturnForMonth(
    {
      '2026-08-01': { increment: 50_000 },
      '2026-09-18': { increment: 15_000, incrementReturnPct: 0.0193 }
    },
    {
      '2026-08': { returnPct: 0.04 },
      '2026-09': { returnPct: 0.0584 }
    },
    '2026-09'
  );

  expect(result).toBeUndefined();
});

test('keeps the monthly return when the first contribution has no custom return', () => {
  const result = getStandaloneContributionReturnForMonth(
    {
      '2026-09-01': { increment: 38_000 }
    },
    {
      '2026-09': { returnPct: 0.0584 }
    },
    '2026-09'
  );

  expect(result).toBeUndefined();
});

test('calculates a new client first month from its contribution return end to end', () => {
  const movements = {
    'client-019': {
      '2026-09-18': { increment: 30_000, incrementReturnPct: 0.0193 }
    }
  };
  const history = {
    'client-019': {
      '2026-09': { returnPct: 0.0584 }
    }
  };
  const snapshot = buildSnapshot({}, movements, history);
  const rows = snapshot.clientRowsById['client-019'];
  const monthEnd = rows.find((row) => row.iso === '2026-09-30');
  const stats = buildMonthlyStatsForMonths(rows, history['client-019'], ['2026-09'], {
    forceHistoryReturn: true
  }).monthlyStats[0];

  expect(monthEnd?.profit).toBeCloseTo(579, 8);
  expect(monthEnd?.profitPct).toBeCloseTo(0.0193, 10);
  expect(monthEnd?.finalBalance).toBeCloseTo(30_579, 8);
  expect(stats.profit).toBeCloseTo(579, 8);
  expect(stats.profitPct).toBeCloseTo(1.93, 8);
  expect(stats.endBalance).toBeCloseTo(30_579, 8);
});

test('keeps the general return for existing capital and the custom return for a later contribution', () => {
  const movements = {
    'client-019': {
      '2026-08-01': { increment: 50_000 },
      '2026-09-18': { increment: 15_000, incrementReturnPct: 0.02 }
    }
  };
  const history = {
    'client-019': {
      '2026-08': { returnPct: 0 },
      '2026-09': { returnPct: 0.05 }
    }
  };
  const snapshot = buildSnapshot({}, movements, history);
  const rows = snapshot.clientRowsById['client-019'];
  const monthEnd = rows.find((row) => row.iso === '2026-09-30');
  const stats = buildMonthlyStatsForMonths(rows, history['client-019'], ['2026-08', '2026-09'], {
    forceHistoryReturn: true
  }).monthlyStats.find((point) => point.monthKey === '2026-09');

  expect(monthEnd?.profit).toBeCloseTo(2_800, 8);
  expect(monthEnd?.profitPct).toBeCloseTo(0.05, 10);
  expect(monthEnd?.finalBalance).toBeCloseTo(67_800, 8);
  expect(stats?.profit).toBeCloseTo(2_800, 8);
  expect(stats?.profitPct).toBeCloseTo(5, 8);
  expect(stats?.endBalance).toBeCloseTo(67_800, 8);
});

test('admin client page uses the own return of a client who started that month, not the general one', () => {
  // Cliente que entra el 8 de octubre con 4,42 % propio; el historico del mes tiene la general (5,18 %).
  const movements = { '2026-10-08': { increment: 30_000, incrementReturnPct: 0.0442 } };
  const history = { '2026-10': { returnPct: 0.0518 } };
  expect(getClientMonthReturnPct(movements, history, '2026-10')).toBeCloseTo(0.0442, 10);
  // El mes siguiente ya no es su primer mes: manda la del historico.
  expect(getClientMonthReturnPct(movements, { ...history, '2026-11': { returnPct: 0.03 } }, '2026-11')).toBeCloseTo(0.03, 10);
  // Cliente con meses anteriores: la general del historico.
  expect(getClientMonthReturnPct({ '2026-09-01': { increment: 10_000 }, ...movements }, history, '2026-10')).toBeCloseTo(0.0518, 10);
});

test('a withdrawal month shows the same profit to the client as on the admin page, and it matches the balance', () => {
  // Datos inventados: 100.000 en octubre, retira 4.000 el 2 de noviembre; noviembre al 5 %.
  const movements = {
    'client-090': {
      '2026-10-01': { increment: 100_000 },
      '2026-11-02': { decrement: 4_000 }
    }
  };
  const history = { 'client-090': { '2026-10': { returnPct: 0 }, '2026-11': { returnPct: 0.05 } } };
  const snapshot = buildSnapshot({}, movements, history);
  const rows = snapshot.clientRowsById['client-090'];
  const months = ['2026-10', '2026-11'];
  const client = buildMonthlyStatsForMonths(rows, history['client-090'], months, { forceHistoryReturn: true })
    .monthlyStats.find((point) => point.monthKey === '2026-11');
  const admin = buildMonthlyStatsForMonths(rows, history['client-090'], months)
    .monthlyStats.find((point) => point.monthKey === '2026-11');

  // Lo retirado ya no da beneficio ese mes: 96.000 x 5 % = 4.800 (antes el cliente veia 5.000).
  expect(client?.profit).toBeCloseTo(4_800, 6);
  expect(client?.profit).toBeCloseTo(admin?.profit ?? 0, 6);
  expect(client?.profitPct).toBeCloseTo(5, 8);
  expect(client?.endBalance).toBeCloseTo(100_000 - 4_000 + 4_800, 6);
});
