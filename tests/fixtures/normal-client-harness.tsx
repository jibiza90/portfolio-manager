// Pagina de un cliente normal (no demo1) con datos inventados. Sirve para comprobar que los diseños
// de demo1 no cambian nada de lo que ven los demas clientes. No usa Firebase.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { ReportView } from '../../src/components/ReportView';
import { LangProvider } from '../../src/i18n';
import {
  buildSampleReport,
  SAMPLE_GENERAL_REFERENCE,
  SAMPLE_PENDING,
  SAMPLE_SPECIAL_INVESTMENTS
} from './portal-sample-data';

export type NormalScenario = 'basic' | 'complete';

export const mountNormalClient = (scenario: NormalScenario, clientId = 'client-002') => {
  const root = document.getElementById('root');
  if (!root) throw new Error('Missing root element');
  root.innerHTML = '';
  root.className = 'client-portal-page';
  const report = buildSampleReport(clientId, { showContributionJourney: scenario === 'complete' });
  createRoot(root).render(
    <LangProvider lang="es">
      <ReportView
        reportData={report}
        pendingCashMovements={SAMPLE_PENDING}
        generalReferenceMonthly={scenario === 'complete' ? SAMPLE_GENERAL_REFERENCE : []}
        specialInvestments={scenario === 'complete' ? SAMPLE_SPECIAL_INVESTMENTS : []}
        knownCommissions={null}
      />
    </LangProvider>
  );
};
