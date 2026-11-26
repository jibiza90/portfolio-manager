import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ISSUER } from './AnnualReturns';
import { Marks, SIZES, eur, exportReceipt, shortDate, todayLabel, type ReceiptFormat } from './MovementReceipt';
import { stableDocumentDigits } from '../utils/movementReceipts';
import type { ClientSpecialInvestment } from '../utils/specialInvestments';
import { useLang } from '../i18n';
import { formatLongDay } from '../utils/dateLabels';
import './MovementReceipt.css';

// Justificantes de una inversion especial: la aportacion y la devolucion (capital + beneficio - comision).
// Mismo diseño, sello y firma que los justificantes normales. Nunca se muestra el % de comision.

export interface SpecialReceiptInput {
  clientId: string;
  investment: ClientSpecialInvestment;
  kind: 'contribution' | 'return';
}

interface DocProps {
  data: SpecialReceiptInput;
  number: string;
  holderName: string;
  clientCode: string;
  issuedAt: Date;
}

const operationIso = ({ investment, kind }: SpecialReceiptInput) => (kind === 'contribution' ? investment.startIso : investment.closeIso ?? investment.startIso);

// Siempre el mismo numero para la misma operacion, grande y sin el numero de cliente a la vista.
export const specialReceiptNumber = (data: SpecialReceiptInput) =>
  `JE-${operationIso(data).slice(0, 4)}-${stableDocumentDigits(`${data.clientId}|${data.investment.id}|${data.kind}`)}`;

const ReturnRows: React.FC<{ investment: ClientSpecialInvestment }> = ({ investment }) => {
  const { t } = useLang();
  const profit = investment.profit ?? 0;
  return (
    <>
      <tr><td className="mr-muted">{t('Capital aportado')}</td><td>{eur(investment.amount)}</td></tr>
      <tr><td className="mr-muted">{t('Beneficio')}</td><td>{profit < 0 ? `-${eur(profit)}` : eur(profit)}</td></tr>
      {investment.commission ? <tr><td className="mr-muted">{t('Comisión de éxito')}</td><td className="mr-neg">-{eur(investment.commission)}</td></tr> : null}
      <tr className="mr-total"><td>{t('Total devuelto')}</td><td>{eur(investment.returned ?? 0)}</td></tr>
    </>
  );
};

const ExtendedDoc = React.forwardRef<HTMLDivElement, DocProps>(({ data, number, holderName, clientCode, issuedAt }, ref) => {
  const { t, lang } = useLang();
  const { investment, kind } = data;
  const isContribution = kind === 'contribution';
  const iso = operationIso(data);
  return (
    <div ref={ref} className="mr-page mr-extended" style={SIZES.extended}>
      <div className="mr-head"><strong>JIGSA Capital Brokering - FZCO</strong><span>{t('Justificante de operación')}</span></div>
      <div className="mr-kicker">{t('Inversión especial')}</div>
      <h1>{isContribution ? t('Aportación a la inversión especial') : t('Devolución de la inversión especial')}</h1>
      <span className={`mr-tag ${isContribution ? 'is-in' : 'is-out'}`}>{isContribution ? t('Aportación') : t('Devolución')}</span>
      <dl className="mr-meta">
        <div><dt>{t('Titular')}</dt><dd>{holderName}</dd></div>
        <div><dt>{t('Código de cliente')}</dt><dd>{clientCode}</dd></div>
        <div><dt>{t('Nº de justificante')}</dt><dd>{number}</dd></div>
        <div><dt>{t('Fecha de emisión')}</dt><dd>{todayLabel(issuedAt)}</dd></div>
      </dl>
      <div className="mr-amount">
        <div><span>{isContribution ? t('Importe aportado') : t('Total devuelto')}</span><strong>{eur(isContribution ? investment.amount : investment.returned ?? 0)}</strong></div>
        <div className="mr-amount-side">{t('Fecha de la operación')}<b>{formatLongDay(iso, lang)}</b></div>
      </div>
      <p className="mr-statement">{t('JIGSA Capital Brokering - FZCO hace constar que, en la fecha indicada, ha registrado en la cuenta del titular la operación que se detalla a continuación.')}</p>

      <h2>{t('Detalle de la operación')}</h2>
      <table className="mr-table">
        <tbody>
          <tr><td className="mr-muted">{t('Tipo de operación')}</td><td>{isContribution ? t('Aportación · Inversión especial') : t('Devolución · Inversión especial')}</td></tr>
          <tr><td className="mr-muted">{t('Inversión especial')}</td><td>{investment.name}</td></tr>
          <tr><td className="mr-muted">{t('Fecha de entrada')}</td><td>{shortDate(investment.startIso)}</td></tr>
          {isContribution ? (
            <tr className="mr-total"><td>{t('Importe aportado')}</td><td>{eur(investment.amount)}</td></tr>
          ) : (
            <>
              <tr><td className="mr-muted">{t('Fecha de devolución')}</td><td>{shortDate(iso)}</td></tr>
              <ReturnRows investment={investment} />
            </>
          )}
        </tbody>
      </table>

      <div className="mr-sign">
        <div className="mr-issuer"><strong>{ISSUER.name}</strong><span>{t('Licencia n.º {numero}', { numero: ISSUER.license })}</span><span>{ISSUER.address}</span></div>
        <Marks />
      </div>
      <div className="mr-foot"><span>{number} · {t('Versión extendida')}</span><span>{t('Página 1 de 1')}</span></div>
    </div>
  );
});
ExtendedDoc.displayName = 'SpecialExtendedReceipt';

const CompactDoc = React.forwardRef<HTMLDivElement, DocProps>(({ data, number, holderName, clientCode, issuedAt }, ref) => {
  const { t, lang } = useLang();
  const { investment, kind } = data;
  const isContribution = kind === 'contribution';
  const iso = operationIso(data);
  return (
    <div ref={ref} className="mr-page mr-compact" style={SIZES.compact}>
      <div className="mr-top"><strong>JIGSA Capital Brokering - FZCO</strong><b>{isContribution ? t('Justificante de aportación') : t('Justificante de devolución')}</b><span>{number}</span></div>
      <div className="mr-mid">
        <div>
          <div className="mr-big"><span>{isContribution ? t('Aportación · Inversión especial') : t('Devolución · Inversión especial')}</span><strong>{eur(isContribution ? investment.amount : investment.returned ?? 0)}</strong><small>{formatLongDay(iso, lang)}</small></div>
          <div className="mr-who"><div>{t('Titular:')} <b>{holderName}</b></div><div>{t('Código de cliente:')} <b>{clientCode}</b></div><div>{t('Emitido el {fecha}', { fecha: todayLabel(issuedAt) })}</div></div>
        </div>
        <table className="mr-table">
          <tbody>
            <tr><td className="mr-muted">{t('Fecha de la operación')}</td><td>{shortDate(iso)}</td></tr>
            {isContribution
              ? <tr className="mr-total"><td>{t('Importe aportado')}</td><td>{eur(investment.amount)}</td></tr>
              : <ReturnRows investment={investment} />}
          </tbody>
        </table>
      </div>
      <div className="mr-bottom">
        <div className="mr-issuer"><strong>{ISSUER.name}</strong><span>{t('Licencia n.º {numero}', { numero: ISSUER.license })} · IFZA Business Park, DDP, Dubai, United Arab Emirates</span></div>
        <Marks />
      </div>
    </div>
  );
});
CompactDoc.displayName = 'SpecialCompactReceipt';

export const SpecialReceiptDialog: React.FC<{
  data: SpecialReceiptInput;
  holderName: string;
  clientCode: string;
  onClose: () => void;
  onDownloaded?: (details: { filename: string; format: ReceiptFormat }) => void;
}> = ({ data, holderName, clientCode, onClose, onDownloaded }) => {
  const { t } = useLang();
  const [format, setFormat] = useState<ReceiptFormat>('compact');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issuedAt] = useState(() => new Date());
  const extendedRef = useRef<HTMLDivElement>(null);
  const compactRef = useRef<HTMLDivElement>(null);
  const isContribution = data.kind === 'contribution';
  const iso = operationIso(data);
  const number = specialReceiptNumber(data);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const download = async () => {
    const page = (format === 'extended' ? extendedRef : compactRef).current;
    if (!page || busy) return;
    setBusy(true);
    setError(null);
    const filename = `justificante-inversion-especial-${isContribution ? 'aportacion' : 'devolucion'}-${iso}-${clientCode}${format === 'compact' ? '-resumido' : ''}.pdf`;
    try {
      await exportReceipt(page, format, filename);
      onDownloaded?.({ filename, format });
    } catch (downloadError) {
      console.error('No se pudo generar el justificante', downloadError);
      setError('No se pudo generar el PDF. Inténtalo de nuevo.');
    } finally {
      setBusy(false);
    }
  };

  const docProps = { data, number, holderName, clientCode, issuedAt };

  return createPortal(
    <div className="mr-overlay" role="dialog" aria-modal="true" aria-label={t('Justificante de operación')} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="mr-box">
        <h3>{isContribution
          ? t('Justificante de la aportación del {fecha}', { fecha: shortDate(iso) })
          : t('Justificante de la devolución del {fecha}', { fecha: shortDate(iso) })}</h3>
        <p>{t('Elige el formato que prefieras. Puedes descargar los dos.')}</p>
        <div className="mr-options">
          <div className={`mr-option${format === 'extended' ? ' is-selected' : ''}`} onClick={() => setFormat('extended')}>
            <button type="button" className="mr-option-title" aria-pressed={format === 'extended'}><span className="mr-radio" aria-hidden="true" />{t('Extendido')}</button>
            <small>{t('Con el detalle de la operación.')}</small>
            <div className="mr-thumb"><div className="mr-thumb-frame is-extended"><div className="mr-thumb-scale"><ExtendedDoc ref={extendedRef} {...docProps} /></div></div></div>
          </div>
          <div className={`mr-option${format === 'compact' ? ' is-selected' : ''}`} onClick={() => setFormat('compact')}>
            <button type="button" className="mr-option-title" aria-pressed={format === 'compact'}><span className="mr-radio" aria-hidden="true" />{t('Resumido')}</button>
            <small>{t('Tamaño recibo, como los del banco.')}</small>
            <div className="mr-thumb"><div className="mr-thumb-frame is-compact"><div className="mr-thumb-scale"><CompactDoc ref={compactRef} {...docProps} /></div></div></div>
          </div>
        </div>
        {error ? <p className="mr-error" role="alert">{t(error)}</p> : null}
        <div className="mr-actions">
          <span>{t('PDF de una página con sello y firma de JIGSA.')}</span>
          <div>
            <button type="button" className="mr-ghost" onClick={onClose}>{t('Cerrar')}</button>
            <button type="button" className="mr-download" disabled={busy} onClick={() => { void download(); }}>
              {busy ? t('Generando PDF…') : format === 'extended' ? t('Descargar extendido') : t('Descargar resumido')}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
