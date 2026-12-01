import React, { useState } from 'react';
import { useLang } from '../i18n';
import { formatCurrency } from '../utils/format';
import { formatDay } from '../utils/dateLabels';
import type { ClientSpecialInvestment } from '../utils/specialInvestments';
import './SpecialInvestmentsPanel.css';

const SpecialReceiptDialog = React.lazy(() => import('./SpecialReceipt').then((module) => ({ default: module.SpecialReceiptDialog })));

// Pestaña "Operaciones puntuales" del informe del cliente (en el admin se llaman inversiones especiales): lo que puso, cuando entro y, al cerrarse,
// lo que se le devuelve desglosado (capital + beneficio - comision). Sin % ni resultado parcial.

interface Props {
  clientId: string;
  holderName: string;
  clientCode: string;
  investments: ClientSpecialInvestment[];
  onEvent?: (event: { type: string; label: string }) => void;
}

type ReceiptRequest = { investment: ClientSpecialInvestment; kind: 'contribution' | 'return' } | null;

export const SpecialInvestmentsPanel: React.FC<Props> = ({ clientId, holderName, clientCode, investments, onEvent }) => {
  const { t } = useLang();
  const [receipt, setReceipt] = useState<ReceiptRequest>(null);

  // Aportaciones y devoluciones por fecha, de la mas antigua a la mas reciente: primero entra el dinero y luego vuelve.
  // El mismo dia, la aportacion va antes que la devolucion.
  const movements = investments
    .flatMap((investment) => [
      { key: `${investment.id}-in`, iso: investment.startIso, investment, kind: 'contribution' as const, amount: investment.amount },
      ...(investment.status === 'closed' && investment.closeIso
        ? [{ key: `${investment.id}-out`, iso: investment.closeIso, investment, kind: 'return' as const, amount: investment.returned ?? 0 }]
        : [])
    ])
    .sort((a, b) => a.iso.localeCompare(b.iso) || (a.kind === b.kind ? 0 : a.kind === 'contribution' ? -1 : 1));

  const openReceipt = (investment: ClientSpecialInvestment, kind: 'contribution' | 'return') => {
    setReceipt({ investment, kind });
    onEvent?.({ type: 'special_receipt_open', label: `${investment.name} · ${kind === 'contribution' ? 'Aportación' : 'Devolución'}` });
  };

  return (
    <div className="sip-root">
      {investments.map((investment) => {
        const closed = investment.status === 'closed';
        const profit = investment.profit ?? 0;
        return (
          <section className="sip-card" key={investment.id} aria-label={t('Operación puntual')}>
            <header className="sip-head">
              <div>
                <span className="sip-kicker">{t('Operación puntual')}</span>
                <h3>{investment.name}</h3>
              </div>
              <span className={`sip-status ${closed ? 'is-closed' : 'is-open'}`}>{closed ? t('Finalizada') : t('En curso')}</span>
            </header>

            <dl className="sip-facts">
              <div><dt>{t('Capital aportado')}</dt><dd>{formatCurrency(investment.amount)}</dd></div>
              <div><dt>{t('Fecha de entrada')}</dt><dd>{formatDay(investment.startIso)}</dd></div>
              {closed && investment.closeIso ? <div><dt>{t('Fecha de devolución')}</dt><dd>{formatDay(investment.closeIso)}</dd></div> : null}
            </dl>

            {closed ? (
              <table className="sip-breakdown">
                <caption>{t('Lo que se te ha devuelto')}</caption>
                <tbody>
                  <tr><th scope="row">{t('Capital aportado')}</th><td>{formatCurrency(investment.amount)}</td></tr>
                  <tr><th scope="row">{t('Beneficio')}</th><td className={profit < 0 ? 'is-negative' : 'is-positive'}>{profit < 0 ? '' : '+'}{formatCurrency(profit)}</td></tr>
                  {investment.commission ? <tr><th scope="row">{t('Comisión de éxito')}</th><td className="is-negative">-{formatCurrency(investment.commission)}</td></tr> : null}
                  <tr className="sip-total"><th scope="row">{t('Total devuelto')}</th><td>{formatCurrency(investment.returned ?? 0)}</td></tr>
                </tbody>
              </table>
            ) : null}

            <div className="sip-actions">
              <button type="button" onClick={() => openReceipt(investment, 'contribution')}>{t('Justificante de la aportación')}</button>
              {closed ? <button type="button" onClick={() => openReceipt(investment, 'return')}>{t('Justificante de la devolución')}</button> : null}
            </div>
          </section>
        );
      })}

      <section className="sip-card" aria-label={t('Aportaciones y devoluciones')}>
        <header className="sip-head"><h3>{t('Aportaciones y devoluciones')}</h3></header>
        <div className="sip-table-wrap">
          <table className="sip-movements">
            <thead><tr><th>{t('Fecha')}</th><th>{t('Tipo')}</th><th className="is-num">{t('Importe')}</th></tr></thead>
            <tbody>
              {movements.map((movement) => (
                <tr key={movement.key}>
                  <td>{formatDay(movement.iso)}</td>
                  <td>{movement.kind === 'contribution' ? t('Aportación') : t('Devolución')}</td>
                  <td className="is-num">{formatCurrency(movement.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {receipt ? (
        <React.Suspense fallback={null}>
          <SpecialReceiptDialog
            data={{ clientId, investment: receipt.investment, kind: receipt.kind }}
            holderName={holderName}
            clientCode={clientCode}
            onClose={() => setReceipt(null)}
            onDownloaded={(details) => onEvent?.({ type: 'special_receipt_download', label: details.filename })}
          />
        </React.Suspense>
      ) : null}
    </div>
  );
};
