import React from 'react';
import './cpd-base.css';
import { localeOf, useLang, type Lang } from '../../i18n';
import { TextSizeControl, type TextSizeLevel } from '../TextSizeControl';
import { FullscreenButton } from '../FullscreenButton';
import type { PortalDesignId } from './portalDesigns';
import { useDesignStyles, useDocumentDesign } from './designHooks';

// Marco del area de cliente para los diseños de demo1: barra de arriba, mensajes, informacion fiscal y pie.
// Mismos botones, textos y funciones que el marco actual; solo cambia como se ve. Todo llega ya preparado.

export interface DemoShellMessage {
  id: string;
  senderRole: string;
  createdAt: number;
  text: string;
}

export interface DemoPortalShellProps {
  design: PortalDesignId;
  lang: Lang;
  loginId: string | null;
  unreadCount: number;
  onToggleMessages: () => void;
  pdf: { disabled: boolean; busy: boolean; title?: string; onDownload: () => void };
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
    messages: DemoShellMessage[];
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

const DemoPortalShell: React.FC<DemoPortalShellProps> = ({
  design,
  lang,
  loginId,
  unreadCount,
  onToggleMessages,
  pdf,
  news,
  fiscal,
  languageSwitch,
  showFullscreen,
  onLogout,
  kpiHint,
  textSize,
  status,
  newsTour,
  support,
  content,
  onOpenLegal,
  legalNotice,
  languageGate
}) => {
  const { t } = useLang();
  const ready = useDesignStyles(design);
  useDocumentDesign(design);

  return (
    <main className={`cpd-shell cpd-${design}${ready ? ' is-ready' : ' is-loading'}`} data-design={design}>
      <header className="cpd-shell-bar" style={textSize.zoomStyle}>
        <div className="cpd-shell-bar-inner">
          <div className="cpd-shell-title">
            <h1>{t('Área Cliente')}</h1>
            <span className="cpd-shell-user">{loginId ? t('Usuario {usuario}', { usuario: loginId }) : ''}</span>
          </div>
          <div className="cpd-shell-actions">
            <button type="button" className="cpd-shell-action" onClick={onToggleMessages} aria-expanded={support.open}>
              <span>{t('Mensajes')}</span>
              {unreadCount > 0 ? <span className="cpd-shell-badge">{unreadCount}</span> : null}
            </button>
            <button
              type="button"
              className="cpd-shell-action"
              onClick={pdf.onDownload}
              disabled={pdf.disabled}
              title={pdf.title}
            >
              {pdf.busy ? t('Generando PDF...') : t('Descargar PDF')}
            </button>
            {news.show ? (
              <button type="button" className="cpd-shell-action is-news" onClick={news.onOpen}>{t('Novedades')}</button>
            ) : null}
            {fiscal.show ? (
              <button type="button" className="cpd-shell-action" data-tour="fiscal" onClick={fiscal.onOpen}>{t('Información fiscal')}</button>
            ) : null}
            {languageSwitch ? <div className="cpd-shell-language">{languageSwitch}</div> : null}
            {showFullscreen ? <FullscreenButton className="cpd-shell-action is-fullscreen" /> : null}
            <button type="button" className="cpd-shell-action is-logout" onClick={onLogout}>{t('Salir')}</button>
          </div>
        </div>
      </header>

      {kpiHint ? (
        <div className="cpd-shell-hint" style={{ left: kpiHint.x, top: kpiHint.y }}>{kpiHint.text}</div>
      ) : null}

      <div className="cpd-shell-body">
        <div className="cpd-shell-letter">
          <TextSizeControl level={textSize.level} onChange={textSize.onChange} />
        </div>

        {status.error ? <p className="cpd-shell-status is-error">{t(status.error)}</p> : null}
        {!status.loaded ? <p className="cpd-shell-status">{t('Cargando tu resumen...')}</p> : null}
        {status.loaded && !status.hasOverview ? (
          <p className="cpd-shell-status">{t('Aún no hay resumen publicado para tu cuenta. El administrador debe sincronizar tus datos.')}</p>
        ) : null}

        {newsTour}

        {fiscal.open ? (
          <div className="cpd-dialog-overlay" role="dialog" aria-modal="true" aria-label={t('Información fiscal')}>
            <div className="cpd-dialog">
              <div className="cpd-dialog-head">
                <div>
                  <strong>{t('Información fiscal')}</strong>
                  <span>{t('Informe anual de rendimientos')}</span>
                </div>
                <button type="button" className="cpd-dialog-close" onClick={fiscal.onClose}>{t('Cerrar')}</button>
              </div>
              <div className="cpd-dialog-body">
                <React.Suspense fallback={<p className="cpd-dialog-loading">{t('Preparando el informe...')}</p>}>
                  {fiscal.panel}
                </React.Suspense>
              </div>
            </div>
          </div>
        ) : null}

        {support.open ? (
          <section className="cpd-messages" style={textSize.zoomStyle} aria-label={t('Mensajes con administración')}>
            <div className="cpd-messages-head">
              <strong>{t('Mensajes con administración')}</strong>
              <span>{t('Si hay respuesta nueva, verás un aviso hasta que abras esta sección.')}</span>
            </div>
            <div className="cpd-messages-body">
              <div className="cpd-messages-list">
                {support.messages.length === 0 ? (
                  <span className="cpd-messages-empty">{t('No hay mensajes todavía.')}</span>
                ) : support.messages.map((row) => (
                  <div key={row.id} className={`cpd-message ${row.senderRole === 'client' ? 'is-mine' : 'is-theirs'}`}>
                    <div className="cpd-message-meta">
                      {row.senderRole === 'client' ? t('Tú') : t('Administración')} • {new Date(row.createdAt).toLocaleString(localeOf(lang))}
                    </div>
                    <div className="cpd-message-text">{row.text}</div>
                  </div>
                ))}
              </div>
              <textarea
                className="cpd-messages-input"
                value={support.text}
                onChange={(event) => support.setText(event.target.value)}
                rows={3}
                placeholder={t('Escribe tu duda para administración...')}
                aria-label={t('Escribe tu duda para administración...')}
              />
              <div className="cpd-messages-compose">
                <span>{t('Respuesta en el mismo hilo.')}</span>
                <button
                  type="button"
                  className="cpd-messages-send"
                  onClick={support.onSend}
                  disabled={support.busy || !support.text.trim()}
                >
                  {support.busy ? t('Enviando...') : t('Enviar')}
                </button>
              </div>
              {support.error ? <span className="cpd-messages-error">{t(support.error)}</span> : null}
            </div>
          </section>
        ) : null}

        <div className="cpd-shell-content" style={textSize.zoomStyle}>
          {content}
        </div>

        <footer className="cpd-shell-footer">
          <button type="button" onClick={onOpenLegal}>{t('Privacidad y cookies')}</button>
        </footer>
      </div>
      {legalNotice}
      {languageGate}
    </main>
  );
};

export default DemoPortalShell;
