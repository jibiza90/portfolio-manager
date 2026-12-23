import React, { useMemo, useState } from 'react';
import './luz.css';
import { localeOf, useLang, type Lang } from '../../../i18n';
import type { TextSizeLevel } from '../../TextSizeControl';
import { FullscreenButton } from '../../FullscreenButton';
import DesignSwitch from '../DesignSwitch';
import { PortalShellContext, type PortalShellActions } from '../portalShell';

// Marco del area de cliente en el diseño Luz (solo demo1): barra de arriba, mensajes, informacion fiscal y pie.
// Mismos botones y mismas funciones que el marco actual; todo llega ya preparado desde AuthShell.

export interface LuzShellMessage {
  id: string;
  senderRole: string;
  createdAt: number;
  text: string;
}

export interface LuzShellProps {
  lang: Lang;
  loginId: string | null;
  unreadCount: number;
  onToggleMessages: () => void;
  pdf: PortalShellActions['pdf'];
  news: { show: boolean; onOpen: () => void };
  fiscal: { show: boolean; open: boolean; onOpen: () => void; onClose: () => void; panel: React.ReactNode };
  languageSwitch: React.ReactNode;
  showFullscreen: boolean;
  onLogout: () => void;
  kpiHint: { text: string; x: number; y: number } | null;
  textSize: { level: TextSizeLevel; onChange: (level: TextSizeLevel) => void; zoomStyle?: React.CSSProperties };
  status: { error: string | null; loaded: boolean; hasOverview: boolean };
  newsTour: React.ReactNode;
  support: {
    open: boolean;
    messages: LuzShellMessage[];
    text: string;
    setText: (value: string) => void;
    busy: boolean;
    error: string | null;
    onSend: () => void;
  };
  content: React.ReactNode;
  onOpenLegal: () => void;
  legalNotice: React.ReactNode;
  languageGate: React.ReactNode;
}

const TEXT_SIZES: Array<{ id: TextSizeLevel; label: string }> = [
  { id: 'normal', label: 'Normal' },
  { id: 'grande', label: 'Grande' },
  { id: 'muy-grande', label: 'Muy grande' }
];

const LuzShell: React.FC<LuzShellProps> = ({
  lang, loginId, unreadCount, onToggleMessages, pdf, news, fiscal, languageSwitch, showFullscreen, onLogout,
  kpiHint, textSize, status, newsTour, support, content, onOpenLegal, legalNotice, languageGate
}) => {
  const { t } = useLang();
  const [optionsOpen, setOptionsOpen] = useState(false);
  const touring = Boolean(newsTour);
  const actions = useMemo<PortalShellActions>(
    () => ({ pdf, fiscal: { show: fiscal.show, onOpen: fiscal.onOpen }, touring }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pdf.disabled, pdf.busy, pdf.title, pdf.onDownload, fiscal.show, fiscal.onOpen, touring]
  );

  return (
    <PortalShellContext.Provider value={actions}>
      <main className="lz" data-size={textSize.level}>
        <DesignSwitch value="luz" />
        <header className="lz-bar" style={textSize.zoomStyle}>
          <div className="lz-bar-who">
            <strong>{t('Área Cliente')}</strong>
            {loginId ? <span>{t('Usuario {usuario}', { usuario: loginId })}</span> : null}
          </div>
          <div className="lz-sizes" role="radiogroup" aria-label={t('Tamaño de letra')} data-tour="letra">
            {TEXT_SIZES.map((size) => (
              <button
                key={size.id}
                type="button"
                role="radio"
                className={`is-${size.id}`}
                aria-checked={textSize.level === size.id}
                aria-label={t(size.label)}
                title={`${t('Tamaño de letra')}: ${t(size.label)}`}
                onClick={() => textSize.onChange(size.id)}
              >
                A
              </button>
            ))}
          </div>
          <div className="lz-bar-actions">
            <button type="button" className="lz-bar-button" onClick={onToggleMessages} aria-expanded={support.open}>
              {t('Mensajes')}
              {unreadCount > 0 ? <span className="lz-badge">{unreadCount}</span> : null}
            </button>
            <button type="button" className="lz-bar-button" aria-expanded={optionsOpen} onClick={() => setOptionsOpen((value) => !value)}>Opciones</button>
            <button type="button" className="lz-bar-button" onClick={onLogout}>{t('Salir')}</button>
          </div>
          {optionsOpen ? (
            <div className="lz-options">
              {news.show ? <button type="button" className="lz-button" onClick={() => { setOptionsOpen(false); news.onOpen(); }}>{t('Novedades')}</button> : null}
              {showFullscreen ? <FullscreenButton className="lz-button" /> : null}
              {languageSwitch ? <div className="lz-options-language">{languageSwitch}</div> : null}
            </div>
          ) : null}
        </header>

        {kpiHint ? <div className="lz-hint-float" style={{ left: kpiHint.x, top: kpiHint.y }}>{kpiHint.text}</div> : null}

        {status.error ? <p className="lz-status is-error">{t(status.error)}</p> : null}
        {!status.loaded ? <p className="lz-status">{t('Cargando tu resumen...')}</p> : null}
        {status.loaded && !status.hasOverview ? (
          <p className="lz-status">{t('Aún no hay resumen publicado para tu cuenta. El administrador debe sincronizar tus datos.')}</p>
        ) : null}

        {newsTour}

        {fiscal.open ? (
          <div className="lz-dialog-overlay" role="dialog" aria-modal="true" aria-label={t('Información fiscal')}>
            <div className="lz-dialog">
              <div className="lz-dialog-head">
                <div>
                  <strong>{t('Información fiscal')}</strong>
                  <span>{t('Informe anual de rendimientos')}</span>
                </div>
                <button type="button" className="lz-button" onClick={fiscal.onClose}>{t('Cerrar')}</button>
              </div>
              <React.Suspense fallback={<p>{t('Preparando el informe...')}</p>}>{fiscal.panel}</React.Suspense>
            </div>
          </div>
        ) : null}

        {support.open ? (
          <section className="lz-messages" style={textSize.zoomStyle} aria-label={t('Mensajes con administración')}>
            <div className="lz-section-head">
              <div>
                <h2 className="lz-section-title">{t('Mensajes con administración')}</h2>
                <p className="lz-section-text">{t('Si hay respuesta nueva, verás un aviso hasta que abras esta sección.')}</p>
              </div>
              <button type="button" className="lz-button" onClick={onToggleMessages}>{t('Cerrar')}</button>
            </div>
            <div className="lz-messages-list">
              {support.messages.length === 0 ? <p>{t('No hay mensajes todavía.')}</p> : support.messages.map((row) => (
                <div key={row.id} className={`lz-message ${row.senderRole === 'client' ? 'is-mine' : 'is-theirs'}`}>
                  <span>{row.senderRole === 'client' ? t('Tú') : t('Administración')}, {new Date(row.createdAt).toLocaleString(localeOf(lang), { dateStyle: 'long', timeStyle: 'short' })}</span>
                  <p>{row.text}</p>
                </div>
              ))}
            </div>
            <textarea
              value={support.text}
              onChange={(event) => support.setText(event.target.value)}
              rows={3}
              placeholder={t('Escribe tu duda para administración...')}
              aria-label={t('Escribe tu duda para administración...')}
            />
            <div className="lz-messages-send">
              <span>{t('Respuesta en el mismo hilo.')}</span>
              <button type="button" className="lz-button is-primary" onClick={support.onSend} disabled={support.busy || !support.text.trim()}>
                {support.busy ? t('Enviando...') : t('Enviar')}
              </button>
            </div>
            {support.error ? <p className="lz-status is-error">{t(support.error)}</p> : null}
          </section>
        ) : null}

        <div className="lz-content" style={textSize.zoomStyle}>{content}</div>

        <footer className="lz-footer" style={textSize.zoomStyle}>
          <button type="button" onClick={onOpenLegal}>{t('Privacidad y cookies')}</button>
        </footer>
        {legalNotice}
        {languageGate}
      </main>
    </PortalShellContext.Provider>
  );
};

export default LuzShell;
