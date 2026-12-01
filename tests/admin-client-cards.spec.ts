import { expect, test } from '@playwright/test';

// Ficha del admin con datos inventados y sin Firebase: los recuadros dicen lo mismo que vera el cliente.
test('admin sheet boxes: last closed month and the same accumulated return as the client', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'ipad-mini', 'Checked once.');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.route(/googleapis|firebaseio|cloudfunctions|firebaseapp/, (route) => route.abort());
  await page.route((url) => url.pathname === '/src/main.tsx', (route) => route.fulfill({ contentType: 'application/javascript', body: 'export {}' }));
  await page.goto('/');
  await page.evaluate(async () => {
    const React = (await import('/node_modules/.vite/deps/react.js' as string)).default;
    const RDC = await import('/node_modules/.vite/deps/react-dom_client.js' as string);
    const createRoot = RDC.createRoot ?? RDC.default.createRoot;
    await import('/src/index.css' as string);
    const App = (await import('/src/App.tsx' as string)).default;
    // La misma copia de los datos que usa la ficha (el servidor de desarrollo puede añadir ?t= a la direccion).
    const storeUrl = performance.getEntriesByType('resource').map((entry) => entry.name)
      .find((name) => name.includes('/src/store/portfolio.ts')) ?? '/src/store/portfolio.ts';
    const { usePortfolioStore } = await import(/* @vite-ignore */ storeUrl);
    const history = { '2026-09': { returnPct: 0.03 }, '2026-10': { returnPct: 0.05 }, '2026-11': { returnPct: 0.04 } };
    usePortfolioStore.getState().hydrate({
      finalByDay: {},
      movementsByClient: {
        // Retirada a mitad de octubre con su % hasta ese dia.
        'client-090': { '2026-09-01': { increment: 100000 }, '2026-10-15': { decrement: 20000, decrementReturnPct: 0.02 } },
        // Otro cliente ya con una retirada de diciembre (mes aun sin rentabilidad).
        'client-091': { '2026-09-01': { increment: 50000 }, '2026-12-01': { decrement: 1000 } }
      },
      monthlyHistoryByClient: { 'client-090': history, 'client-091': history }
    });
    createRoot(document.getElementById('root')!).render(React.createElement(App));
  });
  await page.locator('select').first().selectOption('client-090');
  const box = (label: string) => page.locator('.stat-card', { has: page.locator('.stat-label', { hasText: label }) }).first().locator('.stat-value');

  // Ultimo mes cerrado: noviembre. 87.550 x 4 % = 3.502 (no diciembre a 0).
  await expect(box('Beneficio mensual')).toHaveText(/3\.502,00\s€/);
  await expect(box('Rentabilidad mensual')).toHaveText(/4,00\s?%/);
  // Rentabilidad acumulada con el % de cada mes, como el cliente: 1,03 x 1,05 x 1,04 - 1 = 12,48 %
  // (antes, el mes de la retirada se inflaba con los saldos).
  await expect(box('Rentabilidad TWR')).toHaveText(/12,48\s?%/);
  await page.locator('.analytics-grid').first().screenshot({ path: testInfo.outputPath('recuadros-ficha.png') });
});
