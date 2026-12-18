import type { Page } from '@playwright/test';

// Fecha fija para que las pruebas den siempre lo mismo.
export const FIXED_NOW = new Date('2026-12-18T10:00:00');

// Firebase y cualquier servicio de Google quedan bloqueados en estas pruebas (las letras de Google Fonts si se permiten).
const BLOCKED_HOSTS = /(firebaseio\.com|firebaseapp\.com|firebasestorage|firestore\.googleapis\.com|identitytoolkit\.googleapis\.com|securetoken\.googleapis\.com|firebaseinstallations\.googleapis\.com|firebaselogging|www\.googleapis\.com|apis\.google\.com|google-analytics|googletagmanager)/i;

export const blockFirebase = async (page: Page) => {
  const blocked: string[] = [];
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (BLOCKED_HOSTS.test(url)) {
      blocked.push(url);
      return route.abort();
    }
    return route.continue();
  });
  return blocked;
};

export const openPortalHarness = async (page: Page) => {
  await page.clock.setFixedTime(FIXED_NOW);
  await blockFirebase(page);
  await page.goto('/tests/fixtures/portal-harness.html');
  await page.waitForFunction(() => (window as unknown as { __portalHarnessReady?: boolean }).__portalHarnessReady === true);
};

// Foto del contenido, la estructura y los estilos de lo que hay dentro de #root.
export const collectPageSnapshot = (page: Page) => page.evaluate(() => {
  const root = document.getElementById('root');
  if (!root) throw new Error('Missing root');
  const STYLE_PROPS = [
    'color', 'background-color', 'background-image', 'font-family', 'font-size', 'font-weight', 'font-style',
    'text-transform', 'letter-spacing', 'text-align', 'display', 'visibility', 'position',
    'border-top-width', 'border-top-style', 'border-top-color', 'border-bottom-width', 'border-bottom-style', 'border-bottom-color',
    'border-left-width', 'border-left-color', 'border-right-width', 'border-right-color',
    'border-top-left-radius', 'box-shadow', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
    'fill', 'stroke', 'text-decoration-line', 'cursor', 'white-space', 'font-variant-numeric'
  ];
  const KEPT_ATTRIBUTES = ['role', 'data-tour', 'aria-label', 'aria-pressed', 'aria-selected', 'aria-expanded', 'type', 'colspan', 'href'];
  const signatures = new Map<string, number>();
  const structure: string[] = [];
  const walk = (element: Element, depth: number) => {
    const classes = Array.from(element.classList).filter((name) => name !== 'is-revealed').sort().join('.');
    const attributes = KEPT_ATTRIBUTES
      .map((name) => (element.hasAttribute(name) ? `${name}=${element.getAttribute(name)}` : ''))
      .filter(Boolean)
      .join(',');
    const computed = window.getComputedStyle(element);
    const style = STYLE_PROPS.map((prop) => computed.getPropertyValue(prop)).join('|');
    if (!signatures.has(style)) signatures.set(style, signatures.size);
    structure.push(`${depth}:${element.tagName.toLowerCase()}${classes ? `.${classes}` : ''}${attributes ? `[${attributes}]` : ''}#${signatures.get(style)}`);
    Array.from(element.children).forEach((child) => walk(child, depth + 1));
  };
  walk(root, 0);
  const sheetsText = Array.from(document.styleSheets).map((sheet) => {
    try {
      return Array.from(sheet.cssRules).map((rule) => rule.cssText).join('\n');
    } catch {
      return '';
    }
  }).join('\n');
  return {
    text: (root.innerText || '').replace(/\s+/g, ' ').trim(),
    structure,
    styles: [...signatures.keys()],
    usesDesignStyles: /\.cpd[-\s{.]|data-cpd/.test(sheetsText),
    // Letras que solo cargan los diseños de demo1.
    usesDesignFonts: /Atkinson|Libre[+ ]Franklin|Newsreader:ital|Source\+Serif\+4:ital/.test(sheetsText)
      || Array.from(document.querySelectorAll('link[rel="stylesheet"], style')).some((node) => /Atkinson|Libre[+ ]Franklin|Newsreader:ital/.test((node as HTMLLinkElement).href || node.textContent || '')),
    htmlDesignAttribute: document.documentElement.getAttribute('data-cpd'),
    hasDesignPicker: Boolean(document.querySelector('.cpd-picker')),
    hasDesignRoot: Boolean(document.querySelector('.cpd'))
  };
});
