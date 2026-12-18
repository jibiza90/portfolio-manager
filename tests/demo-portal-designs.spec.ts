import { expect, test, type Page } from '@playwright/test';
import { blockFirebase, FIXED_NOW } from './fixtures/portal-test-utils';

// Diseños nuevos del area de cliente, solo en demo1. Todo con datos inventados y Firebase bloqueado.
// - Solo demo1 ve el selector y los diseños; otro cliente nunca, aunque el navegador tenga uno guardado.
// - Los numeros son identicos en el diseño actual y en los 5 diseños.
// - Todo lo que tiene la pantalla actual esta en cada diseño (secciones, botones, ayudas, detalle del mes).
// - Nada se sale de la pantalla con letra A++ en movil, tablet y ordenador.
// - Cada diseño usa toda la pagina: sin columna estrecha y sin zonas con scroll propio.

const DESIGNS = ['mejorado', 'ginebra', 'editorial', 'club', 'libre'] as const;
type Design = (typeof DESIGNS)[number] | 'actual';
const STORAGE_KEY = 'jigsa-demo-portal-design';
const DESIGN_HARNESS = '/tests/fixtures/design-harness.tsx';
const NORMAL_HARNESS = '/tests/fixtures/normal-client-harness.tsx';

const prepare = async (page: Page) => {
  await page.clock.setFixedTime(FIXED_NOW);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  return blockFirebase(page);
};

const openHarness = async (page: Page) => {
  await page.goto('/tests/fixtures/portal-harness.html');
  await page.waitForFunction(() => (window as unknown as { __portalHarnessReady?: boolean }).__portalHarnessReady === true);
};

const mountDesign = async (page: Page, design: Design, level: 'normal' | 'muy-grande' = 'normal') => {
  await openHarness(page);
  await page.evaluate(async ({ modulePath, name, size }) => {
    const harness = await import(/* @vite-ignore */ modulePath);
    harness.mountDesignPortal(name, size);
  }, { modulePath: DESIGN_HARNESS, name: design, size: level });
  await page.waitForSelector(design === 'actual' ? '.report-pro-sheet' : '.cpd.is-ready');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
};

// Lo que se ve de la pagina: numeros con su formato, ayudas, titulos y botones.
const collectContent = (page: Page) => page.evaluate(() => {
  const root = document.getElementById('root');
  if (!root) throw new Error('Missing root');
  const clean = (value: string) => value.replace(/\s+/g, ' ').replace(/−/g, '-').trim().toLowerCase();
  const visibleText = root.innerText;
  const numbers = [...new Set((visibleText.match(/[+\-−]?\d{1,3}(?:\.\d{3})*,\d{2}\s?[€%]/g) || []).map(clean))].sort();
  return {
    numbers,
    tours: [...new Set(Array.from(root.querySelectorAll('[data-tour]')).map((node) => node.getAttribute('data-tour') || ''))].sort(),
    headings: Array.from(root.querySelectorAll('h1, h2, h3, h4, h5')).map((node) => clean(node.textContent || '')).filter(Boolean),
    buttons: [...new Set(Array.from(root.querySelectorAll('button'))
      .map((node) => clean(node.textContent || node.getAttribute('aria-label') || ''))
      .filter(Boolean))],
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

const openLastClosedMonth = async (page: Page) => {
  const button = page.getByRole('button', { name: /^Ver detalle de octubre( de)? 2026/i }).first();
  await button.scrollIntoViewIfNeeded();
  await button.click();
  await expect(page.locator('[id^="report-month-detail-monthly-"]').first()).toBeVisible();
};

test.describe('demo1 portal designs', () => {
  test('only demo1 gets the design picker, and the choice stays in this browser', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'ipad-mini', 'One browser is enough for this check.');
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await prepare(page);
    await mountDesign(page, 'actual');

    const picker = page.locator('.cpd-picker');
    await expect(picker).toBeVisible();
    await expect(picker.getByRole('radio')).toHaveCount(6);
    await expect(picker.getByRole('radio', { name: /Actual\s*El de ahora/ })).toHaveAttribute('aria-checked', 'true');
    const names = ['Actual mejorado', 'Ginebra', 'Editorial', 'Club inglés', 'Libre'];
    for (const [index, name] of names.entries()) {
      const option = picker.getByRole('radio').filter({ hasText: name });
      await expect(option).toContainText(`Diseño ${index + 1}`);
      await expect(option).toContainText('Diseñado por Claude');
    }
    await expect(page.locator('.cpd')).toHaveCount(0);

    await picker.getByRole('radio').filter({ hasText: 'Ginebra' }).click();
    await expect(page.locator('.cpd.cpd-ginebra.is-ready')).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.getAttribute('data-cpd'))).toBe('ginebra');
    expect(await page.evaluate((key) => window.localStorage.getItem(key), STORAGE_KEY)).toBe('ginebra');

    await page.locator('.cpd-picker').getByRole('radio').filter({ hasText: 'El de ahora' }).click();
    await expect(page.locator('.cpd')).toHaveCount(0);
    await expect(page.locator('.report-pro-sheet')).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.getAttribute('data-cpd'))).toBeNull();
  });

  test('another client never sees a design, even with one saved in the browser', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'ipad-mini', 'One browser is enough for this check.');
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await prepare(page);
    await openHarness(page);
    await page.evaluate((key) => window.localStorage.setItem(key, 'libre'), STORAGE_KEY);
    await page.evaluate(async (modulePath) => {
      const harness = await import(/* @vite-ignore */ modulePath);
      harness.mountNormalClient('complete');
    }, NORMAL_HARNESS);
    await expect(page.locator('.report-pro-executive')).toBeVisible();
    await page.waitForTimeout(600);
    await expect(page.locator('.cpd-picker')).toHaveCount(0);
    await expect(page.locator('.cpd')).toHaveCount(0);
    await expect(page.getByText('Espacio de pruebas')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.getAttribute('data-cpd'))).toBeNull();
    const designSheets = await page.evaluate(() => Array.from(document.styleSheets).some((sheet) => {
      try {
        return Array.from(sheet.cssRules).some((rule) => /\.cpd[-\s{.]|data-cpd/.test(rule.cssText));
      } catch {
        return false;
      }
    }));
    expect(designSheets).toBe(false);
  });

  for (const design of DESIGNS) {
    test(`${design}: same numbers and same content as the current page`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'ipad-mini', 'One browser is enough to compare the content.');
      test.setTimeout(120_000);
      await page.setViewportSize({ width: 1440, height: 1000 });
      await prepare(page);

      await mountDesign(page, 'actual');
      const current = await collectContent(page);
      await openLastClosedMonth(page);
      const currentDetail = await detailNumbers(page);

      await mountDesign(page, design);
      const next = await collectContent(page);

      expect(current.numbers.length).toBeGreaterThan(50);
      expect(next.numbers).toEqual(current.numbers);
      // Todas las ayudas de la pantalla actual (el diseño ademas trae las de su barra de arriba).
      for (const tour of current.tours) {
        expect(next.tours, `missing help target: ${tour}`).toContain(tour);
      }
      for (const heading of current.headings) {
        expect(next.allText, `missing title: ${heading}`).toContain(heading);
      }
      for (const label of current.buttons) {
        expect(next.buttons, `missing button: ${label}`).toContain(label);
      }

      await openLastClosedMonth(page);
      const nextDetail = await detailNumbers(page);
      expect(currentDetail && currentDetail.length).toBeGreaterThan(5);
      expect(nextDetail).toEqual(currentDetail);
    });
  }

  for (const design of DESIGNS) {
    test(`${design}: nothing goes off screen with the largest letters`, async ({ page }, testInfo) => {
      test.setTimeout(120_000);
      await prepare(page);
      const sizes = testInfo.project.name === 'ipad-mini'
        ? [null, { width: 1440, height: 1000 }, { width: 1024, height: 768 }, { width: 1920, height: 1080 }]
        : [null];
      for (const size of sizes) {
        if (size) await page.setViewportSize(size);
        await mountDesign(page, design, 'muy-grande');
        const result = await page.evaluate(() => {
          const doc = document.documentElement;
          const width = doc.clientWidth;
          const outside: string[] = [];
          document.querySelectorAll('.cpd-shell *').forEach((node) => {
            const box = node.getBoundingClientRect();
            if (box.width <= 0 || box.height <= 0) return;
            if (node.closest('thead')) return;
            if (box.right > width + 1 || box.left < -1) {
              outside.push(`${node.tagName.toLowerCase()}.${Array.from(node.classList).join('.')} ${Math.round(box.left)}-${Math.round(box.right)}`);
            }
          });
          // Zonas que se desplazan por dentro (la pagina solo tiene el scroll del navegador).
          const scrollers: string[] = [];
          document.querySelectorAll('.cpd-shell *').forEach((node) => {
            const style = window.getComputedStyle(node);
            const sideways = /(auto|scroll)/.test(style.overflowX) && node.scrollWidth > node.clientWidth + 1;
            const upDown = /(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 1;
            if (sideways || upDown) scrollers.push(`${node.tagName.toLowerCase()}.${Array.from(node.classList).join('.')}`);
          });
          const page = document.querySelector('.cpd-page')?.getBoundingClientRect();
          return { scrollWidth: doc.scrollWidth, width, outside: outside.slice(0, 5), scrollers, pageWidth: page ? page.width : 0 };
        });
        const where = size ? `${size.width}x${size.height}` : testInfo.project.name;
        expect(result.scrollWidth, `page is wider than the screen on ${where}`).toBeLessThanOrEqual(result.width + 1);
        expect(result.outside, `elements off screen on ${where}`).toEqual([]);
        expect(result.scrollers, `boxes with their own scroll on ${where}`).toEqual([]);
        expect(result.pageWidth, `the design does not use the whole page on ${where}`).toBeGreaterThan(result.width - 130);
      }
    });
  }
});
