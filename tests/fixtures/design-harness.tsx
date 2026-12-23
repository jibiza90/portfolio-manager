// Area de cliente de demo1 con datos inventados, con el diseño Luz o con el actual.
// Monta el marco del diseño con botones de prueba que no hacen nada: no usa Firebase ni AuthShell.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { ReportView } from '../../src/components/ReportView';
import { LangProvider } from '../../src/i18n';
import { TextSizeControl, getTextZoom, type TextSizeLevel } from '../../src/components/TextSizeControl';
import LuzShell from '../../src/components/demoDesigns/luz/LuzShell';
import DesignSwitch from '../../src/components/demoDesigns/DesignSwitch';
import { savePortalDesign, usePortalDesign, type PortalDesignId } from '../../src/components/demoDesigns/portalDesigns';
import {
  buildSampleReport,
  SAMPLE_GENERAL_REFERENCE,
  SAMPLE_PENDING,
  SAMPLE_SPECIAL_INVESTMENTS
} from './portal-sample-data';

const DEMO_ID = 'client-001';

// Mensajes inventados solo para ver el panel de mensajes.
const SAMPLE_MESSAGES = [
  { id: 'm1', senderRole: 'client', createdAt: Date.UTC(2026, 11, 10, 9, 30), text: 'Mensaje de prueba del cliente.' },
  { id: 'm2', senderRole: 'admin', createdAt: Date.UTC(2026, 11, 10, 11, 5), text: 'Respuesta de prueba con un texto algo más largo para ver cómo se reparte en varias líneas.' }
];

const DesignPage: React.FC<{ startLevel: TextSizeLevel; special: boolean; touring: boolean }> = ({ startLevel, special, touring }) => {
  const design = usePortalDesign(true);
  const [messagesOpen, setMessagesOpen] = React.useState(false);
  const [fiscalOpen, setFiscalOpen] = React.useState(false);
  const [level, setLevel] = React.useState(startLevel);
  const [draft, setDraft] = React.useState('');
  const zoom = getTextZoom(level, window.innerWidth);
  const zoomStyle = zoom === 1 ? undefined : ({ zoom } as React.CSSProperties);
  const report = React.useMemo(() => buildSampleReport(DEMO_ID, { showContributionJourney: true }), []);
  const content = (
    <ReportView
      reportData={report}
      pendingCashMovements={SAMPLE_PENDING}
      generalReferenceMonthly={SAMPLE_GENERAL_REFERENCE}
      specialInvestments={special ? SAMPLE_SPECIAL_INVESTMENTS : []}
      knownCommissions={null}
    />
  );
  if (design === 'actual') {
    return (
      <main className="client-portal-page" style={{ maxWidth: 980, margin: '0 auto', padding: '24px 16px' }}>
        <DesignSwitch value="actual" />
        <TextSizeControl level={level} onChange={setLevel} />
        <div className="client-portal-text-zoom" style={zoomStyle}>{content}</div>
      </main>
    );
  }
  return (
    <LuzShell
      lang="es"
      loginId="demo1"
      unreadCount={2}
      onToggleMessages={() => setMessagesOpen((value) => !value)}
      pdf={{ disabled: false, busy: false, onDownload: () => undefined }}
      news={{ show: true, onOpen: () => undefined }}
      fiscal={{ show: true, open: fiscalOpen, onOpen: () => setFiscalOpen(true), onClose: () => setFiscalOpen(false), panel: <p>Informe de prueba</p> }}
      languageSwitch={null}
      showFullscreen
      onLogout={() => undefined}
      kpiHint={null}
      textSize={{ level, onChange: setLevel, zoomStyle }}
      status={{ error: null, loaded: true, hasOverview: true }}
      newsTour={touring ? <span hidden /> : null}
      support={{ open: messagesOpen, messages: SAMPLE_MESSAGES, text: draft, setText: setDraft, busy: false, error: null, onSend: () => undefined }}
      content={content}
      onOpenLegal={() => undefined}
      legalNotice={null}
      languageGate={null}
    />
  );
};

export const mountDesignPortal = (design: PortalDesignId, level: TextSizeLevel = 'normal', special = true, touring = false) => {
  const root = document.getElementById('root');
  if (!root) throw new Error('Missing root element');
  root.innerHTML = '';
  savePortalDesign(design);
  createRoot(root).render(
    <LangProvider lang="es">
      <DesignPage startLevel={level} special={special} touring={touring} />
    </LangProvider>
  );
};
