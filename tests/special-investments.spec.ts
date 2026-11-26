import { expect, test, type Page } from '@playwright/test';
import {
  buildClientSpecialInvestments,
  buildSpecialKpis,
  buildSpecialOnlyWrites,
  findConflict,
  sanitizeSpecialState,
  settleParticipant,
  toFirestoreSpecialState,
  type SpecialInvestmentsState
} from '../src/utils/specialInvestments';
import { buildAnnualReport } from '../src/utils/annualReturns';

// Inversiones especiales: operaciones temporales aparte de la cuenta normal. Todo con datos inventados.

const STATE: SpecialInvestmentsState = {
  investments: [
    {
      id: 'esp-a', name: 'Caída marzo', startIso: '2026-03-09', commissionPct: 8, createdAt: 1,
      participants: [{ clientId: 'client-901', amount: 10000 }, { clientId: 'client-902', amount: 5000 }],
      closeIso: '2026-03-27', returnPct: 10
    },
    {
      id: 'esp-b', name: 'Oportunidad abril', startIso: '2026-04-02', commissionPct: null, createdAt: 2,
      participants: [{ clientId: 'client-903', amount: 8000 }]
    }
  ]
};

test('settlement: capital + profit - commission on the profit', async ({}, testInfo) => {
  test.skip(testInfo.project.name !== 'ipad-mini', 'No depende de la pantalla.');
  expect(settleParticipant(10000, 10, 8)).toEqual({ amount: 10000, profit: 1000, commission: 80, netProfit: 920, returned: 10920 });
  expect(settleParticipant(10000, 10, null)).toEqual({ amount: 10000, profit: 1000, commission: 0, netProfit: 1000, returned: 11000 });
  // Con perdida no hay comision.
  expect(settleParticipant(10000, -3, 8)).toEqual({ amount: 10000, profit: -300, commission: 0, netProfit: -300, returned: 9700 });
});

test('a client can only be in one special investment at a time', async ({}, testInfo) => {
  test.skip(testInfo.project.name !== 'ipad-mini', 'No depende de la pantalla.');
  const overlapping = { id: 'esp-c', name: 'Otra', startIso: '2026-03-20', commissionPct: null, createdAt: 3, participants: [] };
  expect(findConflict(STATE, 'client-901', overlapping)?.id).toBe('esp-a');
  const after = { ...overlapping, startIso: '2026-03-28' };
  expect(findConflict(STATE, 'client-901', after)).toBeNull();
  // La abierta no tiene fin: cualquier fecha posterior choca.
  expect(findConflict(STATE, 'client-903', { ...overlapping, startIso: '2026-09-01' })?.id).toBe('esp-b');
  // Varias abiertas a la vez con clientes distintos, sin problema.
  expect(findConflict(STATE, 'client-904', { ...overlapping, startIso: '2026-04-05' })).toBeNull();
});

test('what each client receives never includes the commission % or the return %', async ({}, testInfo) => {
  test.skip(testInfo.project.name !== 'ipad-mini', 'No depende de la pantalla.');
  const published = buildClientSpecialInvestments(STATE, 'client-901');
  expect(published).toEqual([{
    id: 'esp-a', name: 'Caída marzo', startIso: '2026-03-09', amount: 10000, status: 'closed', closeIso: '2026-03-27',
    profit: 1000, commission: 80, netProfit: 920, returned: 10920
  }]);
  expect(JSON.stringify(published)).not.toMatch(/commissionPct|returnPct|rate/);
  expect(buildClientSpecialInvestments(STATE, 'client-903')).toEqual([
    { id: 'esp-b', name: 'Oportunidad abril', startIso: '2026-04-02', amount: 8000, status: 'open' }
  ]);
  expect(buildClientSpecialInvestments(STATE, 'client-999')).toEqual([]);
  // Se guarda en Firebase sin campos vacios y se vuelve a leer igual.
  expect(sanitizeSpecialState(toFirestoreSpecialState(STATE))).toEqual(STATE);
});

test('publishing from the special tab only writes the special investments', async ({}, testInfo) => {
  test.skip(testInfo.project.name !== 'ipad-mini', 'No depende de la pantalla.');
  const enabled = (clientId: string) => clientId === 'client-901' || clientId === 'client-904';
  const writes = buildSpecialOnlyWrites(['client-901', 'client-902', 'client-904'], new Set(['client-901', 'client-902']), enabled, STATE);
  // client-902 no tiene la pestaña; client-904 no tiene informe publicado: no se toca ninguno de los dos.
  expect(writes.map((write) => write.clientId)).toEqual(['client-901']);
  // Solo el campo de inversiones especiales, nada de saldos ni meses.
  expect(Object.keys(writes[0].data)).toEqual(['specialInvestments']);
  expect(writes[0].data.specialInvestments).toEqual(buildClientSpecialInvestments(STATE, 'client-901'));
});

test('admin KPIs of special investments are kept apart', async ({}, testInfo) => {
  test.skip(testInfo.project.name !== 'ipad-mini', 'No depende de la pantalla.');
  const kpis = buildSpecialKpis(STATE);
  expect(kpis.openCount).toBe(1);
  expect(kpis.capitalNow).toBe(8000);
  expect(kpis.closedCapital).toBe(15000);
  expect(kpis.closedProfit).toBe(1500);
  expect(kpis.commissionEarned).toBe(120);
  expect(kpis.returnedTotal).toBe(16380);
});

test('fiscal report adds the net profit (profit - commission) in the year it is returned', async ({}, testInfo) => {
  test.skip(testInfo.project.name !== 'ipad-mini', 'No depende de la pantalla.');
  const base = {
    months: [{ month: 'Mar 2026', profit: 500, profitPct: 1, endBalance: 50500 }],
    movements: [{ iso: '2026-01-05', type: 'increment' as const, amount: 50000 }],
    openingCapital: 0,
    commissions: null,
    year: 2026,
    method: 'proportional' as const,
    special: [{ id: 'esp-a', name: 'Caída marzo', closeIso: '2026-03-27', netProfit: 920 }]
  };
  const all = buildAnnualReport({ ...base, mode: 'all' });
  expect(all.headline).toBe(1420);
  expect(all.specialNetProfit).toBe(920);
  const withdrawn = buildAnnualReport({ ...base, mode: 'withdrawn' });
  expect(withdrawn.headline).toBe(920);
  expect(buildAnnualReport({ ...base, mode: 'all', year: 2025 }).specialNetProfit).toBe(0);
});

// --- Pestaña del admin (sin Firebase: guarda en memoria) ---

const mountAdmin = async (page: Page) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const React = (await import('/node_modules/.vite/deps/react.js' as string)).default;
    const RDC = await import('/node_modules/.vite/deps/react-dom_client.js' as string);
    const createRoot = RDC.createRoot ?? RDC.default.createRoot;
    const { AdminSpecialInvestmentsView } = await import('/src/components/AdminSpecialInvestments.tsx' as string);
    const root = document.getElementById('root')!;
    root.innerHTML = '';
    const clients = [
      { id: 'client-901', label: 'Cliente Prueba A' },
      { id: 'client-902', label: 'Cliente Prueba B' }
    ];
    const Host = () => {
      const [state, setState] = React.useState({ investments: [] });
      (window as unknown as { specialState: unknown }).specialState = state;
      return React.createElement(AdminSpecialInvestmentsView, {
        clients,
        state,
        todayIso: '2026-03-09',
        onUpdate: async (change: (current: unknown) => unknown) => { setState((current: never) => change(current) as never); }
      });
    };
    createRoot(root).render(React.createElement(Host));
  });
};

test('admin creates a special investment, cannot put a client in two, and closes it', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'ipad-mini', 'Checked once on a representative viewport.');
  await page.setViewportSize({ width: 1300, height: 1000 });
  await mountAdmin(page);
  page.on('dialog', (dialog) => { void dialog.accept(); });

  await page.getByRole('button', { name: '+ Nueva inversión especial' }).click();
  await page.getByLabel('Nombre').fill('Caída marzo');
  await page.getByLabel('Comisión').selectOption('8');
  await page.getByLabel('Cliente 1', { exact: true }).selectOption('client-901');
  await page.getByLabel('Cantidad del cliente 1 (€)').fill('10.000');
  await page.getByRole('button', { name: '+ Añadir cliente' }).click();
  await page.getByLabel('Cliente 2', { exact: true }).selectOption('client-902');
  await page.getByLabel('Cantidad del cliente 2 (€)').fill('5.000');
  await page.getByRole('button', { name: 'Crear' }).click();

  const open = page.getByRole('region', { name: 'Abiertas' });
  await expect(open).toContainText('Caída marzo');
  await expect(open).toContainText('Comisión 8 % del beneficio');
  await expect(open).toContainText('15.000,00 €');

  // Otra a la vez con el mismo cliente: no deja.
  await page.getByRole('button', { name: '+ Nueva inversión especial' }).click();
  await page.getByLabel('Nombre').fill('Otra');
  await page.getByLabel('Cliente 1', { exact: true }).selectOption('client-901');
  await page.getByLabel('Cantidad del cliente 1 (€)').fill('1.000');
  await page.getByRole('button', { name: 'Crear' }).click();
  await expect(page.getByRole('alert')).toHaveText('Cliente Prueba A ya está en «Caída marzo» en esas fechas.');
  await page.getByRole('button', { name: 'Cancelar' }).click();

  // Cerrar: vista previa de lo que se devuelve a cada uno.
  await open.getByRole('button', { name: 'Cerrar inversión' }).click();
  await page.getByLabel('Rentabilidad de la operación (%)').fill('10');
  const preview = open.locator('.si-close table');
  await expect(preview.locator('tbody tr').first()).toContainText(['Cliente Prueba A']);
  await expect(preview.locator('tbody tr').first()).toContainText('10.920,00 €');
  await expect(preview.locator('tbody tr').nth(1)).toContainText('5.460,00 €');
  await page.getByRole('button', { name: 'Confirmar cierre' }).click();

  const closed = page.getByRole('region', { name: 'Cerradas' });
  await expect(closed).toContainText('Rentabilidad +10,00 %');
  await expect(closed.locator('tfoot')).toContainText('16.380,00 €');
  await expect(page.getByRole('region', { name: 'Abiertas' })).toContainText('No hay ninguna inversión especial abierta.');

  const saved = await page.evaluate(() => (window as unknown as { specialState: SpecialInvestmentsState }).specialState);
  expect(saved.investments).toHaveLength(1);
  expect(saved.investments[0]).toMatchObject({ name: 'Caída marzo', commissionPct: 8, closeIso: '2026-03-09', returnPct: 10 });
});

// --- Lo que ve el cliente ---

const mountClient = async (page: Page, lang: 'es' | 'ca', withSpecial = true) => {
  await page.goto('/');
  await page.evaluate(async ({ harnessPath, language, special }) => {
    const harness = await import(/* @vite-ignore */ harnessPath);
    harness.mountReportViewInLang(language, 13, 'client-001', true, special ? harness.SAMPLE_SPECIAL : []);
  }, { harnessPath: '/tests/fixtures/report-view-harness.tsx', language: lang, special: withSpecial });
  await expect(page.locator('.report-pro-wide-sheet')).toBeVisible();
};

test('client sees his normal account by default and the special investment in its own tab', async ({ page }, testInfo) => {
  test.skip(!['ipad-mini', 'iphone-13'].includes(testInfo.project.name), 'Tablet y móvil.');
  if (testInfo.project.name === 'ipad-mini') await page.setViewportSize({ width: 1440, height: 1000 });
  await mountClient(page, 'es');

  const tabs = page.getByRole('group', { name: 'Qué quieres ver' });
  await expect(tabs.getByRole('button', { name: 'Mi cuenta' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-tour="resumen"]')).toBeVisible();

  await tabs.getByRole('button', { name: 'Inversión especial' }).click();
  await expect(page.locator('[data-tour="resumen"]')).toHaveCount(0);
  const cards = page.locator('.sip-card');
  await expect(cards.nth(0)).toContainText('Oportunidad abril 2026');
  await expect(cards.nth(0)).toContainText('En curso');
  await expect(cards.nth(0)).toContainText('8.000,00 €');
  await expect(cards.nth(0)).not.toContainText('Total devuelto');
  await expect(cards.nth(1)).toContainText('Finalizada');
  const breakdown = cards.nth(1).locator('.sip-breakdown');
  await expect(breakdown.locator('tr')).toHaveText([
    'Capital aportado10.000,00 €',
    'Beneficio+1.000,00 €',
    'Comisión de éxito-80,00 €',
    'Total devuelto10.920,00 €'
  ]);
  // Nunca el % de comision ni la rentabilidad.
  const text = await page.locator('.sip-root').innerText();
  expect(text).not.toContain('%');
  await expect(page.locator('.sip-movements tbody tr')).toHaveText([
    '02/04/2026Aportación8.000,00 €',
    '27/03/2026Devolución10.920,00 €',
    '09/03/2026Aportación10.000,00 €'
  ]);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(overflow).toBe(false);

  // Justificante de la devolucion: desglose sin %.
  await cards.nth(1).getByRole('button', { name: 'Justificante de la devolución' }).click();
  const dialog = page.getByRole('dialog', { name: 'Justificante de operación' });
  await expect(dialog.locator('.mr-compact')).toContainText('Devolución · Inversión especial');
  await expect(dialog.locator('.mr-compact')).toContainText('10.920,00 €');
  await expect(dialog.locator('.mr-compact')).toContainText('80,00 €');
  for (const pageText of await dialog.locator('.mr-page').allInnerTexts()) expect(pageText).not.toContain('%');
});

test('clients without special investments see no tabs at all', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'ipad-mini', 'Checked once.');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await mountClient(page, 'es', false);
  await expect(page.getByRole('group', { name: 'Qué quieres ver' })).toHaveCount(0);
  await expect(page.locator('[data-tour="resumen"]')).toBeVisible();
});

test('special investment tab in Catalan', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'ipad-mini', 'Checked once.');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await mountClient(page, 'ca');
  const tabs = page.getByRole('group', { name: 'Què vols veure' });
  await expect(tabs.getByRole('button')).toHaveText(['El meu compte', 'Inversió especial']);
  await tabs.getByRole('button', { name: 'Inversió especial' }).click();
  await expect(page.locator('.sip-card').nth(0)).toContainText('En curs');
  await expect(page.locator('.sip-card').nth(1)).toContainText('Total retornat');
  await expect(page.locator('.sip-movements tbody tr').nth(1)).toContainText('Devolució');
});
