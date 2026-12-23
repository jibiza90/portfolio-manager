import React from 'react';
import { useLang } from '../../../i18n';
import { PatrimonyTrendChart } from '../../PatrimonyTrendChart';
import type {
  ClosingRow,
  MonthBreakdown,
  MonthStat,
  PortalDesignModel,
  SimpleMovement
} from '../portalModel';

// Apartados del diseño Luz. Mismas cifras y mismas funciones que la pantalla actual: todos los valores llegan
// ya calculados en "model"; aqui solo se decide como se ven.

type Props = { model: PortalDesignModel };
type Tone = 'is-up' | 'is-down' | '';
const tone = (value: number): Tone => (value >= 0 ? 'is-up' : 'is-down');

const splitIsoDate = (iso: string) => {
  const [yy, mm, dd] = iso.split('-');
  return `${dd}/${mm}/${yy}`;
};

// Celda de tabla con su etiqueta (en el movil cada fila se lee como una ficha).
const Cell: React.FC<React.TdHTMLAttributes<HTMLTableCellElement> & { label?: string; num?: boolean }> = ({ label, num, className, children, ...rest }) => (
  <td data-label={label} className={`${num ? 'lz-td-num ' : ''}${className ?? ''}`.trim() || undefined} {...rest}>{children}</td>
);

const Pills: React.FC<{
  label: string;
  options: Array<{ value: string; text: string; pressed: boolean; className?: string }>;
  onChoose: (value: string) => void;
  className?: string;
}> = ({ label, options, onChoose, className }) => (
  <div className={`lz-pills${className ? ` ${className}` : ''}`} role="group" aria-label={label}>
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
  <label className="lz-field">
    <span>{label}</span>
    <select value={value} onChange={(event) => onChange(event.target.value)}>{children}</select>
  </label>
);

const SectionHead: React.FC<{ title: string; text?: string; action?: React.ReactNode }> = ({ title, text, action }) => (
  <header className="lz-section-head">
    <div className="lz-section-titles">
      <h2 className="lz-section-title">{title}</h2>
      {text ? <p className="lz-section-text">{text}</p> : null}
    </div>
    {action ? <div className="lz-section-action">{action}</div> : null}
  </header>
);

// Globo con el desglose de aportaciones o retiradas (mismo contenido que la pantalla actual).
const useHistoryTooltip = (model: PortalDesignModel) => {
  const { t } = useLang();
  return (type: 'increment' | 'decrement', total: number) => {
    const movements: SimpleMovement[] = type === 'increment' ? model.capital.contributionMovements : model.capital.withdrawalMovements;
    return (
      <div className="lz-tip-history">
        <h5>{type === 'increment' ? t('Aportaciones registradas') : t('Retiradas registradas')}</h5>
        {movements.length > 0 ? (
          <div className="lz-tip-history-list">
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
        <div className="lz-tip-history-total">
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
      className={`lz-figure lz-figure-history is-${type}${className ? ` ${className}` : ''}`}
      tabIndex={0}
      aria-label={t('{etiqueta}: {importe}. Ver desglose de movimientos.', { etiqueta: label, importe: model.fmt.currency(total) })}
      onMouseEnter={(event) => show(event.currentTarget, 'top')}
      onMouseLeave={(event) => model.tooltip.hide(event.currentTarget)}
      onFocus={(event) => show(event.currentTarget, 'top')}
      onBlur={(event) => model.tooltip.hide(event.currentTarget)}
      onPointerDown={(event) => show(event.currentTarget, 'bottom')}
    >
      <span className="lz-figure-label">{label}</span>
      <strong className="lz-figure-value lz-num">{model.fmt.currency(total)}</strong>
      <span className="lz-figure-more" aria-hidden="true" />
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
  <div className={`lz-figure${className ? ` ${className}` : ''}`} tabIndex={0} data-tooltip={tooltip} data-tour={dataTour}>
    <span className="lz-figure-label">{label}</span>
    <strong className={`lz-figure-value lz-num${valueClassName ? ` ${valueClassName}` : ''}`}>{value}</strong>
    {children}
  </div>
);

export const PendingSection: React.FC<Props> = ({ model }) => {
  const { t } = useLang();
  const { summary, fmt } = model;
  if (summary.pendingRows.length === 0) return null;
  return (
    <section className="lz-pending" data-tour="en-curso" aria-label={t('Movimientos de capital posteriores al último cierre')}>
      <div className="lz-pending-head">
        <div>
          <h2 className="lz-section-title">{t('Actualización de capital')}</h2>
          <p className="lz-section-text">{t('Movimientos posteriores al último cierre publicado')}</p>
        </div>
        <strong className="lz-pending-balance lz-num">{fmt.currency(summary.balance)}</strong>
      </div>
      <ul className="lz-pending-list">
        {summary.pendingRows.map((movement) => (
          <li key={`${movement.iso}-${movement.type}-${movement.amount}`}>
            <span className="lz-pending-date lz-num">{fmt.shortDate(movement.iso)}</span>
            <strong className="lz-pending-type">{movement.type === 'increment' ? t('Aportación') : t('Retirada')}</strong>
            <b className={`lz-pending-amount lz-num ${movement.type === 'increment' ? 'is-up' : 'is-down'}`}>
              {movement.type === 'increment' ? '+' : '-'}{fmt.currency(movement.amount)}
            </b>
            <span className="lz-pending-after lz-num">{t('Saldo:')} {fmt.currency(movement.balance)}</span>
          </li>
        ))}
      </ul>
      <p className="lz-pending-note">{t('El saldo ya incluye estos movimientos. La rentabilidad y el beneficio se actualizarán con la próxima publicación.')}</p>
      <p className="lz-pending-close">{t('Último cierre publicado:')} {summary.latestPublishedCloseLabel}</p>
    </section>
  );
};

// ---------------------------------------------------------------- Capital y rentabilidad
export const CapitalSection: React.FC<Props> = ({ model }) => {
  const { t } = useLang();
  const { capital, summary, fmt } = model;
  return (
    <section className="lz-capital" data-tour="capital" data-analytics-section="Capital y beneficio acumulado">
      <SectionHead title={t('Capital y beneficio acumulado')} text={t('Separación entre capital aportado, retiradas y beneficio obtenido.')} />
      <div className="lz-ledger">
        <HistoryFigure model={model} label={t('Capital aportado')} total={capital.increments} type="increment" />
        <HistoryFigure model={model} label={t('Capital retirado')} total={capital.decrements} type="decrement" />
        <Figure label={t('Capital neto aportado')} value={fmt.currency(capital.netCapital)} tooltip={t('Capital aportado menos capital retirado.')} />
        <Figure label={t('Beneficio acumulado')} value={fmt.signedCurrency(capital.profit)} valueClassName={tone(capital.profit)} tooltip={t('Beneficio acumulado generado desde {fecha} hasta la fecha del informe.', { fecha: capital.firstRegisteredDateLabel })} />
        <Figure className="is-total" label={t('Saldo actual')} value={fmt.currency(summary.balance)} tooltip={t('Saldo actual de la cartera del cliente.')} />
      </div>
    </section>
  );
};

export const ReturnsSection: React.FC<Props> = ({ model }) => {
  const { t } = useLang();
  const { capital, fmt } = model;
  const show = (element: Element) => model.tooltip.show(element, model.note.exampleTooltip, { tone: 'warm', preferredPlacement: 'bottom', maxWidth: 480 });
  return (
    <section className="lz-returns" data-analytics-section="Indicadores acumulados">
      <SectionHead
        title={t('Cómo interpretar el TWR y la rentabilidad total')}
        action={(
          <button
            type="button"
            className="lz-button"
            onMouseEnter={(event) => show(event.currentTarget)}
            onMouseLeave={(event) => model.tooltip.hide(event.currentTarget)}
            onFocus={(event) => show(event.currentTarget)}
            onBlur={(event) => model.tooltip.hide(event.currentTarget)}
            onPointerDown={(event) => show(event.currentTarget)}
          >
            {t('Ejemplo')}
          </button>
        )}
      />
      <div className="lz-returns-pair">
        <div>
          <Figure
            className="is-big"
            label={t('Rentabilidad total')}
            value={capital.totalReturn !== null ? fmt.signedPercent(capital.totalReturn) : t('No aplicable')}
            valueClassName={capital.totalReturn !== null ? tone(capital.totalReturn) : ''}
            tooltip={t('Beneficio acumulado dividido entre todo lo que has aportado desde el inicio.')}
            dataTour="rentabilidad"
          />
          <p>{t('Lo que has ganado sobre todo lo que has aportado desde el inicio. Responde a: de todo lo que he puesto, ¿cuánto he ganado?')}</p>
          {capital.showNewCalculation ? <button type="button" className="lz-button" onClick={capital.openNewCalculation}>{t('Nuevo cálculo')}</button> : null}
        </div>
        <div>
          <Figure
            className="is-big"
            label={t('TWR acumulado')}
            value={fmt.signedPercent(capital.twrPct)}
            valueClassName={tone(capital.twrPct)}
            tooltip={t('Rentabilidad acumulada de la estrategia desde {fecha}. No se ve afectada por aportaciones o retiradas.', { fecha: capital.firstRegisteredDateLabel })}
          />
          <p>{t('Lo que ha rendido la inversión, sin que influya cuándo has metido o sacado dinero. Sirve para saber si la gestión lo ha hecho bien y es la cifra que se compara con otros fondos.')}</p>
        </div>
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
    <div className="lz-detail">
      <p className="lz-detail-title"><strong>{t('Detalle de rentabilidad del mes -')} {fmt.month(month.month)}</strong></p>
      {totalWithdrawals > 0 ? (
        <div className="lz-detail-story">
          <strong className="lz-detail-opening">{t('Saldo al inicio del mes:')} <span className="lz-num">{fmt.currency(openingCapital)}</span></strong>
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
          <div className="lz-detail-total">
            <span>{t('Beneficio total del mes')}</span>
            <strong className="lz-num">{fmt.currency(explainedTotalProfit)}</strong>
          </div>
        </div>
      ) : (
        <dl className="lz-detail-flow">
          <div><dt>{t('Saldo al inicio del mes')}</dt><dd className="lz-num">{fmt.currency(openingCapital)}</dd></div>
          {totalContributions > 0 ? <div><dt>{t('Aportaciones del mes')}</dt><dd className="lz-num">+{fmt.currency(totalContributions)}</dd></div> : null}
          <div className="is-final"><dt>{t('Saldo al cierre del mes')}</dt><dd className="lz-num">{fmt.currency(month.endBalance ?? 0)}</dd></div>
        </dl>
      )}
      <table className="lz-table lz-detail-table">
        <thead>
          <tr>
            <th>{t('Concepto')}</th>
            <th className="lz-th-num">{t('Importe')}</th>
            <th className="lz-th-num">{t('Rentabilidad aplicada')}</th>
            <th className="lz-th-num">{t('Beneficio generado')}</th>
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
          <tr className="lz-row-total">
            <Cell label={t('Concepto')}>{t('Beneficio total del mes')}</Cell>
            <Cell label={t('Importe')} num className="lz-td-empty">—</Cell>
            <Cell label={t('Rentabilidad aplicada')} num className="lz-td-empty">—</Cell>
            <Cell label={t('Beneficio generado')} num className={tone(explainedTotalProfit)}>{fmt.currency(explainedTotalProfit)}</Cell>
          </tr>
        </tbody>
      </table>
      <div className="lz-detail-check">
        <span>{t('Comprobación del saldo final')}</span>
        <strong className="lz-num">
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
  <tr id={id} className="lz-detail-row">
    <td colSpan={colSpan}>{children}</td>
  </tr>
);

const SimpleClosingDetail: React.FC<Props & { row: ClosingRow }> = ({ model, row }) => {
  const { t } = useLang();
  const { fmt } = model;
  return (
    <div className="lz-detail lz-detail-simple">
      <div>
        <span>{t('Composición del cierre')}</span>
        <strong className="lz-detail-simple-month">{fmt.month(row.month.month)}</strong>
        <p>{row.increments || row.decrements
          ? t('Los movimientos de capital del mes ya están incorporados en el saldo final. Este cierre no dispone de un desglose intramensual adicional.')
          : t('El mes no contiene aportaciones ni retiradas. El resultado corresponde a la evolución de la posición durante el periodo.')}</p>
      </div>
      <div className="lz-equation lz-num">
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
    <section className="lz-closing" data-tour="historial" data-analytics-section="Cierres y composición del resultado">
      <p className="lz-room-text">{t('Saldo inicial, movimientos de capital, resultado y saldo final de cada cierre mensual.')}</p>
      {closing.years.length > 1 ? (
        <Pills
          label={t('Elegir año de los cierres')}
          options={['all', ...closing.years].map((year) => ({ value: year, text: year === 'all' ? t('Todo') : year, pressed: closing.selectedYear === year }))}
          onChoose={closing.chooseYear}
        />
      ) : null}
      <p className="lz-hint">
        <span className="lz-hint-icon" aria-hidden="true">+</span>
        <span>{t('Pulsa el botón')} <strong>+</strong> {t('de cualquier mes para consultar la composición completa del resultado.')}</span>
      </p>
      <div className="lz-table-wrap">
        <table className="lz-table lz-closing-table">
          <thead>
            <tr>
              <th aria-label={t('Abrir detalle')} className="lz-th-toggle" />
              <th>{t('Mes')}</th>
              <th className="lz-th-num">{t('Saldo inicial')}</th>
              <th className="lz-th-num">{t('Aportaciones')}</th>
              <th className="lz-th-num">{t('Retiradas')}</th>
              <th className="lz-th-num">{t('Resultado')}</th>
              <th className="lz-th-num">{t('Rentabilidad')}</th>
              <th className="lz-th-num">{t('Saldo final')}</th>
            </tr>
          </thead>
          <tbody>
            {closing.rows.map((row, index) => {
              const expanded = detail.isOpen('monthly', row.monthKey);
              const { movementTag, yearSummary } = closing.extras(index);
              const monthName = fmt.month(row.month.month);
              return (
                <React.Fragment key={row.monthKey}>
                  <tr id={`lz-close-${row.monthKey}`} className={`lz-closing-row${expanded ? ' is-open' : ''}`}>
                    <td className="lz-td-toggle">
                      <button
                        type="button"
                        className="lz-toggle"
                        aria-expanded={expanded}
                        aria-controls={expanded ? `report-month-detail-monthly-${row.monthKey}` : undefined}
                        aria-label={expanded ? t('Ocultar detalle de {mes}', { mes: monthName }) : t('Ver detalle de {mes}', { mes: monthName })}
                        title={expanded ? t('Ocultar composición del resultado') : t('Ver composición del resultado')}
                        onClick={() => detail.toggle(row.monthKey, 'monthly')}
                      >
                        {expanded ? '-' : '+'}
                      </button>
                    </td>
                    <td className="lz-td-month">
                      <strong>{monthName}</strong>
                      {movementTag ? <span className="lz-tag">{t(movementTag)}</span> : null}
                    </td>
                    <Cell label={t('Saldo inicial')} num>{fmt.currency(row.opening)}</Cell>
                    <Cell label={t('Aportaciones')} num className={row.increments ? 'is-in' : 'lz-td-empty'}>{row.increments ? `+${fmt.currency(row.increments)}` : '\u2014'}</Cell>
                    <Cell label={t('Retiradas')} num className={row.decrements ? 'is-out' : 'lz-td-empty'}>{row.decrements ? `-${fmt.currency(row.decrements)}` : '\u2014'}</Cell>
                    <Cell label={t('Resultado')} num className={tone(row.profit)}>{fmt.signedCurrency(row.profit)}</Cell>
                    <Cell label={t('Rentabilidad')} num className={tone(row.returnPct)}>{fmt.signedPercent(row.returnPct)}</Cell>
                    <Cell label={t('Saldo final')} num className="lz-td-strong"><strong>{fmt.currency(row.balance)}</strong></Cell>
                  </tr>
                  {expanded ? (
                    <DetailRow model={model} id={`report-month-detail-monthly-${row.monthKey}`} colSpan={8}>
                      {row.breakdown
                        ? <MonthDetail model={model} month={row.month} breakdown={row.breakdown} />
                        : <SimpleClosingDetail model={model} row={row} />}
                    </DetailRow>
                  ) : null}
                  {yearSummary ? (
                    <tr className="lz-row-total">
                      <td className="lz-td-toggle" />
                      <td className="lz-td-month">
                        <strong>{yearSummary.isComplete ? t('Total {year}', { year: row.year }) : t('Subtotal {year}', { year: row.year })}</strong>
                        {!yearSummary.isComplete ? <span className="lz-tag">{t('Periodo mostrado')}</span> : null}
                      </td>
                      <Cell label={t('Saldo inicial')} num>{fmt.currency(yearSummary.opening)}</Cell>
                      <Cell label={t('Aportaciones')} num className={yearSummary.increments ? 'is-in' : 'lz-td-empty'}>{yearSummary.increments ? `+${fmt.currency(yearSummary.increments)}` : '\u2014'}</Cell>
                      <Cell label={t('Retiradas')} num className={yearSummary.decrements ? 'is-out' : 'lz-td-empty'}>{yearSummary.decrements ? `-${fmt.currency(yearSummary.decrements)}` : '\u2014'}</Cell>
                      <Cell label={t('Resultado')} num className={tone(yearSummary.profit)}>{fmt.signedCurrency(yearSummary.profit)}</Cell>
                      <Cell label={t('Rentabilidad')} num className={tone(yearSummary.returnPct)}>{fmt.signedPercent(yearSummary.returnPct)}</Cell>
                      <Cell label={t('Saldo final')} num className="lz-td-strong"><strong>{fmt.currency(yearSummary.balance)}</strong></Cell>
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
    <section className="lz-period" data-analytics-section="Análisis por periodo">
      <SectionHead
        title={t('Análisis por periodo')}
        text="El periodo que elijas se aplica a estas cifras, a los meses y al patrimonio de abajo."
      />
      <div className="lz-fields">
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
      <div className="lz-period-grid">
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
    <section className="lz-monthly" data-analytics-section={chart.title}>
      <SectionHead title={t(chart.title)} text={t(chart.subtitle)} />
      <div className="lz-fields">
        <SelectField label={t('Vista de gráficos')} value={chart.view} onChange={(value) => chart.setView(value as typeof chart.view)}>
          <option value="return">{t('Rentabilidad')}</option>
          <option value="profit">{t('Beneficio EUR')}</option>
          <option value="balance">{t('Saldo')}</option>
          {chart.hasGeneral ? <option value="general">{t('Rentabilidad general')}</option> : null}
        </SelectField>
      </div>
      {chart.view === 'general' ? (
        <div className="lz-reference" role="note">
          <strong>{t('Solo como referencia')}</strong>
          <span>{t('Esta rentabilidad es la general de la estrategia. No se aplica a tu saldo, beneficio, rentabilidad ni TWR.')}</span>
        </div>
      ) : null}
      <div ref={chart.visibilityRef} className={`lz-bars-wrap${chart.months.length > 12 ? ' is-many' : ''}`}>
        <div
          className={`lz-bars${chart.hasNegative ? ' has-negative' : ''}${chart.view === 'general' ? ' is-reference' : ''}`}
          style={{ '--lz-bar-count': Math.max(1, chart.months.length) } as React.CSSProperties}
        >
          {chart.months.map((month) => {
            const value = chart.value(month);
            const size = Math.min(1, Math.max(0.03, Math.abs(value) / chart.maxAbs));
            return (
              <div
                key={month.month}
                className={`lz-bar ${value >= 0 ? 'is-up' : 'is-down'}`}
                tabIndex={0}
                role="img"
                aria-label={`${fmt.chartMonth(month.month)}: ${chart.formatTooltip(value)}`}
                style={{ '--lz-size': size } as React.CSSProperties}
                onMouseEnter={(event) => showBar(event.currentTarget, month.month, value)}
                onMouseLeave={(event) => tooltip.hide(event.currentTarget)}
                onFocus={(event) => showBar(event.currentTarget, month.month, value)}
                onBlur={(event) => tooltip.hide(event.currentTarget)}
                onPointerDown={(event) => showBar(event.currentTarget, month.month, value)}
              >
                <span className="lz-bar-value lz-num">{chart.formatValue(value)}</span>
                <span className="lz-bar-track" aria-hidden="true"><i className="lz-bar-fill" /></span>
                <span className="lz-bar-label">{fmt.chartMonth(month.month)}</span>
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
    <section className="lz-benefits" data-tour="beneficios" data-analytics-section="Beneficios mensuales">
      <SectionHead title={t('Beneficios mensuales')} text={t('Beneficio generado en cada cierre de mes')} />
      <div className="lz-filters">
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
          <div className="lz-fields">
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
        <p className="lz-hint">
          <span className="lz-hint-icon" aria-hidden="true">+</span>
          <span>{t('Los meses con aportaciones o retiradas desglosadas permiten ver cómo se reparte la rentabilidad y el beneficio. Pulsa')} <strong>{t('Ver detalle')}</strong>.</span>
        </p>
      ) : null}
      <div className="lz-table-wrap">
        <table className="lz-table lz-benefits-table">
          <thead>
            <tr>
              <th>{t('Mes')}</th>
              <th className="lz-th-num">{t('Beneficio del mes')}</th>
              <th className="lz-th-num">{t('Rentabilidad')}</th>
              <th className="lz-th-num">{benefits.isRange ? t('Acumulado del periodo') : t('Acumulado del año')}</th>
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
                    <td className="lz-td-month">
                      <span className="lz-month-cell">
                        <strong>{monthName}</strong>
                        {breakdown ? (
                          <button
                            type="button"
                            className="lz-detail-button"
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
                      <span className="lz-inline-bar">
                        <span className="lz-inline-bar-track" aria-hidden="true">
                          <i className={row.profit >= 0 ? 'is-up' : 'is-down'} style={{ width: `${Math.max(3, (Math.abs(row.profit) / benefits.maxProfit) * 100)}%` }} />
                        </span>
                        <b className={tone(row.profit)}>{fmt.signedCurrency(row.profit)}</b>
                      </span>
                    </Cell>
                    <Cell label={t('Rentabilidad')} num className={tone(returnPct)}>{fmt.signedPercent(returnPct)}</Cell>
                    <Cell label={benefits.isRange ? t('Acumulado del periodo') : t('Acumulado del año')} num className="lz-td-strong"><strong>{fmt.currency(row.running)}</strong></Cell>
                  </tr>
                  {breakdown && expanded ? (
                    <DetailRow model={model} id={`report-month-detail-benefits-${row.monthKey}`} colSpan={4}>
                      <MonthDetail model={model} month={row.month} breakdown={breakdown} />
                    </DetailRow>
                  ) : null}
                  {row.closesYear || showRangeTotal ? (
                    <tr className="lz-row-total">
                      <td className="lz-td-month">
                        <strong>{showRangeTotal ? t('Total del periodo') : t('Total {year}', { year: row.year })}</strong>
                        {showRangeTotal ? <span className="lz-tag">{fmt.monthRange(benefits.months[0]?.month ?? row.month.month, row.month.month)}</span> : null}
                      </td>
                      <Cell label={t('Beneficio del mes')} num className={tone(totalProfit)}><strong>{fmt.signedCurrency(totalProfit)}</strong></Cell>
                      <Cell label={t('Rentabilidad')} num className={tone(totalReturn)}><strong>{fmt.signedPercent(totalReturn)}</strong></Cell>
                      <Cell label={benefits.isRange ? t('Acumulado del periodo') : t('Acumulado del año')} num className="lz-td-strong"><strong>{fmt.currency(totalProfit)}</strong></Cell>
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
    <section className="lz-patrimony" data-tour="patrimonio" data-analytics-section="Evolución patrimonio">
      <SectionHead
        title={t('Evolución patrimonio')}
        text={t('Saldo al cierre de cada mes')}
        action={(
          <button type="button" className="lz-button lz-expand report-pro-expand-chart-button" onClick={patrimony.openExpanded}>
            {t('Ampliar gráfico')}
          </button>
        )}
      />
      <div className="lz-patrimony-chart">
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
    <section className="lz-movements" data-tour="movimientos" data-analytics-section="Capital aportado y retirado">
      <div className="lz-filters">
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
          <div className="lz-fields">
            <SelectField label={t('Desde')} value={movements.fromKey} onChange={movements.setFrom}>
              {movements.monthKeys.map((key) => <option key={key} value={key}>{fmt.monthKey(key)}</option>)}
            </SelectField>
            <SelectField label={t('Hasta')} value={movements.toKey} onChange={movements.setTo}>
              {movements.monthKeys.map((key) => <option key={key} value={key}>{fmt.monthKey(key)}</option>)}
            </SelectField>
          </div>
        ) : null}
        <Pills
          className="lz-pills-types"
          label={t('Elegir tipo de movimiento')}
          options={typeOptions.map(([value, text]) => ({ value, text, pressed: movements.type === value, className: `is-${value}` }))}
          onChoose={(value) => movements.setType(value as 'all' | 'increment' | 'decrement')}
        />
      </div>
      <div className="lz-table-wrap">
        <table className="lz-table lz-movements-table">
          <thead>
            <tr>
              <th>{t('Fecha')}</th>
              <th>{t('Tipo')}</th>
              <th className="lz-th-num">{t('Importe')}</th>
              <th className="lz-th-num">{t('Capital neto aportado')}</th>
              <th className="lz-th-num">{t('Justificante')}</th>
            </tr>
          </thead>
          <tbody>
            {movements.rows.length === 0 ? (
              <tr>
                <td colSpan={5} className="lz-td-empty-row">{t('No hay movimientos con esta selección.')}</td>
              </tr>
            ) : null}
            {movements.rows.map((row, index) => {
              const isIncrement = row.type === 'increment';
              const date = splitIsoDate(row.iso);
              const { closesYear, closesRange, movementYear, totalIn, totalOut } = movements.extras(index);
              return (
                <React.Fragment key={`${row.iso}-${index}`}>
                  <tr>
                    <td className="lz-td-month lz-num"><strong>{date}</strong></td>
                    <Cell label={t('Tipo')} className={isIncrement ? 'is-in' : 'is-out'}>{isIncrement ? t('Aportación') : t('Retirada')}</Cell>
                    <Cell label={t('Importe')} num className={isIncrement ? 'is-in' : 'is-out'}>{isIncrement ? '+' : '-'}{fmt.currency(row.amount ?? 0)}</Cell>
                    <Cell label={t('Capital neto aportado')} num>{fmt.currency(row.netCapital)}</Cell>
                    <Cell label={t('Justificante')} num className="lz-td-action">
                      <button
                        type="button"
                        className="lz-button lz-receipt"
                        data-tour="justificante"
                        aria-label={isIncrement ? t('Descargar justificante de la aportación del {fecha}', { fecha: date }) : t('Descargar justificante de la retirada del {fecha}', { fecha: date })}
                        onClick={() => movements.openReceipt(row)}
                      >
                        {t('Descargar')}
                      </button>
                    </Cell>
                  </tr>
                  {closesYear || closesRange ? (
                    <tr className="lz-row-total">
                      <td className="lz-td-month">
                        <strong>{closesRange ? t('Total del periodo') : t('Total {year}', { year: movementYear })}</strong>
                        {closesRange ? <span className="lz-tag">{fmt.monthKey(movements.rangeStart)} – {fmt.monthKey(movements.rangeEnd)}</span> : null}
                      </td>
                      <Cell label={t('Tipo')}>{movements.type === 'all' ? t('Aportado / retirado') : movements.type === 'increment' ? t('Aportado') : t('Retirado')}</Cell>
                      <Cell label={t('Importe')} num>
                        <span className="lz-total-lines">
                          {movements.type !== 'decrement' && (totalIn > 0 || totalOut === 0) ? <strong className="is-in">+{fmt.currency(totalIn)}</strong> : null}
                          {movements.type !== 'increment' && totalOut > 0 ? <strong className="is-out">-{fmt.currency(totalOut)}</strong> : null}
                        </span>
                      </Cell>
                      <Cell label={t('Capital neto aportado')} num className={movements.type === 'all' ? 'lz-td-strong' : 'lz-td-blank'}>
                        {movements.type === 'all' ? <strong>{fmt.currency(row.netCapital)}</strong> : null}
                      </Cell>
                      <td className="lz-td-blank" />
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

export const JourneySection: React.FC<Props> = ({ model }) => (model.journey ? <div className="lz-journey">{model.journey}</div> : null);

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
    <section className="lz-waterfall" data-tour="composicion" data-analytics-section="Resumen financiero" aria-label={t('Composición financiera de la cartera')}>
      <SectionHead
        title={t('Composición del valor actual')}
        text={t('Desglose claro de cómo se forma el saldo actual: capital aportado, retiradas y beneficio acumulado.')}
        action={<span className={`lz-check ${waterfall.ok ? 'is-ok' : 'is-warning'}`}>{waterfall.ok ? t('Cuadra con el saldo actual') : t('Revisar diferencia de redondeo')}</span>}
      />
      <div className="lz-waterfall-steps">
        {steps.map((step) => (
          <div key={step.key} className={`lz-waterfall-step is-${step.key}`} style={{ '--lz-height': step.height } as React.CSSProperties}>
            <span className={`lz-waterfall-value lz-num ${step.className}`}>{step.value}</span>
            <span className="lz-waterfall-bar" aria-hidden="true"><i /></span>
            <strong className="lz-waterfall-label">{step.label}</strong>
            <small className="lz-waterfall-note">{step.note}</small>
          </div>
        ))}
      </div>
      <p className="lz-formula lz-num">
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
// El simbolo del euro no se queda solo al principio de una linea.
const keepEuro = (text: string) => text.replace(/ €/g, '\u00a0€');
export const ExplainSection: React.FC<Props> = ({ model }) => {
  const { t } = useLang();
  const { explain, fmt } = model;
  if (!explain.show) return null;
  const gain = explain.gainPer100;
  return (
    <section className="lz-explain" data-tour="cada100" aria-label={t('Lo que ha hecho tu dinero')}>
      <article className="lz-explain-card is-invested">
        <p className="lz-explain-number lz-num">{explain.investedPer100} € <small>{t('de cada 100 €')}</small></p>
        <h3>{explain.investedPer100 > 0 ? keepEuro(t('De cada 100 € que pusiste, {importe} € siguen trabajando para ti', { importe: explain.investedPer100 })) : t('Todo lo que tienes hoy es beneficio de tu inversión')}</h3>
        <span className="lz-explain-track" aria-hidden="true"><i style={{ width: `${explain.investedPer100}%` }} /></span>
        <p className="lz-explain-scale lz-num"><span>{t('Sigue invertido:')} {fmt.wholeEuro(explain.invested)}</span><span>{t('Pusiste:')} {fmt.wholeEuro(explain.increments)}</span></p>
        {explain.decrements > 0
          ? <p>{t('Has retirado')} {fmt.wholeEuro(explain.decrements)} {t('desde el inicio.')}</p>
          : <p>{t('No has retirado nada: todo tu dinero sigue invertido.')}</p>}
      </article>
      <article className={`lz-explain-card ${gain >= 0 ? 'is-gain' : 'is-loss'}`}>
        <p className="lz-explain-number lz-num">{gain >= 0 ? '+' : '−'}{Math.abs(gain)} € <small>{t('por cada 100 €')}</small></p>
        <h3>{gain >= 0 ? keepEuro(t('Has ganado {importe} € por cada 100 € que pusiste', { importe: gain })) : keepEuro(t('Has perdido {importe} € por cada 100 € que pusiste', { importe: Math.abs(gain) }))}</h3>
        <span className="lz-explain-track" aria-hidden="true"><i style={{ width: `${Math.min(100, Math.abs(gain))}%` }} /></span>
        <p className="lz-explain-scale lz-num">
          <span>{gain >= 0 ? t('Ganado') : t('Perdido')}: {fmt.wholeEuro(Math.abs(explain.profit))}</span>
          <span>{explain.pendingIncrements > 0 ? t('Pusiste hasta el último cierre') : t('Pusiste')}: {fmt.wholeEuro(explain.incrementsAtClose)}</span>
        </p>
        <p>{t('Es tu rentabilidad total:')} <b>{explain.totalReturn !== null ? fmt.signedPercent(explain.totalReturn) : t('No aplicable')}</b>.</p>
        {explain.pendingIncrements > 0 ? <p>{t('Lo que has aportado después del último cierre (')}{fmt.wholeEuro(explain.pendingIncrements)}{t(') cuenta a partir del próximo cierre.')}</p> : null}
      </article>
    </section>
  );
};

