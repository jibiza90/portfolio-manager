import React from 'react';
import { useLang } from '../../i18n';
import { PatrimonyTrendChart } from '../PatrimonyTrendChart';
import type {
  ClosingRow,
  MonthBreakdown,
  MonthStat,
  PortalDesignModel,
  SimpleMovement
} from './portalModel';
import { useCountUp } from './designHooks';

// Secciones del area de cliente para los diseños de demo1. Mismos textos, mismas cifras y mismas funciones
// que la pantalla actual: todos los valores llegan ya calculados en "model".

type Props = { model: PortalDesignModel };
type Tone = 'is-up' | 'is-down' | '';
const tone = (value: number): Tone => (value >= 0 ? 'is-up' : 'is-down');

const splitIsoDate = (iso: string) => {
  const [yy, mm, dd] = iso.split('-');
  return `${dd}/${mm}/${yy}`;
};

// Celda de tabla con su etiqueta (en el movil cada fila se lee como una ficha).
const Cell: React.FC<React.TdHTMLAttributes<HTMLTableCellElement> & { label?: string; num?: boolean }> = ({ label, num, className, children, ...rest }) => (
  <td data-label={label} className={`${num ? 'cpd-td-num ' : ''}${className ?? ''}`.trim() || undefined} {...rest}>{children}</td>
);

const Pills: React.FC<{
  label: string;
  options: Array<{ value: string; text: string; pressed: boolean; className?: string }>;
  onChoose: (value: string) => void;
  className?: string;
}> = ({ label, options, onChoose, className }) => (
  <div className={`cpd-pills${className ? ` ${className}` : ''}`} role="group" aria-label={label}>
    {options.map((option) => (
      <button
        key={option.value}
        type="button"
        className={option.className}
        aria-pressed={option.pressed}
        onClick={() => onChoose(option.value)}
      >
        {option.text}
      </button>
    ))}
  </div>
);

const SelectField: React.FC<{
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: React.ReactNode;
}> = ({ label, value, onChange, children }) => (
  <label className="cpd-field">
    <span>{label}</span>
    <select value={value} onChange={(event) => onChange(event.target.value)}>{children}</select>
  </label>
);

const SectionHead: React.FC<{ eyebrow?: string; title: string; text?: string; action?: React.ReactNode }> = ({ eyebrow, title, text, action }) => (
  <header className="cpd-section-head">
    <div className="cpd-section-titles">
      {eyebrow ? <p className="cpd-eyebrow">{eyebrow}</p> : null}
      <h2 className="cpd-section-title">{title}</h2>
      {text ? <p className="cpd-section-text">{text}</p> : null}
    </div>
    {action ? <div className="cpd-section-action">{action}</div> : null}
  </header>
);

// Globo con el desglose de aportaciones o retiradas (mismo contenido que la pantalla actual).
const useHistoryTooltip = (model: PortalDesignModel) => {
  const { t } = useLang();
  return (type: 'increment' | 'decrement', total: number) => {
    const movements: SimpleMovement[] = type === 'increment' ? model.capital.contributionMovements : model.capital.withdrawalMovements;
    return (
      <div className="cpd-tip-history">
        <h5>{type === 'increment' ? t('Aportaciones registradas') : t('Retiradas registradas')}</h5>
        {movements.length > 0 ? (
          <div className="cpd-tip-history-list">
            {movements.map((movement, index) => (
              <div key={`${type}-${movement.iso}-${movement.amount}-${index}`}>
                <time dateTime={movement.iso}>{model.fmt.shortDate(movement.iso)}</time>
                <b className={type === 'increment' ? 'is-up' : 'is-down'}>
                  {type === 'increment' ? '+' : '-'}{model.fmt.currency(movement.amount)}
                </b>
              </div>
            ))}
          </div>
        ) : (
          <p>{type === 'increment' ? t('No hay aportaciones registradas.') : t('No hay retiradas registradas.')}</p>
        )}
        <div className="cpd-tip-history-total">
          <span>{t('Total')}</span>
          <b>{model.fmt.currency(total)}</b>
        </div>
      </div>
    );
  };
};

const HistoryFigure: React.FC<Props & { label: string; total: number; type: 'increment' | 'decrement'; className?: string }> = ({ model, label, total, type, className }) => {
  const { t } = useLang();
  const content = useHistoryTooltip(model)(type, total);
  const show = (element: Element, placement: 'top' | 'bottom') => model.tooltip.show(element, content, { tone: 'light', preferredPlacement: placement, maxWidth: 360 });
  return (
    <div
      className={`cpd-figure cpd-figure-history is-${type}${className ? ` ${className}` : ''}`}
      tabIndex={0}
      aria-label={t('{etiqueta}: {importe}. Ver desglose de movimientos.', { etiqueta: label, importe: model.fmt.currency(total) })}
      onMouseEnter={(event) => show(event.currentTarget, 'top')}
      onMouseLeave={(event) => model.tooltip.hide(event.currentTarget)}
      onFocus={(event) => show(event.currentTarget, 'top')}
      onBlur={(event) => model.tooltip.hide(event.currentTarget)}
      onPointerDown={(event) => show(event.currentTarget, 'bottom')}
    >
      <span className="cpd-figure-label">{label}</span>
      <strong className="cpd-figure-value cpd-num">{model.fmt.currency(total)}</strong>
      <span className="cpd-figure-more" aria-hidden="true" />
    </div>
  );
};

const Figure: React.FC<{
  label: string;
  value: React.ReactNode;
  tooltip?: string;
  valueClassName?: string;
  className?: string;
  children?: React.ReactNode;
  dataTour?: string;
}> = ({ label, value, tooltip, valueClassName, className, children, dataTour }) => (
  <div className={`cpd-figure${className ? ` ${className}` : ''}`} tabIndex={0} data-tooltip={tooltip} data-tour={dataTour}>
    <span className="cpd-figure-label">{label}</span>
    <strong className={`cpd-figure-value cpd-num${valueClassName ? ` ${valueClassName}` : ''}`}>{value}</strong>
    {children}
  </div>
);

// ---------------------------------------------------------------- Resumen
export const HeroSection: React.FC<Props & { decoration?: React.ReactNode }> = ({ model, decoration }) => {
  const { t } = useLang();
  const { summary, fmt, tooltip } = model;
  const animatedBalance = useCountUp(summary.balance);
  const hasPending = summary.pendingRows.length > 0;
  const showPending = (element: Element) => tooltip.show(element, summary.pendingBalanceTooltip, { tone: 'light', preferredPlacement: 'bottom', maxWidth: 410 });
  return (
    <section className="cpd-hero" data-tour="resumen" data-analytics-section="Resumen principal">
      <div
        className="cpd-hero-balance"
        tabIndex={0}
        data-tooltip={hasPending ? undefined : t('Saldo actual de tu cartera a fecha del informe.')}
      >
        <p className="cpd-hero-label">{t('Saldo actual')}</p>
        <div
          className="cpd-hero-figure"
          onMouseEnter={hasPending ? (event) => showPending(event.currentTarget) : undefined}
          onMouseLeave={hasPending ? (event) => tooltip.hide(event.currentTarget) : undefined}
          onFocus={hasPending ? (event) => showPending(event.currentTarget) : undefined}
          onBlur={hasPending ? (event) => tooltip.hide(event.currentTarget) : undefined}
          onPointerDown={hasPending ? (event) => showPending(event.currentTarget) : undefined}
        >
          <strong className="cpd-num cpd-hero-amount" data-final={fmt.currency(summary.balance)}>{fmt.currency(animatedBalance)}</strong>
          {hasPending ? <button type="button" className="cpd-asterisk" aria-label={t('Ver desglose del saldo actualizado')}>*</button> : null}
        </div>
        {decoration}
      </div>
      <div className="cpd-hero-month">
        <Figure
          className="cpd-hero-stat"
          label={t('Rentabilidad {mes}', { mes: summary.latestMonthLabel })}
          value={fmt.signedPercent(summary.lastMonthReturn)}
          valueClassName={tone(summary.lastMonthReturn)}
          tooltip={t('Rentabilidad TWR de {mes}. Mide el rendimiento de la estrategia sin contar aportaciones ni retiradas.', { mes: summary.latestMonthLabel })}
        />
        <Figure
          className="cpd-hero-stat"
          label={t('Beneficio {mes}', { mes: summary.latestMonthLabel })}
          value={fmt.signedCurrency(summary.lastMonthProfit)}
          valueClassName={tone(summary.lastMonthProfit)}
          tooltip={t('Beneficio generado en euros durante {mes}. Incluye el efecto real del capital invertido y de las aportaciones del mes.', { mes: summary.latestMonthLabel })}
        />
      </div>
    </section>
  );
};

export const PendingSection: React.FC<Props> = ({ model }) => {
  const { t } = useLang();
  const { summary, fmt } = model;
  if (summary.pendingRows.length === 0) return null;
  return (
    <section className="cpd-pending" data-tour="en-curso" aria-label={t('Movimientos de capital posteriores al último cierre')}>
      <div className="cpd-pending-head">
        <div>
          <p className="cpd-eyebrow">{t('Actualización de capital')}</p>
          <h2 className="cpd-pending-title">{t('Movimientos posteriores al último cierre publicado')}</h2>
        </div>
        <strong className="cpd-pending-balance cpd-num">{fmt.currency(summary.balance)}</strong>
      </div>
      <ul className="cpd-pending-list">
        {summary.pendingRows.map((movement) => (
          <li key={`${movement.iso}-${movement.type}-${movement.amount}`}>
            <span className="cpd-pending-date cpd-num">{fmt.shortDate(movement.iso)}</span>
            <strong className="cpd-pending-type">{movement.type === 'increment' ? t('Aportación') : t('Retirada')}</strong>
            <b className={`cpd-pending-amount cpd-num ${movement.type === 'increment' ? 'is-up' : 'is-down'}`}>
              {movement.type === 'increment' ? '+' : '-'}{fmt.currency(movement.amount)}
            </b>
            <span className="cpd-pending-after cpd-num">{t('Saldo:')} {fmt.currency(movement.balance)}</span>
          </li>
        ))}
      </ul>
      <p className="cpd-pending-note">{t('El saldo ya incluye estos movimientos. La rentabilidad y el beneficio se actualizarán con la próxima publicación.')}</p>
      <p className="cpd-pending-close">{t('Último cierre publicado:')} {summary.latestPublishedCloseLabel}</p>
    </section>
  );
};

export const KpisSection: React.FC<Props> = ({ model }) => {
  const { t } = useLang();
  const { capital, fmt } = model;
  return (
    <section className="cpd-kpis" data-tour="capital" data-analytics-section="Indicadores acumulados">
      <HistoryFigure model={model} label={t('Capital aportado')} total={capital.increments} type="increment" />
      <Figure
        label={t('TWR acumulado')}
        value={fmt.signedPercent(capital.twrPct)}
        valueClassName={tone(capital.twrPct)}
        tooltip={t('Rentabilidad acumulada de la estrategia desde {fecha}. No se ve afectada por aportaciones o retiradas.', { fecha: capital.firstRegisteredDateLabel })}
      />
      <Figure
        label={t('Beneficio acumulado')}
        value={fmt.signedCurrency(capital.profit)}
        valueClassName={tone(capital.profit)}
        tooltip={t('Beneficio acumulado generado desde {fecha} hasta la fecha del informe.', { fecha: capital.firstRegisteredDateLabel })}
      />
      <HistoryFigure model={model} label={t('Capital retirado')} total={capital.decrements} type="decrement" />
      <Figure
        label={t('Rentabilidad total')}
        value={capital.totalReturn !== null ? fmt.signedPercent(capital.totalReturn) : t('No aplicable')}
        valueClassName={capital.totalReturn !== null ? tone(capital.totalReturn) : ''}
        tooltip={t('Beneficio acumulado dividido entre todo lo que has aportado desde el inicio.')}
        dataTour="rentabilidad"
      >
        {capital.showNewCalculation ? (
          <button type="button" className="cpd-new-calc" onClick={capital.openNewCalculation}>{t('Nuevo cálculo')}</button>
        ) : null}
      </Figure>
    </section>
  );
};

export const NoteSection: React.FC<Props> = ({ model }) => {
  const { t } = useLang();
  const show = (element: Element) => model.tooltip.show(element, model.note.exampleTooltip, { tone: 'warm', preferredPlacement: 'bottom', maxWidth: 480 });
  return (
    <section className="cpd-note" data-analytics-section="Explicación de rentabilidad">
      <div className="cpd-note-head">
        <h2 className="cpd-note-title">{t('Cómo interpretar el TWR y la rentabilidad total')}</h2>
        <button
          type="button"
          className="cpd-note-example"
          onMouseEnter={(event) => show(event.currentTarget)}
          onMouseLeave={(event) => model.tooltip.hide(event.currentTarget)}
          onFocus={(event) => show(event.currentTarget)}
          onBlur={(event) => model.tooltip.hide(event.currentTarget)}
          onPointerDown={(event) => show(event.currentTarget)}
        >
          {t('Ejemplo')}
        </button>
      </div>
      <div className="cpd-note-body">
        <p><strong>{t('TWR (rentabilidad ponderada por el tiempo):')}</strong> {t('Lo que ha rendido la inversión, sin que influya cuándo has metido o sacado dinero. Sirve para saber si la gestión lo ha hecho bien y es la cifra que se compara con otros fondos.')}</p>
        <p><strong>{t('Rentabilidad total:')}</strong> {t('Lo que has ganado sobre todo lo que has aportado desde el inicio. Responde a: de todo lo que he puesto, ¿cuánto he ganado?')}</p>
      </div>
    </section>
  );
};

export const CapitalSection: React.FC<Props> = ({ model }) => {
  const { t } = useLang();
  const { capital, summary, fmt } = model;
  return (
    <section className="cpd-capital" data-analytics-section="Capital y beneficio acumulado">
      <SectionHead title={t('Capital y beneficio acumulado')} text={t('Separación entre capital aportado, retiradas y beneficio obtenido.')} />
      <div className="cpd-capital-grid">
        <HistoryFigure model={model} label={t('Capital aportado')} total={capital.increments} type="increment" />
        <HistoryFigure model={model} label={t('Capital retirado')} total={capital.decrements} type="decrement" />
        <Figure label={t('Capital neto aportado')} value={fmt.currency(capital.netCapital)} tooltip={t('Capital aportado menos capital retirado.')} />
        <Figure label={t('Beneficio acumulado')} value={fmt.signedCurrency(capital.profit)} valueClassName={tone(capital.profit)} tooltip={t('Beneficio acumulado generado desde el inicio de la relación.')} />
        <Figure className="is-total" label={t('Saldo actual')} value={fmt.currency(summary.balance)} tooltip={t('Saldo actual de la cartera del cliente.')} />
      </div>
    </section>
  );
};

// ---------------------------------------------------------------- Detalle de un mes (mismas cifras que la pantalla actual)
const MonthDetail: React.FC<Props & { month: MonthStat; breakdown: MonthBreakdown }> = ({ model, month, breakdown }) => {
  const { t } = useLang();
  const { fmt } = model;
  const detail = model.detail.get(month, breakdown);
  const { visibleInitialPct, visibleInitialProfit, withdrawals, openingCapital, totalContributions, totalWithdrawals, explainedTotalProfit } = detail;
  return (
    <div className="cpd-detail">
      <p className="cpd-detail-title"><strong>{t('Detalle de rentabilidad del mes -')} {fmt.month(month.month)}</strong></p>
      {totalWithdrawals > 0 ? (
        <div className="cpd-detail-story">
          <strong className="cpd-detail-opening">{t('Saldo al inicio del mes:')} <span className="cpd-num">{fmt.currency(openingCapital)}</span></strong>
          <p>{t('Este saldo se distribuye de la siguiente manera:')}</p>
          <ul>
            <li>
              <strong>{fmt.currency(breakdown.initialCapital)}</strong> {t('continuaron invertidos hasta final de mes, obtuvieron un')} <strong>{fmt.signedPercent(visibleInitialPct)}</strong> {t('y generaron')} <strong>{fmt.currency(visibleInitialProfit)}</strong>.
            </li>
            {withdrawals.map((withdrawal) => (
              <li key={`story-withdrawal-${withdrawal.iso}-${withdrawal.amount}`}>
                <strong>{fmt.currency(withdrawal.amount)}</strong> {t('estuvieron invertidos hasta su retirada el')} <strong>{fmt.shortDate(withdrawal.iso)}</strong>{t(', obtuvieron un')} <strong>{fmt.signedPercent((withdrawal.returnPct ?? 0) * 100)}</strong> {t('y generaron')} <strong>{fmt.currency(withdrawal.profit)}</strong>.
              </li>
            ))}
            {breakdown.contributions.map((contribution) => (
              <li key={`story-contribution-${contribution.iso}-${contribution.amount}`}>
                {t('La aportación de')} <strong>{fmt.currency(contribution.amount)}</strong> {t('del')} <strong>{fmt.shortDate(contribution.iso)}</strong> {t('obtuvo un')} <strong>{fmt.signedPercent(contribution.returnPct * 100)}</strong> {t('y generó')} <strong>{fmt.currency(contribution.profit)}</strong>.
              </li>
            ))}
          </ul>
          <div className="cpd-detail-total">
            <span>{t('Beneficio total del mes')}</span>
            <strong className="cpd-num">{fmt.currency(explainedTotalProfit)}</strong>
          </div>
        </div>
      ) : (
        <dl className="cpd-detail-flow">
          <div><dt>{t('Saldo al inicio del mes')}</dt><dd className="cpd-num">{fmt.currency(openingCapital)}</dd></div>
          {totalContributions > 0 ? <div><dt>{t('Aportaciones del mes')}</dt><dd className="cpd-num">+{fmt.currency(totalContributions)}</dd></div> : null}
          <div className="is-final"><dt>{t('Saldo al cierre del mes')}</dt><dd className="cpd-num">{fmt.currency(month.endBalance ?? 0)}</dd></div>
        </dl>
      )}
      <table className="cpd-table cpd-detail-table">
        <thead>
          <tr>
            <th>{t('Concepto')}</th>
            <th className="cpd-th-num">{t('Importe')}</th>
            <th className="cpd-th-num">{t('Rentabilidad aplicada')}</th>
            <th className="cpd-th-num">{t('Beneficio generado')}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <Cell label={t('Concepto')}>{withdrawals.length > 0 ? t('Capital mantenido hasta final de mes') : t('Posición inicial del mes')}</Cell>
            <Cell label={t('Importe')} num>{fmt.currency(breakdown.initialCapital)}</Cell>
            <Cell label={t('Rentabilidad aplicada')} num className={tone(visibleInitialPct)}>{fmt.percent(visibleInitialPct)}</Cell>
            <Cell label={t('Beneficio generado')} num className={tone(visibleInitialProfit)}>{fmt.currency(visibleInitialProfit)}</Cell>
          </tr>
          {breakdown.contributions.map((contribution) => (
            <tr key={`${contribution.iso}-${contribution.amount}`}>
              <Cell label={t('Concepto')}>{t('Aportación incorporada el')} {fmt.shortDate(contribution.iso)}</Cell>
              <Cell label={t('Importe')} num>{fmt.currency(contribution.amount)}</Cell>
              <Cell label={t('Rentabilidad aplicada')} num className={tone(contribution.returnPct)}>{fmt.percent(contribution.returnPct * 100)}</Cell>
              <Cell label={t('Beneficio generado')} num className={tone(contribution.profit)}>{fmt.currency(contribution.profit)}</Cell>
            </tr>
          ))}
          {withdrawals.map((withdrawal) => (
            <tr key={`${withdrawal.iso}-${withdrawal.amount}-withdrawal`}>
              <Cell label={t('Concepto')}>{t('Capital retirado el')} {fmt.shortDate(withdrawal.iso)}</Cell>
              <Cell label={t('Importe')} num>{fmt.currency(withdrawal.amount)}</Cell>
              <Cell label={t('Rentabilidad aplicada')} num className={tone(withdrawal.returnPct ?? 0)}>
                {withdrawal.returnPct === undefined ? '—' : fmt.percent(withdrawal.returnPct * 100)}
              </Cell>
              <Cell label={t('Beneficio generado')} num className={tone(withdrawal.profit)}>{fmt.currency(withdrawal.profit)}</Cell>
            </tr>
          ))}
          <tr className="cpd-row-total">
            <Cell label={t('Concepto')}>{t('Beneficio total del mes')}</Cell>
            <Cell label={t('Importe')} num className="cpd-td-empty">—</Cell>
            <Cell label={t('Rentabilidad aplicada')} num className="cpd-td-empty">—</Cell>
            <Cell label={t('Beneficio generado')} num className={tone(explainedTotalProfit)}>{fmt.currency(explainedTotalProfit)}</Cell>
          </tr>
        </tbody>
      </table>
      <div className="cpd-detail-check">
        <span>{t('Comprobación del saldo final')}</span>
        <strong className="cpd-num">
          {fmt.currency(openingCapital)}
          {totalContributions > 0 ? ` + ${fmt.currency(totalContributions)}` : ''}
          {totalWithdrawals > 0 ? ` - ${fmt.currency(totalWithdrawals)}` : ''}
          {` ${fmt.signedCurrency(explainedTotalProfit)} = ${fmt.currency(month.endBalance ?? 0)}`}
        </strong>
      </div>
    </div>
  );
};

const DetailRow: React.FC<Props & { id: string; colSpan: number; children: React.ReactNode }> = ({ id, colSpan, children }) => (
  <tr id={id} className="cpd-detail-row">
    <td colSpan={colSpan}>{children}</td>
  </tr>
);

const SimpleClosingDetail: React.FC<Props & { row: ClosingRow }> = ({ model, row }) => {
  const { t } = useLang();
  const { fmt } = model;
  return (
    <div className="cpd-detail cpd-detail-simple">
      <div>
        <span className="cpd-eyebrow">{t('Composición del cierre')}</span>
        <strong className="cpd-detail-simple-month">{fmt.month(row.month.month)}</strong>
        <p>{row.increments || row.decrements
          ? t('Los movimientos de capital del mes ya están incorporados en el saldo final. Este cierre no dispone de un desglose intramensual adicional.')
          : t('El mes no contiene aportaciones ni retiradas. El resultado corresponde a la evolución de la posición durante el periodo.')}</p>
      </div>
      <div className="cpd-equation cpd-num">
        <span>{fmt.currency(row.opening)}</span>
        {row.increments ? <><b>+</b><span>{fmt.currency(row.increments)}</span></> : null}
        {row.decrements ? <><b>-</b><span>{fmt.currency(row.decrements)}</span></> : null}
        <b>{row.profit >= 0 ? '+' : '-'}</b>
        <span>{fmt.currency(Math.abs(row.profit))}</span>
        <b>=</b>
        <strong>{fmt.currency(row.balance)}</strong>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------- Cierres
export const ClosingSection: React.FC<Props> = ({ model }) => {
  const { t } = useLang();
  const { closing, fmt, detail } = model;
  return (
    <section className="cpd-closing" data-tour="historial" data-analytics-section="Cierres y composición del resultado">
      <SectionHead
        eyebrow={t('Trazabilidad mensual')}
        title={t('Cierres y composición del resultado')}
        text={t('Saldo inicial, movimientos de capital, resultado y saldo final de cada cierre mensual.')}
      />
      {closing.years.length > 1 ? (
        <Pills
          label={t('Elegir año de los cierres')}
          options={['all', ...closing.years].map((year) => ({ value: year, text: year === 'all' ? t('Todo') : year, pressed: closing.selectedYear === year }))}
          onChoose={closing.chooseYear}
        />
      ) : null}
      <p className="cpd-hint">
        <span className="cpd-hint-icon" aria-hidden="true">+</span>
        <span>{t('Pulsa el botón')} <strong>+</strong> {t('de cualquier mes para consultar la composición completa del resultado.')}</span>
      </p>
      <div className="cpd-table-wrap">
        <table className="cpd-table cpd-closing-table">
          <thead>
            <tr>
              <th aria-label={t('Abrir detalle')} className="cpd-th-toggle" />
              <th>{t('Mes')}</th>
              <th className="cpd-th-num">{t('Saldo inicial')}</th>
              <th className="cpd-th-num">{t('Aportaciones')}</th>
              <th className="cpd-th-num">{t('Retiradas')}</th>
              <th className="cpd-th-num">{t('Resultado')}</th>
              <th className="cpd-th-num">{t('Rentabilidad')}</th>
              <th className="cpd-th-num">{t('Saldo final')}</th>
            </tr>
          </thead>
          <tbody>
            {closing.rows.map((row, index) => {
              const expanded = detail.isOpen('monthly', row.monthKey);
              const { movementTag, yearSummary } = closing.extras(index);
              const monthName = fmt.month(row.month.month);
              return (
                <React.Fragment key={row.monthKey}>
                  <tr className={`cpd-closing-row${expanded ? ' is-open' : ''}`}>
                    <td className="cpd-td-toggle">
                      <button
                        type="button"
                        className="cpd-toggle"
                        aria-expanded={expanded}
                        aria-controls={expanded ? `report-month-detail-monthly-${row.monthKey}` : undefined}
                        aria-label={expanded ? t('Ocultar detalle de {mes}', { mes: monthName }) : t('Ver detalle de {mes}', { mes: monthName })}
                        title={expanded ? t('Ocultar composición del resultado') : t('Ver composición del resultado')}
                        onClick={() => detail.toggle(row.monthKey, 'monthly')}
                      >
                        {expanded ? '-' : '+'}
                      </button>
                    </td>
                    <td className="cpd-td-month">
                      <strong>{monthName}</strong>
                      {movementTag ? <span className="cpd-tag">{t(movementTag)}</span> : null}
                    </td>
                    <Cell label={t('Saldo inicial')} num>{fmt.currency(row.opening)}</Cell>
                    <Cell label={t('Aportaciones')} num className={row.increments ? 'is-in' : 'cpd-td-empty'}>{row.increments ? `+${fmt.currency(row.increments)}` : '\u2014'}</Cell>
                    <Cell label={t('Retiradas')} num className={row.decrements ? 'is-out' : 'cpd-td-empty'}>{row.decrements ? `-${fmt.currency(row.decrements)}` : '\u2014'}</Cell>
                    <Cell label={t('Resultado')} num className={tone(row.profit)}>{fmt.signedCurrency(row.profit)}</Cell>
                    <Cell label={t('Rentabilidad')} num className={tone(row.returnPct)}>{fmt.signedPercent(row.returnPct)}</Cell>
                    <Cell label={t('Saldo final')} num className="cpd-td-strong"><strong>{fmt.currency(row.balance)}</strong></Cell>
                  </tr>
                  {expanded ? (
                    <DetailRow model={model} id={`report-month-detail-monthly-${row.monthKey}`} colSpan={8}>
                      {row.breakdown
                        ? <MonthDetail model={model} month={row.month} breakdown={row.breakdown} />
                        : <SimpleClosingDetail model={model} row={row} />}
                    </DetailRow>
                  ) : null}
                  {yearSummary ? (
                    <tr className="cpd-row-total">
                      <td className="cpd-td-toggle" />
                      <td className="cpd-td-month">
                        <strong>{yearSummary.isComplete ? t('Total {year}', { year: row.year }) : t('Subtotal {year}', { year: row.year })}</strong>
                        {!yearSummary.isComplete ? <span className="cpd-tag">{t('Periodo mostrado')}</span> : null}
                      </td>
                      <Cell label={t('Saldo inicial')} num>{fmt.currency(yearSummary.opening)}</Cell>
                      <Cell label={t('Aportaciones')} num className={yearSummary.increments ? 'is-in' : 'cpd-td-empty'}>{yearSummary.increments ? `+${fmt.currency(yearSummary.increments)}` : '\u2014'}</Cell>
                      <Cell label={t('Retiradas')} num className={yearSummary.decrements ? 'is-out' : 'cpd-td-empty'}>{yearSummary.decrements ? `-${fmt.currency(yearSummary.decrements)}` : '\u2014'}</Cell>
                      <Cell label={t('Resultado')} num className={tone(yearSummary.profit)}>{fmt.signedCurrency(yearSummary.profit)}</Cell>
                      <Cell label={t('Rentabilidad')} num className={tone(yearSummary.returnPct)}>{fmt.signedPercent(yearSummary.returnPct)}</Cell>
                      <Cell label={t('Saldo final')} num className="cpd-td-strong"><strong>{fmt.currency(yearSummary.balance)}</strong></Cell>
                    </tr>
                  ) : null}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
};

// ---------------------------------------------------------------- Analisis por periodo
export const PeriodSection: React.FC<Props> = ({ model }) => {
  const { t } = useLang();
  const { period, fmt } = model;
  return (
    <section className="cpd-period" data-analytics-section="Análisis por periodo">
      <SectionHead
        eyebrow={t('Filtro global')}
        title={t('Análisis por periodo')}
        text={t('Este filtro afecta solo a los gráficos, tablas, resultados y movimientos de abajo.')}
      />
      <div className="cpd-fields">
        <SelectField label={t('Periodo')} value={period.preset} onChange={period.setPreset}>
          <option value="last12">{t('Últimos 12 meses')}</option>
          <option value="all">{t('Todo el histórico')}</option>
          <option value="2025">{t('Año 2025')}</option>
          <option value="2026">{t('Año 2026')}</option>
          <option value="last3">{t('Últimos 3 meses')}</option>
          <option value="last6">{t('Últimos 6 meses')}</option>
          <option value="custom">{t('Personalizado')}</option>
        </SelectField>
        {period.preset === 'custom' ? (
          <>
            <SelectField label={t('Desde')} value={period.start} onChange={period.setStart}>
              <option value="">{t('Inicio')}</option>
              {period.options.map((option) => <option key={`from-${option.key}`} value={option.key}>{option.label}</option>)}
            </SelectField>
            <SelectField label={t('Hasta')} value={period.end} onChange={period.setEnd}>
              <option value="">{t('Actual')}</option>
              {period.options.map((option) => <option key={`to-${option.key}`} value={option.key}>{option.label}</option>)}
            </SelectField>
          </>
        ) : null}
      </div>
      <div className="cpd-period-grid">
        {Math.abs(period.startBalance) > 0.01 ? (
          <Figure label={t('Valor inicial periodo')} value={fmt.currency(period.startBalance)} tooltip={t('Valor de la cartera al inicio del periodo seleccionado.')} />
        ) : null}
        <Figure className="is-key" label={t('Valor final del periodo')} value={fmt.currency(period.endBalance)} tooltip={t('Valor de la cartera al final del periodo seleccionado.')} />
        <Figure className="is-key" label={t('Beneficio del periodo')} value={fmt.signedCurrency(period.profit)} valueClassName={tone(period.profit)} tooltip={t('Beneficio generado dentro del periodo seleccionado.')} />
        <Figure className="is-key" label={t('Rentabilidad periodo')} value={fmt.signedPercent(period.returnPct * 100)} valueClassName={tone(period.returnPct)} tooltip={t('Rentabilidad acumulada del periodo, sin mezclarla con aportaciones o retiradas.')} />
        <Figure label={t('Capital aportado del periodo')} value={fmt.currency(period.increments)} tooltip={t('Dinero ingresado por el cliente dentro del periodo seleccionado.')} />
        <Figure label={t('Capital retirado del periodo')} value={fmt.currency(period.decrements)} tooltip={t('Dinero retirado por el cliente dentro del periodo seleccionado.')} />
        <Figure label={t('Capital neto del periodo')} value={fmt.currency(period.netCapital)} tooltip={t('Capital aportado menos capital retirado dentro del periodo seleccionado.')} />
      </div>
    </section>
  );
};

// ---------------------------------------------------------------- Grafico mensual
export const MonthlySection: React.FC<Props> = ({ model }) => {
  const { t } = useLang();
  const { chart, fmt, tooltip } = model;
  const showBar = (element: Element, month: string, value: number) => {
    chart.showTooltip(element, month, value);
    chart.trackPoint(month, value);
  };
  return (
    <section className="cpd-monthly" data-analytics-section={chart.title}>
      <SectionHead title={t(chart.title)} text={t(chart.subtitle)} />
      <div className="cpd-fields">
        <SelectField label={t('Vista de gráficos')} value={chart.view} onChange={(value) => chart.setView(value as typeof chart.view)}>
          <option value="return">{t('Rentabilidad')}</option>
          <option value="profit">{t('Beneficio EUR')}</option>
          <option value="balance">{t('Saldo')}</option>
          {chart.hasGeneral ? <option value="general">{t('Rentabilidad general')}</option> : null}
        </SelectField>
      </div>
      {chart.view === 'general' ? (
        <div className="cpd-reference" role="note">
          <strong>{t('Solo como referencia')}</strong>
          <span>{t('Esta rentabilidad es la general de la estrategia. No se aplica a tu saldo, beneficio, rentabilidad ni TWR.')}</span>
        </div>
      ) : null}
      <div ref={chart.visibilityRef} className={`cpd-bars-wrap${chart.months.length > 12 ? ' is-many' : ''}`}>
        <div
          className={`cpd-bars${chart.hasNegative ? ' has-negative' : ''}${chart.view === 'general' ? ' is-reference' : ''}`}
          style={{ '--cpd-bar-count': Math.max(1, chart.months.length) } as React.CSSProperties}
        >
          {chart.months.map((month) => {
            const value = chart.value(month);
            const size = Math.min(1, Math.max(0.03, Math.abs(value) / chart.maxAbs));
            return (
              <div
                key={month.month}
                className={`cpd-bar ${value >= 0 ? 'is-up' : 'is-down'}`}
                tabIndex={0}
                role="img"
                aria-label={`${fmt.chartMonth(month.month)}: ${chart.formatTooltip(value)}`}
                style={{ '--cpd-size': size } as React.CSSProperties}
                onMouseEnter={(event) => showBar(event.currentTarget, month.month, value)}
                onMouseLeave={(event) => tooltip.hide(event.currentTarget)}
                onFocus={(event) => showBar(event.currentTarget, month.month, value)}
                onBlur={(event) => tooltip.hide(event.currentTarget)}
                onPointerDown={(event) => showBar(event.currentTarget, month.month, value)}
              >
                <span className="cpd-bar-value cpd-num">{chart.formatValue(value)}</span>
                <span className="cpd-bar-track" aria-hidden="true"><i className="cpd-bar-fill" /></span>
                <span className="cpd-bar-label">{fmt.chartMonth(month.month)}</span>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};

// ---------------------------------------------------------------- Beneficios mensuales
export const BenefitsSection: React.FC<Props> = ({ model }) => {
  const { t } = useLang();
  const { benefits, fmt, detail } = model;
  return (
    <section className="cpd-benefits" data-tour="beneficios" data-analytics-section="Beneficios mensuales">
      <SectionHead title={t('Beneficios mensuales')} text={t('Beneficio generado en cada cierre de mes')} />
      <div className="cpd-filters">
        <Pills
          label={t('Elegir qué beneficios ver')}
          options={['all', ...benefits.years, 'range'].map((option) => ({
            value: option,
            text: option === 'all' ? t('Todo') : option === 'range' ? t('Elegir periodo') : option,
            pressed: option === 'all' ? !benefits.year && !benefits.isRange : option === 'range' ? benefits.isRange : benefits.year === option
          }))}
          onChoose={benefits.choose}
        />
        {benefits.isRange ? (
          <div className="cpd-fields">
            <SelectField label={t('Desde')} value={benefits.fromKey} onChange={benefits.setFrom}>
              {benefits.monthOptions.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
            </SelectField>
            <SelectField label={t('Hasta')} value={benefits.toKey} onChange={benefits.setTo}>
              {benefits.monthOptions.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
            </SelectField>
          </div>
        ) : null}
      </div>
      {benefits.hasBreakdowns ? (
        <p className="cpd-hint">
          <span className="cpd-hint-icon" aria-hidden="true">+</span>
          <span>{t('Los meses con aportaciones o retiradas desglosadas permiten ver cómo se reparte la rentabilidad y el beneficio. Pulsa')} <strong>{t('Ver detalle')}</strong>.</span>
        </p>
      ) : null}
      <div className="cpd-table-wrap">
        <table className="cpd-table cpd-benefits-table">
          <thead>
            <tr>
              <th>{t('Mes')}</th>
              <th className="cpd-th-num">{t('Beneficio del mes')}</th>
              <th className="cpd-th-num">{t('Rentabilidad')}</th>
              <th className="cpd-th-num">{benefits.isRange ? t('Acumulado del periodo') : t('Acumulado del año')}</th>
            </tr>
          </thead>
          <tbody>
            {benefits.rows.map((row) => {
              const { breakdown, returnPct, showRangeTotal, totalProfit, totalReturn } = benefits.extras(row);
              const monthName = fmt.month(row.month.month);
              const expanded = detail.isOpen('benefits', row.monthKey);
              return (
                <React.Fragment key={`${row.month.month}-benefit`}>
                  <tr>
                    <td className="cpd-td-month">
                      <span className="cpd-month-cell">
                        <strong>{monthName}</strong>
                        {breakdown ? (
                          <button
                            type="button"
                            className="cpd-detail-button"
                            aria-expanded={expanded}
                            aria-controls={expanded ? `report-month-detail-benefits-${row.monthKey}` : undefined}
                            aria-label={expanded ? t('Ocultar detalle de {mes}', { mes: monthName }) : t('Ver detalle de {mes}', { mes: monthName })}
                            title={expanded ? t('Ocultar el desglose de rentabilidad y beneficio') : t('Ver el desglose de rentabilidad y beneficio')}
                            onClick={() => detail.toggle(row.monthKey, 'benefits')}
                          >
                            <span aria-hidden="true">{expanded ? '-' : '+'}</span>
                            <span>{expanded ? t('Ocultar detalle') : t('Ver detalle')}</span>
                          </button>
                        ) : null}
                      </span>
                    </td>
                    <Cell label={t('Beneficio del mes')} num>
                      <span className="cpd-inline-bar">
                        <span className="cpd-inline-bar-track" aria-hidden="true">
                          <i className={row.profit >= 0 ? 'is-up' : 'is-down'} style={{ width: `${Math.max(3, (Math.abs(row.profit) / benefits.maxProfit) * 100)}%` }} />
                        </span>
                        <b className={tone(row.profit)}>{fmt.signedCurrency(row.profit)}</b>
                      </span>
                    </Cell>
                    <Cell label={t('Rentabilidad')} num className={tone(returnPct)}>{fmt.signedPercent(returnPct)}</Cell>
                    <Cell label={benefits.isRange ? t('Acumulado del periodo') : t('Acumulado del año')} num className="cpd-td-strong"><strong>{fmt.currency(row.running)}</strong></Cell>
                  </tr>
                  {breakdown && expanded ? (
                    <DetailRow model={model} id={`report-month-detail-benefits-${row.monthKey}`} colSpan={4}>
                      <MonthDetail model={model} month={row.month} breakdown={breakdown} />
                    </DetailRow>
                  ) : null}
                  {row.closesYear || showRangeTotal ? (
                    <tr className="cpd-row-total">
                      <td className="cpd-td-month">
                        <strong>{showRangeTotal ? t('Total del periodo') : t('Total {year}', { year: row.year })}</strong>
                        {showRangeTotal ? <span className="cpd-tag">{fmt.monthRange(benefits.months[0]?.month ?? row.month.month, row.month.month)}</span> : null}
                      </td>
                      <Cell label={t('Beneficio del mes')} num className={tone(totalProfit)}><strong>{fmt.signedCurrency(totalProfit)}</strong></Cell>
                      <Cell label={t('Rentabilidad')} num className={tone(totalReturn)}><strong>{fmt.signedPercent(totalReturn)}</strong></Cell>
                      <Cell label={benefits.isRange ? t('Acumulado del periodo') : t('Acumulado del año')} num className="cpd-td-strong"><strong>{fmt.currency(totalProfit)}</strong></Cell>
                    </tr>
                  ) : null}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
};

// ---------------------------------------------------------------- Evolucion del patrimonio
export const PatrimonySection: React.FC<Props> = ({ model }) => {
  const { t } = useLang();
  const { patrimony } = model;
  return (
    <section className="cpd-patrimony" data-tour="patrimonio" data-analytics-section="Evolución patrimonio">
      <SectionHead
        title={t('Evolución patrimonio')}
        text={t('Saldo al cierre de cada mes')}
        action={(
          <button type="button" className="cpd-button cpd-expand report-pro-expand-chart-button" onClick={patrimony.openExpanded}>
            {t('Ampliar gráfico')}
          </button>
        )}
      />
      <div className="cpd-patrimony-chart">
        {patrimony.points.length > 0 ? (
          <PatrimonyTrendChart points={patrimony.points} blueContributions fitAll onHoverMonth={patrimony.onHover} />
        ) : patrimony.legacyChart()}
      </div>
    </section>
  );
};

// ---------------------------------------------------------------- Capital aportado y retirado
export const MovementsSection: React.FC<Props> = ({ model }) => {
  const { t } = useLang();
  const { movements, fmt } = model;
  if (movements.count === 0) return null;
  const typeOptions: Array<['all' | 'increment' | 'decrement', string]> = [['all', t('Todos')], ['increment', t('Aportaciones')], ['decrement', t('Retiradas')]];
  return (
    <section className="cpd-movements" data-tour="movimientos" data-analytics-section="Capital aportado y retirado">
      <SectionHead title={t('Capital aportado y retirado')} text={t('Detalle de aportaciones y retiradas')} />
      <div className="cpd-filters">
        <Pills
          label={t('Elegir qué movimientos ver')}
          options={['all', ...movements.years, 'range'].map((option) => ({
            value: option,
            text: option === 'all' ? t('Todo') : option === 'range' ? t('Elegir periodo') : option,
            pressed: option === 'all' ? !movements.year && !movements.isRange : option === 'range' ? movements.isRange : movements.year === option
          }))}
          onChoose={movements.choose}
        />
        {movements.isRange ? (
          <div className="cpd-fields">
            <SelectField label={t('Desde')} value={movements.fromKey} onChange={movements.setFrom}>
              {movements.monthKeys.map((key) => <option key={key} value={key}>{fmt.monthKey(key)}</option>)}
            </SelectField>
            <SelectField label={t('Hasta')} value={movements.toKey} onChange={movements.setTo}>
              {movements.monthKeys.map((key) => <option key={key} value={key}>{fmt.monthKey(key)}</option>)}
            </SelectField>
          </div>
        ) : null}
        <Pills
          className="cpd-pills-types"
          label={t('Elegir tipo de movimiento')}
          options={typeOptions.map(([value, text]) => ({ value, text, pressed: movements.type === value, className: `is-${value}` }))}
          onChoose={(value) => movements.setType(value as 'all' | 'increment' | 'decrement')}
        />
      </div>
      <div className="cpd-table-wrap">
        <table className="cpd-table cpd-movements-table">
          <thead>
            <tr>
              <th>{t('Fecha')}</th>
              <th>{t('Tipo')}</th>
              <th className="cpd-th-num">{t('Importe')}</th>
              <th className="cpd-th-num">{t('Capital neto aportado')}</th>
              <th className="cpd-th-num">{t('Justificante')}</th>
            </tr>
          </thead>
          <tbody>
            {movements.rows.length === 0 ? (
              <tr>
                <td colSpan={5} className="cpd-td-empty-row">{t('No hay movimientos con esta selección.')}</td>
              </tr>
            ) : null}
            {movements.rows.map((row, index) => {
              const isIncrement = row.type === 'increment';
              const date = splitIsoDate(row.iso);
              const { closesYear, closesRange, movementYear, totalIn, totalOut } = movements.extras(index);
              return (
                <React.Fragment key={`${row.iso}-${index}`}>
                  <tr>
                    <td className="cpd-td-month cpd-num"><strong>{date}</strong></td>
                    <Cell label={t('Tipo')} className={isIncrement ? 'is-in' : 'is-out'}>{isIncrement ? t('Aportación') : t('Retirada')}</Cell>
                    <Cell label={t('Importe')} num className={isIncrement ? 'is-in' : 'is-out'}>{isIncrement ? '+' : '-'}{fmt.currency(row.amount ?? 0)}</Cell>
                    <Cell label={t('Capital neto aportado')} num>{fmt.currency(row.netCapital)}</Cell>
                    <Cell label={t('Justificante')} num className="cpd-td-action">
                      <button
                        type="button"
                        className="cpd-button cpd-receipt"
                        data-tour="justificante"
                        aria-label={isIncrement ? t('Descargar justificante de la aportación del {fecha}', { fecha: date }) : t('Descargar justificante de la retirada del {fecha}', { fecha: date })}
                        onClick={() => movements.openReceipt(row)}
                      >
                        {t('Descargar')}
                      </button>
                    </Cell>
                  </tr>
                  {closesYear || closesRange ? (
                    <tr className="cpd-row-total">
                      <td className="cpd-td-month">
                        <strong>{closesRange ? t('Total del periodo') : t('Total {year}', { year: movementYear })}</strong>
                        {closesRange ? <span className="cpd-tag">{fmt.monthKey(movements.rangeStart)} – {fmt.monthKey(movements.rangeEnd)}</span> : null}
                      </td>
                      <Cell label={t('Tipo')}>{movements.type === 'all' ? t('Aportado / retirado') : movements.type === 'increment' ? t('Aportado') : t('Retirado')}</Cell>
                      <Cell label={t('Importe')} num>
                        <span className="cpd-total-lines">
                          {movements.type !== 'decrement' ? <strong className="is-in">+{fmt.currency(totalIn)}</strong> : null}
                          {movements.type !== 'increment' ? <strong className="is-out">-{fmt.currency(totalOut)}</strong> : null}
                        </span>
                      </Cell>
                      <Cell label={t('Capital neto aportado')} num className={movements.type === 'all' ? 'cpd-td-strong' : 'cpd-td-blank'}>
                        {movements.type === 'all' ? <strong>{fmt.currency(row.netCapital)}</strong> : null}
                      </Cell>
                      <td className="cpd-td-blank" />
                    </tr>
                  ) : null}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
};

export const JourneySection: React.FC<Props> = ({ model }) => (model.journey ? <div className="cpd-journey">{model.journey}</div> : null);

// ---------------------------------------------------------------- Composicion del valor actual
export const WaterfallSection: React.FC<Props> = ({ model }) => {
  const { t } = useLang();
  const { waterfall, fmt } = model;
  const steps = [
    { key: 'capital', label: t('Capital aportado'), note: t('Todo el dinero ingresado'), value: fmt.currency(waterfall.increments), height: waterfall.height(waterfall.increments), className: '' },
    { key: 'withdrawal', label: t('Capital retirado'), note: t('Dinero que ya ha salido'), value: `-${fmt.currency(waterfall.decrements)}`, height: waterfall.height(waterfall.decrements, 10), className: 'is-down' },
    { key: 'profit', label: t('Beneficio acumulado'), note: t('Resultado generado'), value: fmt.signedCurrency(waterfall.profit), height: waterfall.height(waterfall.profit, 10), className: tone(waterfall.profit) },
    { key: 'total', label: t('Saldo actual'), note: t('Valor final de cartera'), value: fmt.currency(waterfall.balance), height: waterfall.height(waterfall.balance), className: 'is-total' }
  ];
  return (
    <section className="cpd-waterfall" data-tour="composicion" data-analytics-section="Resumen financiero" aria-label={t('Composición financiera de la cartera')}>
      <SectionHead
        eyebrow={t('Resumen financiero')}
        title={t('Composición del valor actual')}
        text={t('Desglose claro de cómo se forma el saldo actual: capital aportado, retiradas y beneficio acumulado.')}
        action={<span className={`cpd-check ${waterfall.ok ? 'is-ok' : 'is-warning'}`}>{waterfall.ok ? t('Cuadra con el saldo actual') : t('Revisar diferencia de redondeo')}</span>}
      />
      <div className="cpd-waterfall-steps">
        {steps.map((step) => (
          <div key={step.key} className={`cpd-waterfall-step is-${step.key}`} style={{ '--cpd-height': step.height } as React.CSSProperties}>
            <span className={`cpd-waterfall-value cpd-num ${step.className}`}>{step.value}</span>
            <span className="cpd-waterfall-bar" aria-hidden="true"><i /></span>
            <strong className="cpd-waterfall-label">{step.label}</strong>
            <small className="cpd-waterfall-note">{step.note}</small>
          </div>
        ))}
      </div>
      <p className="cpd-formula cpd-num">
        <span>{fmt.currency(waterfall.increments)}</span>
        <b>-</b>
        <span>{fmt.currency(waterfall.decrements)}</span>
        <b>+</b>
        <span className={tone(waterfall.profit)}>{fmt.signedCurrency(waterfall.profit)}</span>
        <b>=</b>
        <strong>{fmt.currency(waterfall.balance)}</strong>
      </p>
    </section>
  );
};

// ---------------------------------------------------------------- De cada 100 €
export const ExplainSection: React.FC<Props> = ({ model }) => {
  const { t } = useLang();
  const { explain, fmt } = model;
  if (!explain.show) return null;
  const gain = explain.gainPer100;
  return (
    <section className="cpd-explain" data-tour="cada100" aria-label={t('Lo que ha hecho tu dinero')}>
      <article className="cpd-explain-card is-invested">
        <p className="cpd-explain-number cpd-num">{explain.investedPer100} € <small>{t('de cada 100 €')}</small></p>
        <h3>{explain.investedPer100 > 0 ? t('De cada 100 € que pusiste, {importe} € siguen trabajando para ti', { importe: explain.investedPer100 }) : t('Todo lo que tienes hoy es beneficio de tu inversión')}</h3>
        <span className="cpd-explain-track" aria-hidden="true"><i style={{ width: `${explain.investedPer100}%` }} /></span>
        <p className="cpd-explain-scale cpd-num"><span>{t('Sigue invertido:')} {fmt.wholeEuro(explain.invested)}</span><span>{t('Pusiste:')} {fmt.wholeEuro(explain.increments)}</span></p>
        {explain.decrements > 0
          ? <p>{t('Has retirado')} {fmt.wholeEuro(explain.decrements)} {t('desde el inicio.')}</p>
          : <p>{t('No has retirado nada: todo tu dinero sigue invertido.')}</p>}
      </article>
      <article className={`cpd-explain-card ${gain >= 0 ? 'is-gain' : 'is-loss'}`}>
        <p className="cpd-explain-number cpd-num">{gain >= 0 ? '+' : '−'}{Math.abs(gain)} € <small>{t('por cada 100 €')}</small></p>
        <h3>{gain >= 0 ? t('Has ganado {importe} € por cada 100 € que pusiste', { importe: gain }) : t('Has perdido {importe} € por cada 100 € que pusiste', { importe: Math.abs(gain) })}</h3>
        <span className="cpd-explain-track" aria-hidden="true"><i style={{ width: `${Math.min(100, Math.abs(gain))}%` }} /></span>
        <p className="cpd-explain-scale cpd-num">
          <span>{gain >= 0 ? t('Ganado') : t('Perdido')}: {fmt.wholeEuro(Math.abs(explain.profit))}</span>
          <span>{explain.pendingIncrements > 0 ? t('Pusiste hasta el último cierre') : t('Pusiste')}: {fmt.wholeEuro(explain.incrementsAtClose)}</span>
        </p>
        <p>{t('Es tu rentabilidad total:')} <b>{explain.totalReturn !== null ? fmt.signedPercent(explain.totalReturn) : t('No aplicable')}</b>.</p>
        {explain.pendingIncrements > 0 ? <p>{t('Lo que has aportado después del último cierre (')}{fmt.wholeEuro(explain.pendingIncrements)}{t(') cuenta a partir del próximo cierre.')}</p> : null}
      </article>
    </section>
  );
};

export type SectionId =
  | 'hero' | 'pending' | 'kpis' | 'note' | 'capital' | 'closing' | 'period' | 'monthly'
  | 'benefits' | 'patrimony' | 'movements' | 'journey' | 'waterfall' | 'explain';

export const SECTION_COMPONENTS: Record<Exclude<SectionId, 'hero'>, React.FC<Props>> = {
  pending: PendingSection,
  kpis: KpisSection,
  note: NoteSection,
  capital: CapitalSection,
  closing: ClosingSection,
  period: PeriodSection,
  monthly: MonthlySection,
  benefits: BenefitsSection,
  patrimony: PatrimonySection,
  movements: MovementsSection,
  journey: JourneySection,
  waterfall: WaterfallSection,
  explain: ExplainSection
};
