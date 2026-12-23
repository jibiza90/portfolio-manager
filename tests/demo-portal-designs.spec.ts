import { expect, test, type Page } from '@playwright/test';
import { blockFirebase, FIXED_NOW } from './fixtures/portal-test-utils';

// Diseño nuevo del area de cliente ("Luz"), solo en demo1. Todo con datos inventados y Firebase bloqueado.
// - Otro cliente nunca lo ve, aunque el navegador lo tenga guardado.
// - Los numeros y los apartados son los mismos que en el diseño actual.
// - Los botones, el "atras" del navegador y los justificantes funcionan.
// - Nada se sale de la pantalla ni tiene scroll propio, con letra normal y con la mas grande.

type Design = 'luz' | 'actual';
type Options = { level?: 'normal' | 'muy-grande'; special?: boolean; touring?: boolean };
const STORAGE_KEY = 'jigsa-demo-design';
const DESIGN_HARNESS = '/tests/fixtures/design-harness.tsx';
const NORMAL_HARNESS = '/tests/fixtures/normal-client-harness.tsx';
const ROOMS = ['Mis meses', 'Mis aportaciones y retiradas', 'Mis documentos', 'Operaciones puntuales', 'Ver más detalle'] as const;

const prepare = async (page: Page) => {
  await page.clock.setFixedTime(FIXED_NOW);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  return blockFirebase(page);
};

const openHarness = async (page: Page) => {
  await page.goto('/tests/fixtures/portal-harness.html');
  await page.waitForFunction(() => (window as unknown as { __portalHarnessReady?: boolean }).__portalHarnessReady === true);
};

const mountDesign = async (page: Page, design: Design, { level = 'normal', special = true, touring = false }: Options = {}) => {
  await openHarness(page);
  await page.evaluate(async ({ modulePath, args }) => {
    const harness = await import(/* @vite-ignore */ modulePath);
    harness.mountDesignPortal(...args);
  }, { modulePath: DESIGN_HARNESS, args: [design, level, special, touring] });
  await page.waitForSelector(design === 'actual' ? '.report-pro-sheet' : '.lz-stair.is-plain, .lz-stair.is-light');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
};

const collectContent = (page: Page) => page.evaluate(() => {
  const root = document.getElementById('root');
  if (!root) throw new Error('Missing root');
  const clean = (value: string) => value.replace(/\s+/g, ' ').replace(/−/g, '-').trim().toLowerCase();
  return {
    numbers: [...new Set((root.innerText.match(/[+\-−]?\d{1,3}(?:\.\d{3})*,\d{2}\s?[€%]/g) || []).map(clean))].sort(),
    tours: [...new Set(Array.from(root.querySelectorAll('[data-tour]')).map((node) => node.getAttribute('data-tour') || ''))].sort(),
    headings: Array.from(root.querySelectorAll('h1, h2, h3, h4, h5')).map((node) => clean(node.textContent || '')).filter(Boolean),
    allText: clean(root.textContent || '')
  };
});

const detailNumbers = (page: Page) => page.evaluate(() => {
  const detail = Array.from(document.querySelectorAll('[id^="report-month-detail-monthly-"]'))
    .find((node) => (node as HTMLElement).offsetHeight > 0) as HTMLElement | undefined;
  if (!detail) return null;
  const text = detail.innerText.replace(/−/g, '-');
  return [...new Set(text.match(/[+-]?\d{1,3}(?:\.\d{3})*,\d{2}\s?[€%]/g) || [])].map((value) => value.replace(/\s/g, ' ')).sort();
});

const openClosedMonth = async (page: Page) => {
  const button = page.getByRole('button', { name: /^Ver detalle de octubre( de)? 2026/i }).first();
  await button.scrollIntoViewIfNeeded();
  await button.click();
  await expect(page.locator('[id^="report-month-detail-monthly-"]').first()).toBeVisible();
};

const layoutProblems = (page: Page) => page.evaluate(() => {
  const doc = document.documentElement;
  const width = doc.clientWidth;
  const name = (node: Element) => `${node.tagName.toLowerCase()}.${Array.from(node.classList).join('.')}`;
  const outside: string[] = [];
  const scrollers: string[] = [];
  const cut: string[] = [];
  document.querySelectorAll('.lz *').forEach((node) => {
    const box = node.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0 || node.closest('thead')) return;
    // El dibujo de la escalera llega a proposito hasta el borde de la pantalla.
    if (node.closest('svg')) return;
    if (box.right > width + 1 || box.left < -1) outside.push(`${name(node)} ${Math.round(box.left)}-${Math.round(box.right)}`);
    const style = window.getComputedStyle(node);
    const wider = node.scrollWidth > node.clientWidth + 1;
    if ((/(auto|scroll)/.test(style.overflowX) && wider) || (/(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 1)) {
      scrollers.push(name(node));
    }
    if (style.textOverflow === 'ellipsis' && wider && (node.textContent || '').trim()) cut.push(`${name(node)}: ${(node.textContent || '').trim().slice(0, 40)}`);
  });
  return { tooWide: Math.max(0, doc.scrollWidth - width - 1), outside: outside.slice(0, 5), scrollers: scrollers.slice(0, 5), cut: cut.slice(0, 5) };
});
const NO_PROBLEMS = { tooWide: 0, outside: [], scrollers: [], cut: [] };

test.describe('demo1 new design', () => {
  test('demo1 changes between the new and the current design, and the choice stays in this browser', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'ipad-mini', 'One browser is enough for this check.');
    test.setTimeout(90_000);
    await prepare(page);
    await mountDesign(page, 'luz');
    await expect(page.getByRole('button', { name: 'Diseño nuevo' })).toHaveAttribute('aria-pressed', 'true');

    await page.getByRole('button', { name: 'Diseño actual' }).click();
    await expect(page.locator('.report-pro-sheet')).toBeVisible();
    await expect(page.locator('.lz')).toHaveCount(0);
    expect(await page.evaluate((key) => window.localStorage.getItem(key), STORAGE_KEY)).toBe('actual');

    await page.getByRole('button', { name: 'Diseño nuevo' }).click();
    await expect(page.locator('.lz-home')).toBeVisible();
    expect(await page.evaluate((key) => window.localStorage.getItem(key), STORAGE_KEY)).toBe('luz');
  });

  test('another client never sees the new design, even with it saved in the browser', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'ipad-mini', 'One browser is enough for this check.');
    test.setTimeout(90_000);
    await prepare(page);
    await openHarness(page);
    await page.evaluate((key) => window.localStorage.setItem(key, 'luz'), STORAGE_KEY);
    await page.evaluate(async (modulePath) => {
      const harness = await import(/* @vite-ignore */ modulePath);
      harness.mountNormalClient('complete');
    }, NORMAL_HARNESS);
    await expect(page.locator('.report-pro-executive')).toBeVisible();
    await page.waitForTimeout(600);
    await expect(page.locator('.lz, .lz-host, .lz-portal, .design-switch')).toHaveCount(0);
  });

  test('same numbers and same sections as the current page', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'ipad-mini', 'One browser is enough to compare the content.');
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await prepare(page);

    await mountDesign(page, 'actual', { special: false });
    const current = await collectContent(page);
    await openClosedMonth(page);
    const currentDetail = await detailNumbers(page);

    // Con la visita de novedades abierta se ven todos los apartados a la vez.
    await mountDesign(page, 'luz', { special: false, touring: true });
    const next = await collectContent(page);

    expect(current.numbers.length).toBeGreaterThan(50);
    expect(current.numbers.filter((value) => !next.numbers.includes(value)), 'numbers missing in the new design').toEqual([]);
    // Lo unico de mas es el mismo importe escrito sin su signo ("has ganado 7.920,37 €").
    const unsigned = (value: string) => value.replace(/^[+-]/, '');
    const known = new Set(current.numbers.map(unsigned));
    expect(next.numbers.filter((value) => !known.has(unsigned(value))), 'numbers that the current page does not have').toEqual([]);

    expect(current.tours.filter((tour) => !next.tours.includes(tour)), 'help targets missing').toEqual([]);
    // Estos dos apartados llevan ahora el nombre de su boton: "Mis meses" y "Mis aportaciones y retiradas".
    // "Investment report" era un adorno en ingles de la cabecera actual.
    const renamed = ['investment report', 'cierres y composición del resultado', 'capital aportado y retirado'];
    expect(current.headings.filter((heading) => !renamed.includes(heading) && !next.allText.includes(heading)), 'titles missing').toEqual([]);

    await openClosedMonth(page);
    expect(currentDetail && currentDetail.length).toBeGreaterThan(5);
    expect(await detailNumbers(page)).toEqual(currentDetail);
  });

  test('every room opens, and the back button of the browser returns to the start', async ({ page }) => {
    test.setTimeout(90_000);
    await prepare(page);
    await mountDesign(page, 'luz');
    for (const room of ROOMS) {
      await page.locator('.lz-doors').getByRole('button', { name: room }).click();
      await expect(page.locator('.lz-room-title')).toBeInViewport();
      await expect(page.locator('.lz-home')).toHaveCount(0);
      // El boton de volver sigue a la vista al bajar (menos con el movil tumbado, que tiene poca altura).
      if (room === 'Mis meses' && (page.viewportSize()?.height ?? 0) > 480) {
        await page.evaluate(() => window.scrollTo(0, 1200));
        await expect(page.getByRole('button', { name: 'Volver al inicio' })).toBeInViewport();
      }
      if (room === 'Mis meses') await page.goBack();
      else await page.getByRole('button', { name: 'Volver al inicio' }).click();
      await expect(page.locator('.lz-home')).toBeVisible();
      await expect(page.locator('.lz-room')).toHaveCount(0);
    }
  });

  test('the month can be changed, and its detail opens in place', async ({ page }) => {
    test.setTimeout(90_000);
    await prepare(page);
    await mountDesign(page, 'luz');
    const month = page.locator('.lz-month h2');
    await expect(month).toHaveText('Noviembre 2026');
    await expect(page.getByRole('button', { name: 'Mes siguiente' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Mes anterior' }).click();
    await expect(month).toHaveText('Octubre 2026');
    await expect(page.getByRole('button', { name: 'Mes siguiente' })).toBeVisible();
    await page.getByRole('button', { name: 'Ver este mes con detalle' }).click();
    const detail = page.locator('#report-month-detail-monthly-2026-10');
    await expect(detail).toBeVisible();
    await expect(page.getByRole('button', { name: 'Ocultar detalle de Octubre 2026' })).toBeInViewport();
    await page.getByRole('button', { name: 'Volver al inicio' }).click();
    await expect(month).toHaveText('Octubre 2026');

    // Tocar una piedra elige su mes.
    await page.locator('.lz-stair').scrollIntoViewIfNeeded();
    const stairs = await page.locator('.lz-stair').boundingBox();
    if (!stairs) throw new Error('Missing stairs');
    await page.locator('.lz-stair').click({ position: { x: stairs.width * 0.3, y: stairs.height * 0.7 } });
    await expect(month).not.toHaveText('Octubre 2026');
  });

  test('documents, receipts, messages and options are all there', async ({ page }) => {
    test.setTimeout(90_000);
    await prepare(page);
    await mountDesign(page, 'luz');
    await page.getByRole('button', { name: /^Mensajes/ }).click();
    await expect(page.getByRole('heading', { name: 'Mensajes con administración' })).toBeVisible();
    await page.getByRole('button', { name: 'Cerrar' }).click();
    await page.getByRole('button', { name: 'Opciones' }).click();
    await expect(page.getByRole('button', { name: 'Novedades' })).toBeVisible();

    await page.locator('.lz-doors').getByRole('button', { name: 'Mis documentos' }).click();
    await expect(page.getByRole('button', { name: 'Descargar PDF' })).toBeEnabled();
    await page.getByRole('button', { name: 'Información fiscal' }).click();
    await expect(page.getByRole('dialog', { name: 'Información fiscal' })).toBeVisible();
    await page.getByRole('dialog').getByRole('button', { name: 'Cerrar' }).click();
    await page.getByRole('button', { name: 'Ver justificantes' }).click();
    await expect(page.getByRole('button', { name: /^Descargar justificante de la (aportación|retirada)/ })).toHaveCount(9);
    await page.goBack();
    await expect(page.locator('.lz-home')).toBeVisible();
  });

  for (const level of ['normal', 'muy-grande'] as const) {
    test(`nothing goes off screen or is cut (${level} letters)`, async ({ page }, testInfo) => {
      test.setTimeout(150_000);
      await prepare(page);
      const sizes = testInfo.project.name === 'ipad-mini'
        ? [null, { width: 1024, height: 768 }, { width: 1280, height: 720 }, { width: 1440, height: 1000 }, { width: 1920, height: 1080 }]
        : testInfo.project.name === 'iphone-13' ? [null, { width: 320, height: 568 }] : [null];
      for (const size of sizes) {
        if (size) await page.setViewportSize(size);
        const where = size ? `${size.width}x${size.height}` : testInfo.project.name;
        await mountDesign(page, 'luz', { level, touring: true });
        await page.getByRole('button', { name: /^Mensajes/ }).click();
        await page.getByRole('button', { name: 'Opciones' }).click();
        await openClosedMonth(page);
        expect(await layoutProblems(page), `everything open on ${where}`).toEqual(NO_PROBLEMS);
        await mountDesign(page, 'luz', { level });
        expect(await layoutProblems(page), `start page on ${where}`).toEqual(NO_PROBLEMS);
      }
    });
  }
});
