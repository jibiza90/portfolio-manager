import { expect, test, type Page } from '@playwright/test';
import { buildPublicationDiff } from '../src/utils/publicationDiff';
import { buildClientReportData, toClientReportPayload } from '../src/utils/clientReport';
import { buildSnapshot } from '../src/utils/snapshot';
import type { MonthlyHistoryEntry, Movement } from '../src/types';

// Datos inventados: nada de clientes reales.
const plain = (lines: string[]) => lines.map((line) => line.replace(/\s/g, ' '));
const reportFor = (movements: Record<string, Movement>, history: Record<string, MonthlyHistoryEntry>) => {
  const snapshot = buildSnapshot({}, { 'client-090': movements }, { 'client-090': history });
  return toClientReportPayload(buildClientReportData('client-090', 'all', {}, snapshot, { 'client-090': history })!);
};

test('pending changes list what each client will see differently', () => {
  const before = reportFor(
    { '2026-09-01': { increment: 10_000 } },
    { '2026-09': { returnPct: 0.02 }, '2026-10': { returnPct: 0.03 } }
  );
  const after = reportFor(
    { '2026-09-01': { increment: 10_000 }, '2026-11-10': { decrement: 1_000 } },
    { '2026-09': { returnPct: 0.02 }, '2026-10': { returnPct: 0.01 }, '2026-11': { returnPct: 0.02 } }
  );
  const changes = buildPublicationDiff({
    clientIds: ['client-090', 'client-091', 'client-092'],
    published: {
      'client-090': { clientName: 'Ana Prueba', report: before, specialInvestments: [] },
      'client-091': { clientName: 'Berta Prueba', report: before, specialInvestments: [{ id: 'x', name: 'Local', startIso: '2026-10-01', amount: 5_000, status: 'open' }] }
    },
    next: {
      'client-090': { clientName: 'Ana Prueba', report: after, specialInvestments: [] },
      'client-091': {
        clientName: 'Berta Prueba',
        report: before,
        specialInvestments: [{ id: 'x', name: 'Local', startIso: '2026-10-01', amount: 5_000, status: 'closed', closeIso: '2026-11-20', netProfit: 400, returned: 5_400 }]
      },
      'client-092': { clientName: 'Carla Prueba', report: null, specialInvestments: [] }
    }
  });

  expect(changes.map((item) => item.clientId)).toEqual(['client-090', 'client-091']);
  expect(plain(changes[0].lines)).toEqual([
    'Saldo: 10.506,00 € → 9.488,04 €.',
    'Oct 2026: beneficio 306,00 € → 102,00 € · rentabilidad 3,00 % → 1,00 % · saldo a final de mes 10.506,00 € → 10.302,00 €.',
    'Mes nuevo, Nov 2026: beneficio 186,04 € (2,00 %), saldo a final de mes 9.488,04 €.',
    'Retirada nueva del 10/11/2026: 1.000,00 €.'
  ]);
  expect(plain(changes[1].lines)).toEqual([
    'Operación puntual «Local»: se cierra el 20/11/2026 · beneficio 0 € → 400,00 € · devolución 0 € → 5.400,00 €.'
  ]);

  const onlySpecial = buildPublicationDiff({
    clientIds: ['client-090', 'client-091'],
    published: { 'client-090': { report: before }, 'client-091': { report: before, specialInvestments: [] } },
    next: { 'client-090': { report: after }, 'client-091': { report: after, specialInvestments: [{ id: 'y', name: 'Nave', startIso: '2026-11-02', amount: 2_000, status: 'open' }] } },
    only: 'special'
  });
  expect(onlySpecial.map((item) => item.clientId)).toEqual(['client-091']);
  expect(plain(onlySpecial[0].lines)).toEqual(['Operación puntual nueva, «Nave»: 2.000,00 €.']);
});

const mountPanel = async (page: Page, empty: boolean) => {
  await page.goto('/');
  await page.evaluate(async (isEmpty) => {
    const React = (await import('/node_modules/.vite/deps/react.js' as string)).default;
    const RDC = await import('/node_modules/.vite/deps/react-dom_client.js' as string);
    const createRoot = RDC.createRoot ?? RDC.default.createRoot;
    const { PendingChangesPanel } = await import('/src/components/PendingChangesPanel.tsx' as string);
    await import('/src/index.css' as string);
    const names: Record<string, string> = { 'client-090': 'Ana Prueba', 'client-091': 'Berta Prueba' };
    const root = document.getElementById('root')!;
    root.innerHTML = '';
    const section = document.createElement('section');
    section.className = 'client-publication-control glass-card has-pending';
    root.appendChild(section);
    createRoot(section).render(React.createElement(PendingChangesPanel, {
      load: async () => (isEmpty ? [] : [
        { clientId: 'client-091', lines: ['Operación puntual «Local»: se cierra el 20/11/2026 · beneficio 0 € → 400,00 €.'] },
        { clientId: 'client-090', lines: ['Saldo: 10.506,00 € → 9.403,10 €.', 'Retirada nueva del 10/11/2026: 1.000,00 €.'] }
      ]),
      nameOf: (id: string) => names[id] ?? id,
      emptyText: 'Ningún cliente verá ningún número distinto.'
    }));
  }, empty);
};

test('the publish bar can open the list of pending changes, also on a phone', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'ipad-mini', 'Checked once on a representative viewport.');
  for (const width of [1300, 375]) {
    await page.setViewportSize({ width, height: 800 });
    await mountPanel(page, false);
    const toggle = page.getByRole('button', { name: 'Ver qué cambia para cada cliente' });
    await expect(page.getByRole('region', { name: 'Cambios pendientes de publicar' })).toHaveCount(0);
    await toggle.click();
    const region = page.getByRole('region', { name: 'Cambios pendientes de publicar' });
    await expect(region).toContainText('2 clientes verán cambios al publicar:');
    await expect(region.locator('.pending-changes-list > li').first()).toContainText('Ana Prueba');
    await expect(region).toContainText('Retirada nueva del 10/11/2026: 1.000,00 €.');
    await page.screenshot({ path: testInfo.outputPath(`cambios-pendientes-${width}.png`), fullPage: true });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await page.getByRole('button', { name: 'Ocultar los cambios' }).click();
    await expect(region).toHaveCount(0);
  }
  await mountPanel(page, true);
  await page.getByRole('button', { name: 'Ver qué cambia para cada cliente' }).click();
  await expect(page.getByRole('region', { name: 'Cambios pendientes de publicar' })).toContainText('Ningún cliente verá ningún número distinto.');
});
