import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { collectPageSnapshot, openPortalHarness } from './fixtures/portal-test-utils';

// La pagina de un cliente normal (no demo1) tiene que salir exactamente igual que antes de los diseños de demo1:
// mismo texto y mismos numeros, misma estructura, mismos estilos, sin selector y sin letras nuevas.
// La referencia se guardo con el codigo anterior a los diseños (RECORD_NORMAL_BASELINE=1).

const BASELINE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'normal-client-baseline');
const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 1000 },
  { name: 'phone', width: 390, height: 844 }
] as const;

for (const scenario of ['basic', 'complete'] as const) {
  for (const viewport of VIEWPORTS) {
    test(`normal client page is unchanged (${scenario}, ${viewport.name})`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'ipad-mini', 'One fixed browser is enough to compare against the saved reference.');
      test.setTimeout(90_000);
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openPortalHarness(page);
      await page.evaluate(async ({ modulePath, scenarioName }) => {
        const harness = await import(/* @vite-ignore */ modulePath);
        harness.mountNormalClient(scenarioName);
      }, { modulePath: '/tests/fixtures/normal-client-harness.tsx', scenarioName: scenario });
      await expect(page.locator('.report-pro-executive')).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(600);

      const snapshot = await collectPageSnapshot(page);
      expect(snapshot.hasDesignPicker).toBe(false);
      expect(snapshot.hasDesignRoot).toBe(false);
      expect(snapshot.htmlDesignAttribute).toBeNull();
      expect(snapshot.usesDesignStyles).toBe(false);
      expect(snapshot.usesDesignFonts).toBe(false);
      await expect(page.getByText('Espacio de pruebas')).toHaveCount(0);

      const file = path.join(BASELINE_DIR, `${scenario}-${viewport.name}.json`);
      const current = { text: snapshot.text, structure: snapshot.structure, styles: snapshot.styles };
      if (process.env.RECORD_NORMAL_BASELINE === '1') {
        fs.mkdirSync(BASELINE_DIR, { recursive: true });
        fs.writeFileSync(file, `${JSON.stringify(current, null, 1)}\n`);
        return;
      }
      const baseline = JSON.parse(fs.readFileSync(file, 'utf8')) as typeof current;
      expect(current.text).toBe(baseline.text);
      expect(current.structure.length).toBe(baseline.structure.length);
      const firstDifferent = current.structure.findIndex((line, index) => line !== baseline.structure[index]);
      expect(firstDifferent, firstDifferent >= 0
        ? `First difference at ${firstDifferent}: ${current.structure[firstDifferent]} vs ${baseline.structure[firstDifferent]}`
        : '').toBe(-1);
      expect(current.styles).toEqual(baseline.styles);
    });
  }
}
