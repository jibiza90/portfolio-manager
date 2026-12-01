import { expect, test, type Page } from '@playwright/test';

// El admin en el iPhone, con datos inventados y sin Firebase: el menu se abre tocando y nada se sale de la pantalla.

const mountAdmin = async (page: Page) => {
  await page.route(/googleapis|firebaseio|cloudfunctions|firebaseapp/, (route) => route.abort());
  // Sin la entrada normal (pide inicio de sesion): se monta el admin directamente.
  await page.route((url) => url.pathname === '/src/main.tsx', (route) => route.fulfill({ contentType: 'application/javascript', body: 'export {}' }));
  await page.goto('/');
  await page.evaluate(async () => {
    const React = (await import('/node_modules/.vite/deps/react.js' as string)).default;
    const RDC = await import('/node_modules/.vite/deps/react-dom_client.js' as string);
    const createRoot = RDC.createRoot ?? RDC.default.createRoot;
    await import('/src/index.css' as string);
    const { usePortfolioStore } = await import('/src/store/portfolio.ts' as string);
    const App = (await import('/src/App.tsx' as string)).default;
    const history = { '2026-09': { returnPct: 0.03 }, '2026-10': { returnPct: 0.05 }, '2026-11': { returnPct: 0.04 } };
    usePortfolioStore.getState().hydrate({
      finalByDay: {},
      movementsByClient: {
        'client-090': { '2026-09-01': { increment: 100000 }, '2026-11-12': { decrement: 3000 } },
        'client-091': { '2026-09-01': { increment: 40000 } }
      },
      monthlyHistoryByClient: { 'client-090': history, 'client-091': history }
    });
    createRoot(document.getElementById('root')!).render(React.createElement(App));
  });
  await expect(page.getByRole('button', { name: '☰ Menú' })).toBeVisible();
};

// Lo que se sale por la derecha sin poder moverlo (lo que esta dentro de una caja con scroll lateral no cuenta).
const cutElements = (page: Page) => page.evaluate(() => {
  const vw = window.innerWidth;
  const isCut = (el: Element) => {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return false;
    const own = getComputedStyle(el);
    if (own.visibility === 'hidden' || own.position === 'fixed' || own.position === 'absolute') return false;
    let parent = el.parentElement;
    while (parent && parent !== document.body) {
      const style = getComputedStyle(parent);
      if (style.position === 'fixed') return false;
      if (/(auto|scroll)/.test(style.overflowX)) return false;
      if (/(hidden|clip)/.test(style.overflowX)) return rect.right > parent.getBoundingClientRect().right + 2;
      parent = parent.parentElement;
    }
    return rect.right > vw + 1;
  };
  return [...document.querySelectorAll('body *')]
    .filter((el) => isCut(el) && !(el.parentElement && isCut(el.parentElement)))
    .slice(0, 5)
    .map((el) => `${el.tagName}.${el.className.toString().slice(0, 50)}`);
});

const VIEWS = ['Info Clientes', 'Comisiones', 'Ingresos y retiradas', 'Inversiones especiales', 'KPIs', 'Auditoría', 'Informes', 'Estadísticas', 'Seguimiento', 'Mensajes', 'General'];

test('on an iPhone the admin menu opens with a tap and no screen is wider than the phone', async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith('iphone-13'), 'Checked on iPhone, upright and sideways.');
  test.setTimeout(120_000);
  await mountAdmin(page);
  expect(await cutElements(page)).toEqual([]);

  for (const view of VIEWS) {
    await page.getByRole('button', { name: '☰ Menú' }).tap();
    const link = page.locator('#admin-side-menu').getByRole('button', { name: view, exact: true });
    await expect(link).toBeVisible();
    await link.tap();
    await expect(page.locator('#admin-side-menu')).not.toHaveClass(/open/);
    await expect(link).toHaveClass(/active/);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    expect(await cutElements(page), view).toEqual([]);
  }

  // Ficha de un cliente: los recuadros caben y la tabla se mueve de lado.
  await page.locator('select').first().selectOption('client-090');
  await expect(page.locator('.client-day-table-scroll')).toBeVisible();
  expect(await cutElements(page)).toEqual([]);
  const table = await page.locator('.client-day-table-scroll').evaluate((el) => ({
    overflowX: getComputedStyle(el).overflowX,
    canMove: el.scrollWidth > el.clientWidth
  }));
  expect(table).toEqual({ overflowX: 'auto', canMove: true });
  await page.screenshot({ path: testInfo.outputPath('admin-ficha-iphone.png'), fullPage: true });
});
