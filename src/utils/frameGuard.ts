// Impide que otra web meta esta dentro de la suya (para engañar al cliente y que pulse donde no quiere).
// Si la web se abre dentro de otra, no se muestra y se ofrece abrirla directamente.
export const isInsideAnotherPage = (): boolean => {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
};

export const showOpenDirectlyNotice = (root: HTMLElement) => {
  try {
    if (window.top) window.top.location.href = window.location.href;
  } catch {
    // El navegador no deja salir del marco: se queda el aviso.
  }
  const link = document.createElement('a');
  link.href = window.location.href;
  link.target = '_top';
  link.rel = 'noopener';
  link.textContent = 'Abrir la web directamente · Obrir el web directament';
  link.style.cssText = 'display:inline-block;margin:32px 16px;font:16px system-ui,sans-serif;color:#1f4f8f;';
  root.replaceChildren(link);
};
