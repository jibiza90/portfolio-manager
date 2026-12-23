import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ReportView, type PendingCashMovement } from './components/ReportView';
import { TextSizeControl, useTextSize } from './components/TextSizeControl';
import { FullscreenButton } from './components/FullscreenButton';
import { LegalPrivacyNotice } from './components/LegalPrivacyNotice';
import { CLIENTS, DEMO_CLIENT_ID, hasLanguageChoice, hasNewReportFeatures, hasSpecialInvestments, isDemoClient } from './constants/clients';
import { sanitizeClientSpecialInvestments } from './utils/specialInvestments';
import { formatDay, formatMonth } from './utils/dateLabels';
import { LangProvider, localeOf, translate, useLang, type T } from './i18n';
import { LanguageGate, LanguageSwitch, useClientLanguage } from './components/LanguageChoice';
import { fetchNewsTourSeen, saveNewsTourSeen } from './services/languagePreference';
import {
  buildClientAuthEmail,
  fetchClientAccessProfile,
  fetchAccessProfile,
  INITIAL_CLIENT_PUBLICATION_MODE,
  loginIdFromAuthEmail,
  subscribeClientOverview,
  type GeneralReferenceMonth
} from './services/cloudPortfolio';
import { auth, db, firebase } from './services/firebaseApp';
import { markPresenceOffline, recordLoginEvent, recordReportDownload, startPresenceHeartbeat } from './services/loginTracker';
import {
  consumeLocalLoginFailures,
  createClientActivityTracker,
  recordLocalLoginFailure,
  saveClientAnalyticsConsent,
  type ClientActivityTracker
} from './services/clientAnalytics';
import { markMessagesReadByClient, sendSupportMessage, subscribeSupportMessages, type SupportMessage } from './services/supportInbox';
import {
  acknowledgeClientLegalNotice,
  CLIENT_LEGAL_NOTICE_VERSION,
  fetchClientLegalAcknowledgement
} from './services/legalNotice';
import { initializePortfolioStore, usePortfolioStore, waitForPendingPortfolioSave } from './store/portfolio';
import type { ReportData } from './services/reportLinks';
import type { ClientReportPayload } from './utils/clientReport';
import { esNumberFormat } from './utils/format';
import { usePortalDesign } from './components/demoDesigns/portalDesigns';

const normalizeEmail = (value: string) => value.trim().toLowerCase();
const PRIMARY_ADMIN_EMAIL = 'jibiza90@gmail.com';
const INACTIVITY_TIMEOUT_MS = 15 * 60 * 1000;
const SESSION_REFRESH_MS = 10 * 60 * 1000;
const REMEMBERED_IDENTIFIER_KEY = 'portfolio-login-identifier';
const CONTRIBUTION_BREAKDOWN_START_MONTH = '2026-04';
const AdminApp = React.lazy(() => import('./App'));
// Informe anual de rendimientos: de momento solo para demo1.
const AnnualReturnsPanel = React.lazy(() => import('./components/AnnualReturns').then((module) => ({ default: module.AnnualReturnsPanel })));
// Visita guiada de novedades: de momento solo para demo1.
const NewsTour = React.lazy(() => import('./components/NewsTour').then((module) => ({ default: module.NewsTour })));
// Diseño nuevo del area de cliente ("Luz"): solo demo1 lo descarga.
const LuzShell = React.lazy(() => import('./components/demoDesigns/luz/LuzShell'));
const DesignSwitch = React.lazy(() => import('./components/demoDesigns/DesignSwitch'));

type Role = 'admin' | 'client';

interface SessionState {
  loading: boolean;
  role: Role | null;
  uid: string | null;
  clientId: string | null;
  email: string | null;
  loginId: string | null;
  displayName: string | null;
  error: string | null;
}

interface ClientOverview {
  clientId: string;
  clientName: string;
  report?: ClientReportPayload | null;
  generalReferenceMonthly?: GeneralReferenceMonth[];
  currentBalance?: number;
  cumulativeProfit?: number;
  dailyProfit?: number;
  dailyProfitPct?: number;
  participation?: number;
  totalIncrements?: number;
  totalDecrements?: number;
  ytdReturnPct?: number;
  latestProfitMonth?: { month: string; profit: number; retPct: number } | null;
  latestReturnMonth?: { month: string; profit: number; retPct: number } | null;
  monthly?: Array<{ month: string; profit: number; retPct: number; endBalance?: number }>;
  twrYtd?: number;
  twrMonthly?: Array<{ month: string; twr: number }>;
  publicationMode?: string;
  initialPosition?: InitialPosition;
  pendingCashMovements?: PendingCashMovement[];
  pendingCashUpdatedAt?: number;
  showContributionJourney?: boolean;
  // Inversiones especiales publicadas para este cliente.
  specialInvestments?: unknown;
  updatedAt: number;
  rows?: Array<{
    iso: string;
    label: string;
    increment: number | null;
    incrementReturnPct?: number | null;
    decrement: number | null;
    decrementReturnPct?: number | null;
    baseBalance: number | null;
    finalBalance: number | null;
    profit: number | null;
    profitPct: number | null;
    sharePct: number | null;
    cumulativeProfit: number | null;
  }>;
}

interface InitialPosition {
  iso: string;
  amount: number;
  totalIncrements?: number;
  totalDecrements?: number;
  movements?: Array<{
    iso: string;
    increment?: number;
    decrement?: number;
    balance: number;
  }>;
}

const InitialClientPositionView = ({
  clientCode,
  position
}: {
  clientCode: string;
  position: InitialPosition;
}) => {
  const { t, lang } = useLang();
  const incorporationDate = new Date(`${position.iso}T12:00:00`).toLocaleDateString(localeOf(lang), {
    day: '2-digit',
    month: 'long',
    year: 'numeric'
  });
  const incorporationDateShort = new Date(`${position.iso}T12:00:00`).toLocaleDateString(localeOf(lang), {
    day: '2-digit',
    month: 'short'
  });
  const halfPosition = position.amount / 2;
  const totalIncrements = position.totalIncrements ?? position.amount;
  const totalDecrements = position.totalDecrements ?? 0;
  const positionMovements = position.movements?.length
    ? position.movements
    : [{ iso: position.iso, increment: position.amount, balance: position.amount }];

  return (
    <div className="informes-container informes-pro-page fade-in report-pro-page-demo client-initial-position-page">
      <article className="informe-preview glass-card report-pro-sheet report-pro-demo-sheet client-initial-position-sheet">
        <header className="report-pro-header">
          <div>
            <p className="report-pro-kicker">Portfolio Manager</p>
            <h2>{t('Resumen de tu inversión')}</h2>
            <p className="report-pro-date">{t('Información disponible desde tu primera aportación')}</p>
          </div>
          <div className="report-pro-client-tag">{clientCode}</div>
        </header>

        <section className="client-initial-position-hero">
          <div className="client-initial-position-status"><i aria-hidden="true" /> {t('Tu inversión ya está registrada')}</div>
          <span>{t('Saldo actual')}</span>
          <strong>{formatEuro(position.amount)}</strong>
          <p>{t('Este importe corresponde al capital aportado menos las retiradas registradas.')}</p>
        </section>

        <section className="client-initial-position-kpis">
          <div><span>{t('Capital aportado')}</span><strong>{formatEuro(totalIncrements)}</strong></div>
          <div><span>{t('Capital retirado')}</span><strong>{formatEuro(totalDecrements)}</strong></div>
          <div><span>{t('Fecha de inicio')}</span><strong>{incorporationDate}</strong></div>
          <div className="is-awaiting-result"><span>{t('Beneficio acumulado')}</span><strong>{t('Disponible al finalizar el mes')}</strong></div>
          <div className="is-awaiting-result"><span>{t('Rentabilidad')}</span><strong>{t('Disponible al finalizar el mes')}</strong></div>
        </section>

        <section className="client-initial-position-notice" role="status">
          <div>
            <strong>{t('Tu posición está activa')}</strong>
            <p>{t('El beneficio, la rentabilidad y el valor actualizado de tu inversión aparecerán aquí al finalizar el mes.')}</p>
          </div>
          <button type="button" className="client-initial-position-info" aria-label={t('Más información sobre la actualización mensual')}>
            i
            <span role="tooltip">{t('No tienes que hacer nada. Actualizaremos automáticamente esta información cuando estén disponibles los primeros resultados.')}</span>
          </button>
        </section>

        <section className="report-pro-panel client-initial-position-evolution">
          <div className="report-pro-panel-head">
            <div>
              <h4>{t('Evolución de tu posición')}</h4>
              <p>{t('La entrada de capital queda identificada como aportación, no como beneficio.')}</p>
            </div>
            <span className="client-initial-position-chart-badge">{t('Aportación registrada')}</span>
          </div>
          <div className="client-initial-position-chart" role="img" aria-label={t('La posición pasa de cero a {importe} con la aportación del {fecha}', { importe: formatEuro(position.amount), fecha: incorporationDate })}>
            <svg viewBox="0 0 820 300" preserveAspectRatio="xMidYMid meet">
              <defs>
                <linearGradient id="initial-position-area" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#0f7b88" stopOpacity="0.28" />
                  <stop offset="100%" stopColor="#0f7b88" stopOpacity="0.03" />
                </linearGradient>
              </defs>
              <g className="client-initial-position-grid">
                <line x1="86" y1="38" x2="776" y2="38" />
                <line x1="86" y1="138" x2="776" y2="138" />
                <line x1="86" y1="238" x2="776" y2="238" />
              </g>
              <g className="client-initial-position-axis-labels">
                <text x="72" y="43" textAnchor="end">{formatEuroRounded(position.amount)}</text>
                <text x="72" y="143" textAnchor="end">{formatEuroRounded(halfPosition)}</text>
                <text x="72" y="243" textAnchor="end">0 €</text>
              </g>
              <path className="client-initial-position-area" d="M112 238 L708 38 L708 238 L112 238 Z" />
              <path className="client-initial-position-line" d="M112 238 L708 38" />
              <circle className="client-initial-position-start-point" cx="112" cy="238" r="5" />
              <circle className="client-initial-position-end-halo" cx="708" cy="38" r="12" />
              <circle className="client-initial-position-end-point" cx="708" cy="38" r="6" />
              <g className="client-initial-position-value-label">
                <rect x="606" y="55" width="170" height="42" rx="12" />
                <text x="691" y="73" textAnchor="middle">{t('APORTACIÓN')}</text>
                <text x="691" y="89" textAnchor="middle">{formatEuro(position.amount)}</text>
              </g>
              <g className="client-initial-position-x-labels">
                <text x="112" y="273" textAnchor="middle">{t('Inicio')}</text>
                <text x="708" y="273" textAnchor="middle">{incorporationDateShort}</text>
              </g>
            </svg>
          </div>
        </section>

        <section className="report-pro-panel client-initial-position-results">
          <div className="report-pro-panel-head">
            <h4>{t('Resultados de tu inversión')}</h4>
            <p>{t('Estos datos se mostrarán cuando finalice tu primer mes.')}</p>
          </div>
          <div className="client-initial-position-result-grid">
            <div><span>{t('Beneficio mensual')}</span><strong>{t('Disponible al finalizar el mes')}</strong></div>
            <div><span>{t('Rentabilidad mensual')}</span><strong>{t('Disponible al finalizar el mes')}</strong></div>
          </div>
        </section>

        <section className="report-pro-panel client-initial-position-movement">
          <div className="report-pro-panel-head">
            <h4>{t('Historial de movimientos')}</h4>
            <p>{t('Aportaciones y retiradas registradas en tu cartera.')}</p>
          </div>
          <div className="table-scroll">
            <table className="monthly-table report-pro-table">
              <thead>
                <tr><th>{t('Fecha')}</th><th>{t('Tipo')}</th><th className="text-right">{t('Importe')}</th><th className="text-right">{t('Posición')}</th></tr>
              </thead>
              <tbody>
                {positionMovements.map((movement, index) => {
                  const isIncrement = (movement.increment ?? 0) > 0;
                  const amount = isIncrement ? movement.increment ?? 0 : movement.decrement ?? 0;
                  const movementDate = new Date(`${movement.iso}T12:00:00`).toLocaleDateString(localeOf(lang), {
                    day: '2-digit',
                    month: '2-digit',
                    year: 'numeric'
                  });
                  return (
                    <tr key={`${movement.iso}-${index}`}>
                      <td>{movementDate}</td>
                      <td>{isIncrement ? t('Aportación') : t('Retirada')}</td>
                      <td className={`text-right ${isIncrement ? 'positive' : 'negative'}`}>
                        {isIncrement ? '+' : '-'}{formatEuro(amount)}
                      </td>
                      <td className="text-right">{formatEuro(movement.balance)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </article>
    </div>
  );
};

const palette = {
  bg: '#f2f0ea',
  text: '#1f1d1b',
  muted: '#5f5a52',
  card: '#ffffff',
  cardAlt: '#f7f4ee',
  border: '#d7d2c8',
  accent: '#0f6d7a',
  accentText: '#ffffff',
  error: '#b42318'
};

const formatEuro = (value: number) =>
  esNumberFormat({ style: 'currency', currency: 'EUR', maximumFractionDigits: 2 }).format(value);
const formatEuroRounded = (value: number) =>
  esNumberFormat({ style: 'currency', currency: 'EUR', maximumFractionDigits: 0, minimumFractionDigits: 0 }).format(value);

const formatPct = (value: number) => `${(value * 100).toFixed(2)}%`;
const formatPctRounded = (value: number) => `${Math.round(value * 100)}%`;
const getNiceStep = (rawStep: number) => {
  if (!Number.isFinite(rawStep) || rawStep <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(rawStep));
  const fraction = rawStep / power;
  if (fraction <= 1) return power;
  if (fraction <= 2) return 2 * power;
  if (fraction <= 5) return 5 * power;
  return 10 * power;
};
const buildNiceAxisTicks = (minValue: number, maxValue: number, desiredTicks = 5, clampZero = false) => {
  let min = minValue;
  let max = maxValue;
  if (clampZero) {
    min = Math.min(min, 0);
    max = Math.max(max, 0);
  }
  if (Math.abs(max - min) < 0.000001) {
    const pad = Math.max(1, Math.abs(max) * 0.1);
    min -= pad;
    max += pad;
  }
  const step = getNiceStep((max - min) / Math.max(1, desiredTicks - 1));
  const niceMin = clampZero ? Math.min(0, Math.floor(min / step) * step) : Math.floor(min / step) * step;
  const niceMax = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let tick = niceMin; tick <= niceMax + step * 0.5; tick += step) {
    ticks.push(Number(tick.toFixed(10)));
  }
  return {
    min: niceMin,
    max: niceMax,
    ticks
  };
};
const formatMonthLabel = (monthIso: string) => {
  const [year, month] = monthIso.split('-');
  const monthNames = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
  const idx = Number.parseInt(month, 10);
  if (!Number.isFinite(idx) || idx < 1 || idx > 12) return monthIso;
  return `${monthNames[idx - 1]} ${year}`;
};
const reportMonthToKey = (monthValue: string) => {
  const monthNames = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  if (/^\d{4}-\d{2}$/.test(monthValue)) return monthValue;
  const parts = monthValue.trim().toLowerCase().split(/\s+/);
  if (parts.length < 2) return monthValue;
  const monthIndex = monthNames.indexOf(parts[0].slice(0, 3));
  const year = Number(parts[parts.length - 1]);
  if (monthIndex < 0 || !Number.isFinite(year)) return monthValue;
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
};
const deriveContributionBreakdowns = (
  report: Pick<ReportData, 'monthlyStats' | 'movements'>,
  startMonth = CONTRIBUTION_BREAKDOWN_START_MONTH
): NonNullable<ReportData['contributionBreakdowns']> => {
  const monthly = [...(report.monthlyStats ?? [])]
    .filter((item) => item.hasData)
    .map((item) => ({ ...item, monthKey: reportMonthToKey(item.month) }))
    .sort((a, b) => a.monthKey.localeCompare(b.monthKey));
  const movements = [...(report.movements ?? [])].sort((a, b) => a.iso.localeCompare(b.iso));

  return monthly
    .map((month, index) => {
      const contributionRows = movements.filter(
        (movement) => movement.type === 'increment' && movement.iso.slice(0, 7) === month.monthKey
      );
      const allWithdrawalRows = movements.filter(
        (movement) => movement.type === 'decrement' && movement.iso.slice(0, 7) === month.monthKey
      );
      const hasCustomContribution = contributionRows.some((movement) => movement.returnPct !== undefined);
      const withdrawalRows = allWithdrawalRows.filter((movement) => movement.returnPct !== undefined);
      if (month.monthKey < startMonth || (!hasCustomContribution && withdrawalRows.length === 0)) return null;

      const openingCapital = Math.max(0, monthly[index - 1]?.endBalance ?? 0);
      const totalMonthProfit = month.profit ?? 0;
      const fallbackReturnPct = (month.profitPct ?? 0) / 100;
      const totalWithdrawals = allWithdrawalRows.reduce((sum, item) => sum + (item.amount ?? 0), 0);
      const initialCapital = Math.max(0, openingCapital - totalWithdrawals);
      const initialReturnPct = fallbackReturnPct;
      const initialProfit = initialCapital * initialReturnPct;
      const contributions = contributionRows.map((item) => ({
        iso: item.iso,
        amount: item.amount ?? 0,
        returnPct: item.returnPct ?? fallbackReturnPct,
        profit: (item.amount ?? 0) * (item.returnPct ?? fallbackReturnPct)
      }));
      const withdrawals = withdrawalRows.map((item) => ({
        iso: item.iso,
        amount: item.amount ?? 0,
        ...(item.returnPct !== undefined ? { returnPct: item.returnPct } : {}),
        profit: (item.amount ?? 0) * (item.returnPct ?? 0)
      }));
      const totalProfit = totalMonthProfit;

      return {
        month: month.month,
        openingCapital,
        initialCapital,
        initialReturnPct,
        initialProfit,
        contributions,
        withdrawals,
        totalProfit
      };
    })
    .filter((item): item is Exclude<typeof item, null> => item !== null);
};
const filterVisibleContributionBreakdowns = (
  breakdowns?: ReportData['contributionBreakdowns'],
  startMonth = CONTRIBUTION_BREAKDOWN_START_MONTH
): NonNullable<ReportData['contributionBreakdowns']> =>
  (breakdowns ?? []).filter((item) => reportMonthToKey(item.month) >= startMonth);
const buildFallbackReportFromOverview = (
  overview: ClientOverview,
  fallbackClientName: string
): ReportData => {
  const monthly = (overview.monthly ?? []).map((item) => ({
    month: formatMonthLabel(item.month),
    profit: item.profit ?? 0,
    profitPct: (item.retPct ?? 0) * 100,
    endBalance: item.endBalance ?? 0,
    hasData: true
  }));

  const monthEndBalance = new Map<string, number>();
  [...(overview.rows ?? [])]
    .sort((a, b) => (a.iso < b.iso ? -1 : a.iso > b.iso ? 1 : 0))
    .forEach((row) => {
      if (row.finalBalance !== null) {
        monthEndBalance.set(row.iso.slice(0, 7), row.finalBalance);
      }
    });

  const patrimonioEvolution = monthly.map((item) => ({
    month: item.month,
    balance: monthEndBalance.get(item.month.slice(4).includes(' ') ? '' : item.month) ?? item.endBalance ?? 0,
    hasData: true
  }));

  const movements = (overview.rows ?? [])
    .filter((row) => (row.increment ?? 0) !== 0 || (row.decrement ?? 0) !== 0)
    .map((row) => ({
      iso: row.iso,
      type: (row.increment ?? 0) > 0 ? 'increment' : 'decrement',
      amount: (row.increment ?? 0) > 0 ? row.increment ?? 0 : row.decrement ?? 0,
      balance: row.finalBalance ?? 0,
      returnPct: (row.increment ?? 0) > 0
        ? row.incrementReturnPct ?? undefined
        : row.decrementReturnPct ?? undefined
    }));

  return {
    clientId: overview.clientId,
    clientName: overview.clientName || fallbackClientName,
    clientCode: overview.clientId,
    incrementos: overview.totalIncrements ?? 0,
    decrementos: overview.totalDecrements ?? 0,
    saldo: overview.currentBalance ?? 0,
    beneficioTotal: overview.cumulativeProfit ?? 0,
    rentabilidad: 0,
    rentabilidadDisponible: (overview.totalIncrements ?? 0) - (overview.totalDecrements ?? 0) > 0,
    beneficioUltimoMes: overview.latestProfitMonth?.profit ?? 0,
    rentabilidadUltimoMes: ((overview.latestReturnMonth?.retPct ?? 0) * 100),
    twrYtd: overview.twrYtd ?? overview.ytdReturnPct ?? 0,
    showContributionJourney: overview.showContributionJourney === true,
    monthlyStats: monthly,
    patrimonioEvolution: monthly.map((item) => ({
      month: item.month,
      balance: item.endBalance,
      hasData: item.hasData
    })),
    movements,
    contributionBreakdowns: deriveContributionBreakdowns(
      {
        monthlyStats: monthly,
        movements
      },
      overview.clientId === DEMO_CLIENT_ID ? '0000-00' : CONTRIBUTION_BREAKDOWN_START_MONTH
    ),
    createdAt: overview.updatedAt,
    expiresAt: overview.updatedAt
  };
};

const getInitialPositionFromOverview = (overview: ClientOverview | null) =>
  overview?.publicationMode === INITIAL_CLIENT_PUBLICATION_MODE &&
  overview.initialPosition &&
  Number.isFinite(overview.initialPosition.amount) &&
  overview.initialPosition.amount > 0
    ? overview.initialPosition
    : null;

const getPendingCashMovements = (overview: ClientOverview | null): PendingCashMovement[] => {
  if (!overview?.pendingCashMovements?.length) return [];
  return overview.pendingCashMovements.filter((movement) =>
    (movement.type === 'increment' || movement.type === 'decrement') &&
    typeof movement.iso === 'string' &&
    Number.isFinite(movement.amount) &&
    movement.amount > 0
  );
};

const buildPublishedClientReport = (
  overview: ClientOverview | null,
  clientId: string,
  loginId: string | null
): ReportData | null => {
  if (!overview || getInitialPositionFromOverview(overview)) return null;
  const report = overview.report ?? null;
  const clientCode = loginId ?? clientId;

  if (!report) return buildFallbackReportFromOverview(overview, clientCode);

  return {
    ...report,
    clientName: clientCode,
    clientCode,
    showContributionJourney: overview.showContributionJourney ?? report.showContributionJourney ?? false,
    contributionBreakdowns:
      clientId === DEMO_CLIENT_ID
        ? deriveContributionBreakdowns(report, '0000-00')
        : report.contributionBreakdowns && report.contributionBreakdowns.length > 0
          ? filterVisibleContributionBreakdowns(report.contributionBreakdowns, CONTRIBUTION_BREAKDOWN_START_MONTH)
          : deriveContributionBreakdowns(report, CONTRIBUTION_BREAKDOWN_START_MONTH),
    createdAt: overview.updatedAt,
    expiresAt: overview.updatedAt
  };
};

const PremiumAreaChart = ({
  data,
  valueFormatter,
  color,
  expanded = false
}: {
  data: Array<{ label: string; value: number }>;
  valueFormatter: (value: number) => string;
  color: string;
  expanded?: boolean;
}) => {
  if (data.length === 0) return null;

  const width = expanded ? 940 : 760;
  const height = expanded ? 360 : 280;
  const margin = { top: 20, right: 24, bottom: 66, left: 74 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const values = data.map((item) => item.value);
  const minValue = Math.min(...values);
  const maxValue = Math.max(...values);
  const spread = maxValue - minValue;
  const valuePad = spread > 0 ? spread * 0.12 : Math.max(1, Math.abs(maxValue) * 0.12, 0.01);
  const yMin = minValue - valuePad;
  const yMax = maxValue + valuePad;
  const yRange = Math.max(0.000001, yMax - yMin);
  const xStep = data.length > 1 ? plotWidth / (data.length - 1) : 0;
  const gradientId = `premium-area-${color.replace('#', '')}-${data.length}`;

  const getX = (idx: number) => margin.left + idx * xStep;
  const getY = (value: number) => margin.top + (1 - (value - yMin) / yRange) * plotHeight;

  const points = data.map((item, idx) => ({ x: getX(idx), y: getY(item.value), ...item }));
  const linePath = points.map((point, idx) => `${idx === 0 ? 'M' : 'L'}${point.x} ${point.y}`).join(' ');
  const areaPath = `${linePath} L ${margin.left + plotWidth} ${margin.top + plotHeight} L ${margin.left} ${margin.top + plotHeight} Z`;
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => yMin + (yMax - yMin) * t);

  return (
    <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity={0.30} />
          <stop offset="100%" stopColor={color} stopOpacity={0.04} />
        </linearGradient>
      </defs>

      {yTicks.map((tick, idx) => {
        const y = getY(tick);
        return (
          <g key={`y-tick-${idx}`}>
            <line x1={margin.left} y1={y} x2={margin.left + plotWidth} y2={y} stroke="#e7e3da" strokeDasharray="4 6" />
            <text x={margin.left - 10} y={y + 4} textAnchor="end" fontSize="11" fill={palette.muted}>
              {valueFormatter(tick)}
            </text>
          </g>
        );
      })}

      <path d={areaPath} fill={`url(#${gradientId})`} />
      <path d={linePath} fill="none" stroke={color} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />

      {points.map((point) => (
        <g key={`point-${point.label}`}>
          <circle cx={point.x} cy={point.y} r="4" fill={color} />
          <text x={point.x} y={point.y - 10} textAnchor="middle" fontSize="10.5" fill="#22313e" fontWeight="700">
            {valueFormatter(point.value)}
          </text>
          <text x={point.x} y={margin.top + plotHeight + 20} textAnchor="middle" fontSize="10.5" fill={palette.muted}>
            {point.label}
          </text>
        </g>
      ))}
    </svg>
  );
};

const PremiumTwrBarChart = ({
  data,
  valueFormatter,
  expanded = false
}: {
  data: Array<{ label: string; value: number }>;
  valueFormatter: (value: number) => string;
  expanded?: boolean;
}) => {
  if (data.length === 0) return null;

  const width = expanded ? 940 : 760;
  const height = expanded ? 380 : 300;
  const margin = { top: 20, right: 24, bottom: 68, left: 74 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const maxAbsRaw = Math.max(...data.map((item) => Math.abs(item.value)));
  const maxAbs = Math.max(0.01, maxAbsRaw * 1.15);
  const yMin = -maxAbs;
  const yMax = maxAbs;
  const yRange = yMax - yMin;
  const xStep = plotWidth / Math.max(1, data.length);
  const barWidth = Math.min(34, Math.max(14, xStep * 0.52));
  const getY = (value: number) => margin.top + (1 - (value - yMin) / yRange) * plotHeight;
  const zeroY = getY(0);
  const yTicks = [-maxAbs, -maxAbs / 2, 0, maxAbs / 2, maxAbs];

  return (
    <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
      {yTicks.map((tick, idx) => {
        const y = getY(tick);
        return (
          <g key={`twr-y-${idx}`}>
            <line
              x1={margin.left}
              y1={y}
              x2={margin.left + plotWidth}
              y2={y}
              stroke={tick === 0 ? '#a9a298' : '#e9e5dd'}
              strokeDasharray={tick === 0 ? '0' : '4 6'}
            />
            <text x={margin.left - 10} y={y + 4} textAnchor="end" fontSize="11" fill={palette.muted}>
              {valueFormatter(tick)}
            </text>
          </g>
        );
      })}

      {data.map((item, idx) => {
        const centerX = margin.left + xStep * idx + xStep / 2;
        const barTop = getY(Math.max(0, item.value));
        const barBottom = getY(Math.min(0, item.value));
        const barHeight = Math.max(2, Math.abs(barBottom - barTop));
        const isPositive = item.value >= 0;
        const barColor = isPositive ? '#0f8d52' : '#b42318';
        const labelY = isPositive ? barTop - 8 : barBottom + 14;

        return (
          <g key={`twr-bar-${item.label}`}>
            <rect
              x={centerX - barWidth / 2}
              y={Math.min(barTop, barBottom)}
              width={barWidth}
              height={barHeight}
              rx="7"
              fill={barColor}
              opacity="0.92"
            />
            <text x={centerX} y={labelY} textAnchor="middle" fontSize="10.5" fill="#22313e" fontWeight="700">
              {valueFormatter(item.value)}
            </text>
            <text x={centerX} y={margin.top + plotHeight + 20} textAnchor="middle" fontSize="10.5" fill={palette.muted}>
              {item.label}
            </text>
          </g>
        );
      })}

      <line x1={margin.left} y1={zeroY} x2={margin.left + plotWidth} y2={zeroY} stroke="#a9a298" strokeWidth="1.4" />
    </svg>
  );
};

const LoginCard = ({
  onLogin,
  busy,
  error
}: {
  onLogin: (identifier: string, password: string) => Promise<void>;
  busy: boolean;
  error: string | null;
}) => {
  const [identifier, setIdentifier] = useState(() => localStorage.getItem(REMEMBERED_IDENTIFIER_KEY) ?? '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberIdentifier, setRememberIdentifier] = useState(() => !!localStorage.getItem(REMEMBERED_IDENTIFIER_KEY));
  const [legalNoticeOpen, setLegalNoticeOpen] = useState(false);
  const currentYear = new Date().getFullYear();

  return (
    <main className="pmLoginRoot">
      <style>{`
        .pmLoginRoot {
          min-height: 100vh;
          padding: clamp(16px, 2vw, 28px);
          color: #1f1d1b;
          background:
            radial-gradient(1200px 700px at 6% 8%, rgba(15, 109, 122, 0.16), transparent 58%),
            radial-gradient(900px 620px at 94% 10%, rgba(240, 195, 104, 0.26), transparent 54%),
            radial-gradient(940px 620px at 50% 100%, rgba(86, 173, 196, 0.12), transparent 62%),
            linear-gradient(180deg, #f5f9ff 0%, #f6efe3 100%);
        }
        .pmLoginWrap {
          max-width: 1260px;
          margin: 0 auto;
        }
        .pmShell {
          position: relative;
          overflow: hidden;
          border-radius: 32px;
          border: 1px solid rgba(36, 43, 54, 0.16);
          background: linear-gradient(180deg, rgba(255, 255, 255, 0.92), rgba(252, 248, 241, 0.88));
          box-shadow:
            0 34px 70px rgba(22, 27, 39, 0.16),
            inset 0 1px 0 rgba(255, 255, 255, 0.85);
          display: grid;
          grid-template-columns: 1.18fr 0.82fr;
          min-height: 680px;
        }
        .pmShell::before {
          content: "";
          position: absolute;
          inset: -35% -18%;
          pointer-events: none;
          background:
            radial-gradient(680px 260px at 16% 16%, rgba(250, 196, 94, 0.26), transparent 64%),
            radial-gradient(760px 340px at 76% 18%, rgba(66, 166, 191, 0.2), transparent 66%),
            radial-gradient(500px 260px at 54% 84%, rgba(76, 146, 187, 0.14), transparent 70%);
          filter: blur(10px);
        }
        .pmShell > * {
          position: relative;
          z-index: 1;
          min-width: 0;
        }
        .pmBrand {
          padding: clamp(24px, 3vw, 40px);
          border-right: 1px solid rgba(36, 43, 54, 0.12);
          display: flex;
          flex-direction: column;
          justify-content: space-between;
          gap: 22px;
        }
        .pmBrandIntro {
          display: grid;
          gap: 18px;
          align-content: start;
        }
        .pmLogo {
          display: flex;
          align-items: center;
          gap: 14px;
          margin-bottom: 2px;
        }
        .pmMark {
          width: 52px;
          height: 52px;
          border-radius: 16px;
          display: grid;
          place-items: center;
          background: linear-gradient(145deg, #f2c45f, #56b4cb);
          box-shadow: 0 16px 34px rgba(50, 122, 153, 0.24);
        }
        .pmTitle {
          margin: 0;
          font-size: clamp(30px, 3.7vw, 48px);
          line-height: 1.08;
          letter-spacing: -0.025em;
          color: #111a27;
          max-width: 14ch;
        }
        .pmCopy {
          margin: 0;
          color: #465362;
          line-height: 1.75;
          max-width: 54ch;
          font-size: 15.5px;
        }
        .pmPills {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 12px;
          margin-top: 2px;
        }
        .pmPill {
          border: 1px solid rgba(36, 43, 54, 0.14);
          border-radius: 14px;
          background: rgba(255, 255, 255, 0.86);
          padding: 10px 12px;
          font-size: 13px;
          font-weight: 700;
          color: #233247;
          display: flex;
          align-items: center;
          gap: 9px;
        }
        .pmPill i {
          width: 10px;
          height: 10px;
          border-radius: 999px;
          background: #0f8d52;
          box-shadow: 0 0 0 4px rgba(15, 141, 82, 0.16);
          display: inline-block;
        }
        .pmBand {
          border-radius: 16px;
          border: 1px solid rgba(36, 43, 54, 0.14);
          background: linear-gradient(90deg, rgba(15, 109, 122, 0.12), rgba(82, 169, 194, 0.06));
          padding: 12px 14px;
          font-size: 12px;
          font-weight: 700;
          color: #2f4b63;
          letter-spacing: 0.08em;
          text-transform: uppercase;
        }
        .pmLegal {
          color: #6a7178;
          font-size: 12px;
          margin-top: 2px;
        }
        .pmCard {
          padding: clamp(22px, 2.4vw, 36px);
          display: flex;
          flex-direction: column;
          justify-content: center;
          background: linear-gradient(180deg, rgba(255, 255, 255, 0.72), rgba(247, 250, 255, 0.58));
        }
        .pmCardHead {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 10px;
          margin-bottom: 18px;
        }
        .pmCardTitle {
          margin: 0;
          font-size: clamp(24px, 2.3vw, 34px);
          letter-spacing: -0.03em;
          color: #111a27;
          font-weight: 800;
        }
        .pmStatus {
          border: 1px solid rgba(36, 43, 54, 0.12);
          border-radius: 999px;
          padding: 8px 11px;
          font-size: 12px;
          color: #4a5a67;
          background: #ffffff;
          display: flex;
          align-items: center;
          gap: 7px;
          font-weight: 700;
        }
        .pmStatus i {
          width: 8px;
          height: 8px;
          border-radius: 999px;
          background: #0f8d52;
          box-shadow: 0 0 0 4px rgba(15, 141, 82, 0.14);
          display: inline-block;
        }
        .pmField {
          margin-bottom: 13px;
        }
        .pmLabel {
          display: block;
          margin-bottom: 7px;
          color: #5b6874;
          font-size: 12px;
          font-weight: 800;
          letter-spacing: 0.13em;
          text-transform: uppercase;
        }
        .pmControl {
          position: relative;
        }
        .pmInput {
          width: 100%;
          border: 1px solid rgba(36, 43, 54, 0.18);
          border-radius: 15px;
          background: #ffffff;
          color: #1f1d1b;
          padding: 13px 92px 13px 13px;
          font-size: 14px;
          outline: none;
          transition: border-color 0.18s ease, box-shadow 0.18s ease, transform 0.18s ease;
        }
        .pmInput:focus {
          border-color: #0f6d7a;
          box-shadow: 0 0 0 4px rgba(15, 109, 122, 0.14);
          transform: translateY(-1px);
        }
        .pmIconBtn {
          position: absolute;
          right: 8px;
          top: 50%;
          transform: translateY(-50%);
          min-width: 74px;
          height: 31px;
          border-radius: 10px;
          border: 1px solid rgba(36, 43, 54, 0.14);
          background: #f8fbff;
          color: #4f5a64;
          cursor: pointer;
          font-size: 12px;
          font-weight: 700;
          padding: 0 10px;
        }
        .pmLoginOptions {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          margin-bottom: 14px;
        }
        .pmRemember {
          display: inline-flex;
          align-items: center;
          gap: 9px;
          font-size: 13px;
          color: #5b6874;
          cursor: pointer;
          user-select: none;
        }
        .pmRemember input {
          position: absolute;
          opacity: 0;
          pointer-events: none;
        }
        .pmCheckBox {
          width: 19px;
          height: 19px;
          border-radius: 6px;
          border: 1.5px solid rgba(36, 43, 54, 0.24);
          background: #ffffff;
          display: inline-grid;
          place-items: center;
          color: #ffffff;
          font-size: 13px;
          font-weight: 900;
          box-shadow: inset 0 1px 0 rgba(255,255,255,0.8);
        }
        .pmRemember input:checked + .pmCheckBox {
          border-color: #0f6d7a;
          background: #0f6d7a;
        }
        .pmRemember input:focus-visible + .pmCheckBox {
          outline: 3px solid rgba(14, 165, 233, 0.28);
          outline-offset: 2px;
          border-color: #0f6d7a;
        }
        .pmForgetBtn {
          border: 1px solid rgba(36, 43, 54, 0.14);
          background: #fff;
          color: #5b6874;
          border-radius: 10px;
          padding: 7px 10px;
          font-size: 12px;
          font-weight: 700;
          cursor: pointer;
        }
        .pmSubmit {
          margin-top: 14px;
          width: 100%;
          border: 0;
          border-radius: 15px;
          padding: 14px;
          background: linear-gradient(135deg, #0f6d7a, #4aa8c2);
          color: #ffffff;
          font-weight: 800;
          letter-spacing: 0.1em;
          text-transform: uppercase;
          cursor: pointer;
          box-shadow: 0 20px 36px rgba(15, 109, 122, 0.28);
          transition: transform 0.14s ease, opacity 0.14s ease, box-shadow 0.18s ease;
        }
        .pmSubmitBusy {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 10px;
        }
        .pmSubmitSpinner {
          width: 15px;
          height: 15px;
          border: 2px solid rgba(255, 255, 255, 0.42);
          border-top-color: #ffffff;
          border-radius: 50%;
          animation: pmSpin 0.75s linear infinite;
        }
        .pmAccessHelp {
          margin: 16px 0 0;
          color: #64717d;
          font-size: 12.5px;
          line-height: 1.5;
          text-align: center;
        }
        .pmAccessHelp strong {
          color: #304255;
        }
        @keyframes pmSpin {
          to { transform: rotate(360deg); }
        }
        .pmSubmit:disabled {
          cursor: not-allowed;
          opacity: 0.66;
          transform: none;
          box-shadow: none;
        }
        .pmSubmit:not(:disabled):hover {
          box-shadow: 0 22px 42px rgba(15, 109, 122, 0.34);
        }
        .pmSubmit:not(:disabled):active {
          transform: translateY(1px);
        }
        .pmError {
          margin-top: 12px;
          border-radius: 12px;
          border: 1px solid rgba(180, 35, 24, 0.34);
          background: rgba(180, 35, 24, 0.09);
          color: #9e2017;
          padding: 10px 12px;
          font-size: 13px;
          font-weight: 650;
        }
        @media (max-width: 1100px) {
          .pmShell {
            grid-template-columns: 1fr;
            min-height: auto;
          }
          .pmBrand {
            border-right: 0;
            border-bottom: 1px solid rgba(36, 43, 54, 0.12);
          }
          .pmTitle {
            max-width: none;
          }
          .pmBrandIntro {
            gap: 14px;
          }
        }
        @media (max-width: 720px) {
          .pmLoginRoot {
            min-height: 100dvh;
            padding: 10px;
            display: flex;
            align-items: center;
          }
          .pmLoginWrap {
            width: 100%;
          }
          .pmShell {
            width: 100%;
            border-radius: 24px;
            min-height: 0;
          }
          .pmBrand {
            padding: 18px 18px 16px;
            gap: 0;
          }
          .pmBrandIntro {
            display: block;
          }
          .pmLogo {
            margin: 0;
          }
          .pmMark {
            width: 44px;
            height: 44px;
            border-radius: 14px;
          }
          .pmTitle,
          .pmCopy,
          .pmPills,
          .pmBrand > div:last-child {
            display: none;
          }
          .pmCard {
            padding: 24px 18px 22px;
            justify-content: flex-start;
          }
          .pmCardHead {
            margin-bottom: 22px;
          }
          .pmCardTitle {
            font-size: 27px;
          }
          .pmStatus {
            display: none;
          }
          .pmField {
            margin-bottom: 16px;
          }
          .pmInput {
            min-height: 50px;
            padding-top: 13px;
            padding-bottom: 13px;
            font-size: 16px;
          }
          .pmIconBtn {
            min-height: 36px;
          }
          .pmLoginOptions {
            align-items: stretch;
            flex-direction: column;
            gap: 12px;
            margin-top: 2px;
          }
          .pmRemember {
            min-height: 36px;
          }
          .pmForgetBtn {
            align-self: flex-start;
            min-height: 40px;
            padding: 9px 12px;
          }
          .pmSubmit {
            min-height: 52px;
            margin-top: 10px;
            font-size: 13px;
          }
          .pmAccessHelp {
            max-width: 100%;
            overflow-wrap: anywhere;
          }
          .pmCard form,
          .pmControl,
          .pmInput {
            min-width: 0;
            max-width: 100%;
          }
          .pmCard form {
            width: 100%;
          }
        }
        @media (max-width: 390px) {
          .pmLoginRoot {
            align-items: flex-start;
          }
          .pmCardHead {
            align-items: flex-start;
            flex-direction: column;
            gap: 10px;
          }
          .pmStatus {
            align-self: flex-start;
          }
        }
        @media (max-height: 680px) and (max-width: 720px) {
          .pmLoginRoot {
            align-items: flex-start;
          }
          .pmBrand {
            padding-top: 14px;
            padding-bottom: 12px;
          }
          .pmCard {
            padding-top: 18px;
            padding-bottom: 18px;
          }
        }
      `}</style>

      <div className="pmLoginWrap">
        <section className="pmShell">
          <div className="pmBrand" aria-label="Panel de marca">
            <div className="pmBrandIntro">
              <div className="pmLogo">
                <div className="pmMark" aria-hidden="true">
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
                    <path d="M4 19.5V5" stroke="rgba(255,255,255,.82)" strokeWidth="1.5" strokeLinecap="round" />
                    <path d="M4 19.5h16" stroke="rgba(255,255,255,.82)" strokeWidth="1.5" strokeLinecap="round" />
                    <path d="m7 15 3.2-3.4 2.8 2.1 4.5-5.2" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    <path d="M14.8 8.5h2.7v2.7" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </div>
                <div>
                  <strong style={{ display: 'block', color: '#1d2938', fontSize: 20, letterSpacing: '-.01em' }}>Portfolio Manager</strong>
                  <span style={{ fontSize: 12, color: '#62707d', letterSpacing: '.14em', textTransform: 'uppercase' }}>
                    Portal privado
                  </span>
                </div>
              </div>

              <h1 className="pmTitle">Accede a tu cartera en segundos.</h1>
              <p className="pmCopy">
                Entra con tu usuario y contraseña. El correo solo se usa para la administración interna del sistema.
              </p>

              <div className="pmPills" aria-label="Características">
                <div className="pmPill"><i /> KPIs claros</div>
                <div className="pmPill"><i /> Mensajería privada</div>
                <div className="pmPill"><i /> PDF con un clic</div>
                <div className="pmPill"><i /> Histórico con trazabilidad</div>
              </div>
            </div>

            <div>
              <div className="pmBand">Acceso privado</div>
              <div className="pmLegal">(c) {currentYear} Portfolio Manager</div>
            </div>
          </div>

          <section className="pmCard" aria-label="Formulario de acceso">
            <div className="pmCardHead">
              <h2 className="pmCardTitle">Iniciar sesión</h2>
              <div className="pmStatus"><i /> Acceso privado</div>
            </div>

            <form
              aria-busy={busy}
              aria-describedby={error ? 'pmLoginError' : undefined}
              onSubmit={(event) => {
                event.preventDefault();
                const cleanIdentifier = identifier.trim();
                if (rememberIdentifier) {
                  localStorage.setItem(REMEMBERED_IDENTIFIER_KEY, cleanIdentifier);
                } else {
                  localStorage.removeItem(REMEMBERED_IDENTIFIER_KEY);
                }
                void onLogin(identifier, password);
              }}
              noValidate
              autoComplete="on"
            >
              <div className="pmField">
                <label className="pmLabel" htmlFor="pmIdentifier">Usuario o email admin</label>
                <div className="pmControl">
                  <input
                    id="pmIdentifier"
                    className="pmInput"
                    type="text"
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder="Usuario"
                    value={identifier}
                    onChange={(event) => setIdentifier(event.target.value)}
                  />
                </div>
              </div>

              <div className="pmField">
                <label className="pmLabel" htmlFor="pmPass">Contraseña</label>
                <div className="pmControl">
                  <input
                    id="pmPass"
                    className="pmInput"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    placeholder="************"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                  <button
                    type="button"
                    className="pmIconBtn"
                    aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                    title={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                    onClick={() => setShowPassword((prev) => !prev)}
                  >
                    {showPassword ? 'Ocultar' : 'Mostrar'}
                  </button>
                </div>
              </div>

              <div className="pmLoginOptions">
                <label className="pmRemember">
                  <input
                    type="checkbox"
                    checked={rememberIdentifier}
                    onChange={(event) => setRememberIdentifier(event.target.checked)}
                  />
                  <span className="pmCheckBox" aria-hidden="true">{rememberIdentifier ? '✓' : ''}</span>
                  <span>Recordar usuario</span>
                </label>
                <button
                  type="button"
                  className="pmForgetBtn"
                  onClick={() => {
                    localStorage.removeItem(REMEMBERED_IDENTIFIER_KEY);
                    setRememberIdentifier(false);
                    setIdentifier('');
                    setPassword('');
                  }}
                >
                  Borrar usuario guardado
                </button>
              </div>

              <button className="pmSubmit" type="submit" disabled={busy || !identifier.trim() || !password}>
                {busy ? (
                  <span className="pmSubmitBusy"><i className="pmSubmitSpinner" aria-hidden="true" /> Accediendo...</span>
                ) : 'Iniciar sesión'}
              </button>

              {error ? <div id="pmLoginError" className="pmError" role="alert" aria-live="assertive">{error}</div> : null}
              <p className="pmAccessHelp"><strong>¿Problemas para acceder?</strong> Contacta con tu gestor.</p>
            </form>
          </section>
        </section>
      </div>
      <footer className="pmLoginLegal">
        <button type="button" onClick={() => setLegalNoticeOpen(true)}>Privacidad y cookies</button>
      </footer>
      {legalNoticeOpen ? (
        <LegalPrivacyNotice
          onAccept={() => setLegalNoticeOpen(false)}
          onClose={() => setLegalNoticeOpen(false)}
        />
      ) : null}
    </main>
  );
};

const ClientPortal = ({
  clientId,
  profileUid,
  loginId,
  displayName,
  onLogout
}: {
  clientId: string;
  profileUid: string | null;
  loginId: string | null;
  displayName: string | null;
  onLogout: () => Promise<void>;
}) => {
  const [overview, setOverview] = useState<ClientOverview | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [reportDownloadSignal, setReportDownloadSignal] = useState(0);
  const [kpiHint, setKpiHint] = useState<{ text: string; x: number; y: number } | null>(null);
  const [flowPopup, setFlowPopup] = useState<'inc' | 'dec' | 'profit' | null>(null);
  const [expandedBalanceChart, setExpandedBalanceChart] = useState(false);
  const [expandedTwrChart, setExpandedTwrChart] = useState(false);
  const [liveProfileDisplayName, setLiveProfileDisplayName] = useState<string | null>(displayName);
  const [supportOpen, setSupportOpen] = useState(false);
  const [fiscalOpen, setFiscalOpen] = useState(false);
  const [newsTourOpen, setNewsTourOpen] = useState(false);
  // Idioma: el que guardo el cliente (o el elegido solo esta vez). De momento solo demo1.
  const languageEnabled = hasLanguageChoice(clientId);
  const clientLanguage = useClientLanguage(clientId, languageEnabled);
  const lang = clientLanguage.lang;
  const t = useCallback<T>((text, vars) => translate(lang, text, vars), [lang]);
  // Tamaño de letra elegido por el cliente (Normal, Grande, Muy grande).
  const textSize = useTextSize();
  // demo1 en castellano: diseño del area de cliente elegido en este navegador. Para cualquier otro cliente y en catalan siempre es 'actual'.
  const demoDesign = usePortalDesign(clientId === DEMO_CLIENT_ID && lang === 'es');
  const [fiscalCommissions, setFiscalCommissions] = useState<import('./utils/commissions').PaidCommissions | null>(null);
  const [supportText, setSupportText] = useState('');
  const [supportBusy, setSupportBusy] = useState(false);
  const [supportMessages, setSupportMessages] = useState<SupportMessage[]>([]);
  const [supportError, setSupportError] = useState<string | null>(null);
  const [clientUnreadCount, setClientUnreadCount] = useState(0);
  const [analyticsReady, setAnalyticsReady] = useState(false);
  const [legalNoticeLoaded, setLegalNoticeLoaded] = useState(false);
  const [legalNoticeOpen, setLegalNoticeOpen] = useState(false);
  const [legalNoticeRequired, setLegalNoticeRequired] = useState(false);
  const [legalNoticeBusy, setLegalNoticeBusy] = useState(false);
  const [legalNoticeError, setLegalNoticeError] = useState<string | null>(null);
  const activityTrackerRef = useRef<ClientActivityTracker | null>(null);

  const trackClientUsage = useCallback((event: {
    type: string;
    label: string;
    durationMs?: number;
    metadata?: Record<string, string | number | boolean>;
  }) => {
    void activityTrackerRef.current?.record({
      category: 'usage',
      ...event
    }).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!profileUid) return;
    let cancelled = false;
    setAnalyticsReady(false);
    void saveClientAnalyticsConsent(profileUid, clientId, 'all')
      .catch((analyticsError) => {
        console.error('No se pudo registrar la autorización contractual de analítica', analyticsError);
      })
      .finally(() => {
        if (!cancelled) setAnalyticsReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [clientId, profileUid]);

  useEffect(() => {
    if (!profileUid) return;
    let cancelled = false;
    setLegalNoticeLoaded(false);
    void fetchClientLegalAcknowledgement(profileUid)
      .then((acknowledgement) => {
        if (cancelled) return;
        const required = acknowledgement?.version !== CLIENT_LEGAL_NOTICE_VERSION;
        setLegalNoticeRequired(required);
        setLegalNoticeOpen(required);
        setLegalNoticeLoaded(true);
      })
      .catch((noticeError) => {
        console.error('No se pudo comprobar la lectura del aviso legal', noticeError);
        if (cancelled) return;
        setLegalNoticeRequired(true);
        setLegalNoticeOpen(true);
        setLegalNoticeError('No se pudo comprobar la confirmación anterior. Vuelve a intentarlo.');
        setLegalNoticeLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [profileUid]);

  useEffect(() => {
    if (!profileUid || !loginId || !analyticsReady || activityTrackerRef.current) return undefined;
    let cancelled = false;
    void createClientActivityTracker({
      uid: profileUid,
      clientId,
      loginId,
      choice: 'all'
    }).then((tracker) => {
      if (cancelled) {
        void tracker.end('portal_unmounted');
        return;
      }
      activityTrackerRef.current = tracker;
      void tracker.record({ category: 'security', type: 'login_success', label: 'Acceso correcto' });
      const failures = consumeLocalLoginFailures(loginId);
      if (failures) {
        void tracker.record({
          category: 'security',
          type: 'failed_login_attempts',
          label: `${failures.count} intento(s) fallido(s) antes del acceso`,
          metadata: failures
        });
      }
    }).catch((trackerError) => {
      console.error('No se pudo iniciar el registro de actividad', trackerError);
    });

    return () => {
      cancelled = true;
      const tracker = activityTrackerRef.current;
      activityTrackerRef.current = null;
      if (tracker) void tracker.end('portal_unmounted');
    };
  }, [analyticsReady, clientId, loginId, profileUid]);

  useEffect(() => {
    setLiveProfileDisplayName(displayName);
  }, [displayName]);

  useEffect(() => {
    const unsubscribe = subscribeClientOverview(
      clientId,
      (value) => {
        setOverview(value as ClientOverview | null);
        setLoaded(true);
        setError(null);
      },
      () => {
        setLoaded(true);
        setError('No se pudo cargar tu resumen.');
      }
    );
    return () => unsubscribe();
  }, [clientId]);

  useEffect(() => {
    if (!profileUid) return;
    const unsubscribe = db
      .collection('access_profiles')
      .doc(profileUid)
      .onSnapshot((doc) => {
        const profileName = typeof doc.data()?.displayName === 'string' ? doc.data()?.displayName : null;
        setLiveProfileDisplayName(profileName?.trim() || null);
      });
    return () => unsubscribe();
  }, [profileUid]);

  useEffect(() => {
    const unsubscribe = subscribeSupportMessages(
      clientId,
      (messages) => {
        setSupportMessages(messages);
      },
      () => setSupportError('No se pudieron cargar tus mensajes.')
    );
    return () => unsubscribe();
  }, [clientId]);

  useEffect(() => {
    const unread = supportMessages.filter((row) => row.senderRole === 'admin' && !row.clientRead).length;
    setClientUnreadCount(unread);
  }, [supportMessages]);

  useEffect(() => {
    if (!supportOpen) return;
    if (clientUnreadCount <= 0) return;
    void markMessagesReadByClient(clientId).catch(() => {
      setSupportError('No se pudo marcar como leído.');
    });
  }, [clientId, clientUnreadCount, supportOpen]);

  const report = overview?.report ?? null;
  const initialPosition = getInitialPositionFromOverview(overview);
  const showNewsTour = hasNewReportFeatures(clientId) && Boolean(report) && !initialPosition;
  const closeNewsTour = useCallback(() => setNewsTourOpen(false), []);
  // Las novedades salen una sola vez por cliente: se recuerda en este navegador y en su ficha de Firebase,
  // asi no se repiten aunque entre desde otro dispositivo.
  const markNewsTourSeenForClient = useCallback(() => {
    void import('./components/NewsTour')
      .then(({ TOUR_VERSION }) => saveNewsTourSeen(clientId, TOUR_VERSION))
      .catch((error) => console.warn('No se pudo guardar que las novedades ya se vieron', error));
  }, [clientId]);
  useEffect(() => {
    if (!showNewsTour) return undefined;
    let cancelled = false;
    void Promise.all([
      import('./components/NewsTour'),
      fetchNewsTourSeen(clientId).catch(() => null)
    ]).then(([{ hasSeenNewsTour, markNewsTourSeen, TOUR_VERSION }, seenInCloud]) => {
      if (cancelled) return;
      if (seenInCloud === TOUR_VERSION) {
        markNewsTourSeen();
        return;
      }
      if (hasSeenNewsTour()) {
        markNewsTourSeenForClient();
        return;
      }
      setNewsTourOpen(true);
    });
    return () => { cancelled = true; };
  }, [clientId, markNewsTourSeenForClient, showNewsTour]);
  const pendingCashMovements = useMemo(
    () => getPendingCashMovements(overview),
    [overview]
  );
  const clientName = useMemo(
    () => report?.clientName ?? overview?.clientName ?? CLIENTS.find((client) => client.id === clientId)?.name ?? clientId,
    [clientId, overview, report]
  );
  const headerName = useMemo(() => {
    if (clientName && !clientName.toLowerCase().startsWith('cliente ')) return clientName;

    const cleanLiveProfileName = liveProfileDisplayName?.trim();
    if (cleanLiveProfileName) return cleanLiveProfileName;

    const cleanDisplayName = displayName?.trim();
    if (cleanDisplayName) return cleanDisplayName;
    if (loginId) return `Cliente ${loginId}`;
    return clientName;
  }, [clientName, displayName, loginId, liveProfileDisplayName]);
  const clientReportData = useMemo(
    () => buildPublishedClientReport(overview, clientId, loginId),
    [clientId, loginId, overview]
  );
  const shouldUseModernReportPdf = Boolean(clientReportData);

  const sendClientSupportMessage = async () => {
    const cleanText = supportText.trim();
    if (!cleanText) return;
    setSupportBusy(true);
    setSupportError(null);
    try {
      await sendSupportMessage({
        clientId,
        clientName: headerName,
        clientEmail: loginId ? `${loginId}@cliente.local` : '',
        senderRole: 'client',
        senderName: headerName,
        text: cleanText
      });
      setSupportText('');
      trackClientUsage({ type: 'support_message', label: 'Mensaje enviado' });
    } catch (error) {
      console.error(error);
      setSupportError('No se pudo enviar tu mensaje.');
    } finally {
      setSupportBusy(false);
    }
  };
  const monthlyRaw =
    report?.monthlyStats.map((item) => ({
      month: item.month,
      profit: item.profit,
      retPct: item.profitPct / 100,
      endBalance: item.endBalance
    })) ?? overview?.monthly ?? [];
  const twrMonthlyRaw = overview?.twrMonthly ?? [];
  const monthly = useMemo(
    () =>
      monthlyRaw.filter(
        (item) =>
          Math.abs(item.profit) > 0.0001 ||
          Math.abs(item.retPct) > 0.0001 ||
          Math.abs(item.endBalance ?? 0) > 0.0001
      ),
    [monthlyRaw]
  );
  const twrMonthly = useMemo(
    () => twrMonthlyRaw.filter((item) => Math.abs(item.twr) > 0.0001 || monthly.some((month) => month.month === item.month)),
    [monthly, twrMonthlyRaw]
  );
  const latestProfitMonth = useMemo(
    () => [...monthly].reverse().find((item) => item.profit !== 0) ?? monthly[monthly.length - 1] ?? null,
    [monthly]
  );
  const twrYtd = report?.twrYtd ?? overview?.twrYtd ?? overview?.ytdReturnPct ?? 0;
  const monthEndBalance = useMemo(() => {
    const map = new Map<string, number>();
    if (report?.patrimonioEvolution?.length) {
      report.patrimonioEvolution.forEach((row) => {
        if (row.hasData && row.balance !== undefined) {
          map.set(row.month, row.balance);
        }
      });
      return map;
    }

    const orderedRows = [...(overview?.rows ?? [])].sort((a, b) => (a.iso < b.iso ? -1 : a.iso > b.iso ? 1 : 0));
    for (const row of orderedRows) {
      const month = row.iso.slice(0, 7);
      if (row.finalBalance !== null) {
        map.set(month, row.finalBalance);
      }
    }
    return map;
  }, [overview?.rows, report?.patrimonioEvolution]);
  const balanceSeries = useMemo(
    () =>
      monthly.map((item) => ({
        month: item.month,
        label: formatMonthLabel(item.month),
        value: monthEndBalance.get(item.month) ?? 0
      })),
    [monthEndBalance, monthly]
  );
  const twrSeries = useMemo(
    () => {
      if (report?.monthlyStats?.length) {
        return report.monthlyStats
          .filter((item) => item.hasData)
          .map((item) => ({
            month: item.month,
            label: formatMonthLabel(item.month),
            value: item.profitPct / 100
          }));
      }

      return monthly.map((item) => ({
        month: item.month,
        label: formatMonthLabel(item.month),
        value: twrMonthly.find((row) => row.month === item.month)?.twr ?? 0
      }));
    },
    [monthly, report?.monthlyStats, twrMonthly]
  );
  const twrCumulativeByMonth = useMemo(() => {
    const map = new Map<string, number>();
    let factor = 1;
    if (report?.monthlyStats?.length) {
      for (const item of report.monthlyStats.filter((row) => row.hasData)) {
        factor *= 1 + item.profitPct / 100;
        map.set(item.month, factor - 1);
      }
      return map;
    }
    for (const item of monthly) {
      const twr = twrMonthly.find((row) => row.month === item.month)?.twr ?? 0;
      factor *= 1 + twr;
      map.set(item.month, factor - 1);
    }
    return map;
  }, [monthly, report?.monthlyStats, twrMonthly]);
  const latestTwrMonth = useMemo(() => {
    if (report?.monthlyStats?.length) {
      const last = [...report.monthlyStats].reverse().find((item) => item.hasData) ?? null;
      return last ? { month: last.month, twr: last.profitPct / 100 } : null;
    }
    for (let i = monthly.length - 1; i >= 0; i -= 1) {
      const month = monthly[i];
      const twr = twrMonthly.find((row) => row.month === month.month)?.twr ?? 0;
      if (Math.abs(twr) > 0.0001) return { month: month.month, twr };
    }
    if (monthly.length === 0) return null;
    const last = monthly[monthly.length - 1];
    return { month: last.month, twr: twrMonthly.find((row) => row.month === last.month)?.twr ?? 0 };
  }, [monthly, report?.monthlyStats, twrMonthly]);
  const movementRows = useMemo(() => {
    if (report?.movements?.length) {
      return report.movements
        .map((row) => ({
          iso: row.iso,
          increment: row.type === 'increment' ? row.amount : 0,
          decrement: row.type === 'decrement' ? row.amount : 0,
          finalBalance: row.balance,
          incrementReturnPct: row.type === 'increment' ? row.returnPct : undefined
        }))
        .sort((a, b) => (a.iso < b.iso ? -1 : a.iso > b.iso ? 1 : 0));
    }

    return (overview?.rows ?? [])
      .filter((row) => (row.increment ?? 0) !== 0 || (row.decrement ?? 0) !== 0)
      .slice()
      .sort((a, b) => (a.iso < b.iso ? -1 : a.iso > b.iso ? 1 : 0));
  }, [overview?.rows, report?.movements]);
  const incrementDetailRows = useMemo(
    () => movementRows.filter((row) => (row.increment ?? 0) > 0).slice(-24).reverse(),
    [movementRows]
  );
  const decrementDetailRows = useMemo(
    () => movementRows.filter((row) => (row.decrement ?? 0) > 0).slice(-24).reverse(),
    [movementRows]
  );
  const profitDetailRows = useMemo(
    () =>
      monthly
        .map((item) => ({ month: item.month, profit: item.profit }))
        .slice()
        .reverse(),
    [monthly]
  );

  const showKpiHint = (event: React.MouseEvent<HTMLElement>, text: string) => {
    setKpiHint({ text, x: event.clientX + 12, y: event.clientY + 12 });
  };
  const moveKpiHint = (event: React.MouseEvent<HTMLElement>) => {
    setKpiHint((prev) => (prev ? { ...prev, x: event.clientX + 12, y: event.clientY + 12 } : prev));
  };

  const trackClientPdfDownload = (details: {
    reportClientId: string;
    reportLabel: string;
    periodStart: string;
    periodEnd: string;
    filename: string;
    reportUpdatedAt: number;
  }) => {
    trackClientUsage({
      type: 'report_download',
      label: details.filename,
      metadata: { periodStart: details.periodStart, periodEnd: details.periodEnd }
    });
    void recordReportDownload({
      loginId: loginId ?? clientId,
      clientId,
      ...details
    }).catch((trackError) => {
      console.error('No se pudo registrar la descarga del informe', trackError);
    });
  };

  const logoutClientPortal = async () => {
    const tracker = activityTrackerRef.current;
    activityTrackerRef.current = null;
    if (tracker) await tracker.end('manual_logout');
    await onLogout();
  };

  const acceptLegalNotice = async () => {
    if (!profileUid || legalNoticeBusy) return;
    setLegalNoticeBusy(true);
    setLegalNoticeError(null);
    try {
      await acknowledgeClientLegalNotice(profileUid, clientId);
      setLegalNoticeRequired(false);
      setLegalNoticeOpen(false);
      void activityTrackerRef.current?.record({
        category: 'security',
        type: 'legal_notice_acknowledged',
        label: CLIENT_LEGAL_NOTICE_VERSION
      });
    } catch (noticeError) {
      console.error('No se pudo guardar la confirmación del aviso legal', noticeError);
      setLegalNoticeError('No se pudo guardar la confirmación. Comprueba la conexión e inténtalo de nuevo.');
    } finally {
      setLegalNoticeBusy(false);
    }
  };

  const downloadClientPdf = async () => {
    if (!overview) return;
    try {
      setPdfBusy(true);
      const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
        import('jspdf'),
        import('jspdf-autotable')
      ]);
      const doc = new jsPDF({ unit: 'pt', format: 'a4' });
      const now = new Date();
      const safeName = (loginId ?? clientId).replace(/[^a-zA-Z0-9-_]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'cliente';

      const brand = {
        teal: [15, 109, 122] as [number, number, number],
        gold: [242, 196, 95] as [number, number, number],
        ink: [17, 26, 39] as [number, number, number],
        text: [31, 29, 27] as [number, number, number],
        muted: [95, 90, 82] as [number, number, number],
        border: [215, 210, 200] as [number, number, number],
        soft: [250, 249, 247] as [number, number, number],
        green: [15, 141, 82] as [number, number, number],
        red: [180, 35, 24] as [number, number, number]
      };

      const pageWidth = doc.internal.pageSize.getWidth();
      const pageHeight = doc.internal.pageSize.getHeight();
      const marginX = 40;
      const space = { xs: 6, s: 10, m: 16, l: 24, xl: 32 };
      const headerH = 78;
      const contentTop = headerH + 26;

      const drawHeader = () => {
        doc.setFillColor(brand.teal[0], brand.teal[1], brand.teal[2]);
        doc.rect(0, 0, pageWidth, headerH, 'F');
        doc.setFillColor(brand.gold[0], brand.gold[1], brand.gold[2]);
        doc.rect(0, headerH - 4, pageWidth, 4, 'F');

        // Simple brand mark
        doc.setFillColor(brand.gold[0], brand.gold[1], brand.gold[2]);
        doc.circle(marginX + 14, 30, 10, 'F');
        doc.setDrawColor(255, 255, 255);
        doc.setLineWidth(1.6);
        doc.line(marginX + 8, 30, marginX + 20, 30);
        doc.setLineWidth(1);

        doc.setTextColor(255, 255, 255);
        doc.setFontSize(10);
        doc.text('Portfolio Manager', marginX + 34, 22);
        doc.setFontSize(18);
        doc.text('Informe de inversión', marginX + 34, 46);

        doc.setFontSize(9);
        doc.text(`Emitido: ${now.toLocaleString('es-ES')}`, pageWidth - marginX, 22, { align: 'right' });
        if (loginId) {
          doc.text(`Usuario: ${loginId}`, pageWidth - marginX, 38, { align: 'right' });
        }
      };

      const drawLineChartPanel = ({
        title,
        data,
        startY,
        color,
        valueFormatter,
        clampZero = false
      }: {
        title: string;
        data: Array<{ label: string; value: number }>;
        startY: number;
        color: [number, number, number];
        valueFormatter: (value: number) => string;
        clampZero?: boolean;
      }) => {
        const panelX = marginX;
        const panelY = startY;
        const panelW = pageWidth - marginX * 2;
        const panelH = 252;
        const plotX = panelX + 56;
        const plotY = panelY + 40;
        const plotW = panelW - 72;
        const plotH = panelH - 92;

        doc.setDrawColor(brand.border[0], brand.border[1], brand.border[2]);
        doc.setFillColor(255, 255, 255);
        doc.roundedRect(panelX, panelY, panelW, panelH, 14, 14, 'FD');

        doc.setFontSize(12);
        doc.setTextColor(brand.ink[0], brand.ink[1], brand.ink[2]);
        doc.text(title, panelX + 16, panelY + 24);

        if (!data.length) {
          doc.setFontSize(10);
          doc.setTextColor(brand.muted[0], brand.muted[1], brand.muted[2]);
          doc.text('Sin datos disponibles.', panelX + 16, panelY + 50);
          return panelY + panelH + 14;
        }

        const values = data.map((item) => item.value);
        const axis = buildNiceAxisTicks(Math.min(...values), Math.max(...values), 5, clampZero);
        const range = Math.max(0.000001, axis.max - axis.min);

        axis.ticks.forEach((tickValue) => {
          const y = plotY + plotH - ((tickValue - axis.min) / range) * plotH;
          doc.setDrawColor(231, 227, 218);
          doc.line(plotX, y, plotX + plotW, y);
          doc.setFontSize(8);
          doc.setTextColor(brand.muted[0], brand.muted[1], brand.muted[2]);
          doc.text(valueFormatter(tickValue), plotX - 8, y + 3, { align: 'right' });
        });

        doc.setDrawColor(198, 193, 183);
        doc.line(plotX, plotY, plotX, plotY + plotH);
        doc.line(plotX, plotY + plotH, plotX + plotW, plotY + plotH);

        const dataCount = data.length;
        const xStep = dataCount > 1 ? plotW / (dataCount - 1) : 0;
        const coords = data.map((item, idx) => {
          const x = dataCount > 1 ? plotX + idx * xStep : plotX + plotW / 2;
          const y = plotY + plotH - ((item.value - axis.min) / range) * plotH;
          return { x, y, ...item };
        });

        doc.setDrawColor(color[0], color[1], color[2]);
        doc.setLineWidth(2.2);
        for (let i = 1; i < coords.length; i += 1) {
          doc.line(coords[i - 1].x, coords[i - 1].y, coords[i].x, coords[i].y);
        }
        doc.setLineWidth(1);
        doc.setFillColor(color[0], color[1], color[2]);
        coords.forEach((point) => {
          doc.circle(point.x, point.y, 2.6, 'F');
        });
        coords.forEach((point, idx) => {
          const label = valueFormatter(point.value);
          doc.setFontSize(7.5);
          const textWidth = doc.getTextWidth(label);
          const labelHeight = 12;
          const labelX = Math.max(plotX + textWidth / 2 + 4, Math.min(point.x, plotX + plotW - textWidth / 2 - 4));
          const verticalOffset = idx % 2 === 0 ? -16 : 18;
          const labelY = Math.max(plotY + 10, Math.min(point.y + verticalOffset, plotY + plotH - 10));
          doc.setFillColor(255, 255, 255);
          doc.setDrawColor(214, 222, 232);
          doc.roundedRect(labelX - textWidth / 2 - 3, labelY - 8, textWidth + 6, labelHeight, 4, 4, 'FD');
          doc.setTextColor(brand.text[0], brand.text[1], brand.text[2]);
          doc.text(label, labelX, labelY, { align: 'center' });
        });

        const labelStep = Math.max(1, Math.ceil(dataCount / 6));
        doc.setFontSize(8);
        doc.setTextColor(brand.muted[0], brand.muted[1], brand.muted[2]);
        coords.forEach((point, idx) => {
          if (idx % labelStep !== 0 && idx !== coords.length - 1) return;
          doc.text(point.label, point.x, plotY + plotH + 16, { align: 'center' });
        });

        const last = coords[coords.length - 1];
        doc.setFontSize(9);
        doc.setTextColor(brand.text[0], brand.text[1], brand.text[2]);
        doc.text(`Último dato: ${valueFormatter(last.value)}`, panelX + 16, panelY + panelH - 18);
        return panelY + panelH + 14;
      };

      const drawTwrBarChartPanel = ({
        title,
        data,
        startY
      }: {
        title: string;
        data: Array<{ label: string; value: number }>;
        startY: number;
      }) => {
        const panelX = marginX;
        const panelY = startY;
        const panelW = pageWidth - marginX * 2;
        const panelH = 252;
        const plotX = panelX + 56;
        const plotY = panelY + 40;
        const plotW = panelW - 72;
        const plotH = panelH - 92;

        doc.setDrawColor(brand.border[0], brand.border[1], brand.border[2]);
        doc.setFillColor(255, 255, 255);
        doc.roundedRect(panelX, panelY, panelW, panelH, 14, 14, 'FD');

        doc.setFontSize(12);
        doc.setTextColor(brand.ink[0], brand.ink[1], brand.ink[2]);
        doc.text(title, panelX + 16, panelY + 24);

        if (!data.length) {
          doc.setFontSize(10);
          doc.setTextColor(brand.muted[0], brand.muted[1], brand.muted[2]);
          doc.text('Sin datos disponibles.', panelX + 16, panelY + 50);
          return panelY + panelH + 14;
        }

        const axis = buildNiceAxisTicks(
          Math.min(...data.map((item) => item.value)),
          Math.max(...data.map((item) => item.value)),
          5,
          true
        );
        const yMin = axis.min;
        const yMax = axis.max;
        const yRange = yMax - yMin;
        const getY = (value: number) => plotY + (1 - (value - yMin) / yRange) * plotH;
        const zeroY = getY(0);

        axis.ticks.forEach((tick) => {
          const y = getY(tick);
          doc.setDrawColor(tick === 0 ? 170 : 231, tick === 0 ? 164 : 227, tick === 0 ? 152 : 218);
          doc.line(plotX, y, plotX + plotW, y);
          doc.setFontSize(8);
          doc.setTextColor(brand.muted[0], brand.muted[1], brand.muted[2]);
          doc.text(formatPctRounded(tick), plotX - 8, y + 3, { align: 'right' });
        });

        doc.setDrawColor(198, 193, 183);
        doc.line(plotX, plotY, plotX, plotY + plotH);
        doc.line(plotX, plotY + plotH, plotX + plotW, plotY + plotH);

        const count = data.length;
        const xStep = plotW / Math.max(1, count);
        const barW = Math.min(28, Math.max(10, xStep * 0.62));

        const labelStep = Math.max(1, Math.ceil(count / 6));
        data.forEach((item, idx) => {
          const centerX = plotX + xStep * idx + xStep / 2;
          const valueY = getY(item.value);
          const topY = Math.min(valueY, zeroY);
          const bottomY = Math.max(valueY, zeroY);
          const height = Math.max(2, bottomY - topY);
          const isPositive = item.value >= 0;
          const fill = isPositive ? brand.green : brand.red;

          doc.setFillColor(fill[0], fill[1], fill[2]);
          doc.roundedRect(centerX - barW / 2, topY, barW, height, 6, 6, 'F');

          const shouldShowValue = xStep >= 22 || idx % labelStep === 0 || idx === count - 1;
          if (shouldShowValue) {
            const valueLabel = formatPct(item.value);
            doc.setFontSize(7);
            const textWidth = doc.getTextWidth(valueLabel);
            const labelY = isPositive
              ? Math.max(plotY + 9, topY - 5)
              : Math.min(plotY + plotH - 3, bottomY + 11);
            const labelX = Math.max(plotX + textWidth / 2 + 3, Math.min(centerX, plotX + plotW - textWidth / 2 - 3));
            doc.setFillColor(255, 255, 255);
            doc.setDrawColor(226, 232, 240);
            doc.roundedRect(labelX - textWidth / 2 - 2, labelY - 7, textWidth + 4, 10, 3, 3, 'FD');
            doc.setTextColor(fill[0], fill[1], fill[2]);
            doc.text(valueLabel, labelX, labelY, { align: 'center' });
          }

          if (idx % labelStep === 0 || idx === count - 1) {
            doc.setFontSize(8);
            doc.setTextColor(brand.muted[0], brand.muted[1], brand.muted[2]);
            doc.text(item.label, centerX, plotY + plotH + 16, { align: 'center' });
          }
        });

        doc.setFontSize(9);
        doc.setTextColor(brand.text[0], brand.text[1], brand.text[2]);
        const last = data[data.length - 1];
        doc.text(`Último dato: ${formatPct(last?.value ?? 0)}`, panelX + 16, panelY + panelH - 18);
        return panelY + panelH + 14;
      };

      const tableMargin = { top: contentTop, left: marginX, right: marginX, bottom: 46 };
      const didDrawPage = () => {
        drawHeader();
      };
      const lastTableY = () => {
        const lastAutoTable = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable;
        return lastAutoTable?.finalY ?? contentTop;
      };

      drawHeader();

      const ensureRoom = (y: number, minRoom: number) => {
        const bottomLimit = pageHeight - tableMargin.bottom;
        if (y + minRoom <= bottomLimit) return y;
        doc.addPage();
        drawHeader();
        return contentTop;
      };

      const drawSectionTitle = (title: string, y: number) => {
        doc.setFontSize(12);
        doc.setTextColor(brand.ink[0], brand.ink[1], brand.ink[2]);
        doc.text(title, marginX, y);
        doc.setDrawColor(brand.border[0], brand.border[1], brand.border[2]);
        doc.setLineWidth(0.8);
        doc.line(marginX, y + 6, pageWidth - marginX, y + 6);
        doc.setLineWidth(1);
        return y + space.m;
      };
      const estimateTableHeight = (rowCount: number, rowHeight: number) => {
        const safeRows = Math.max(1, rowCount);
        return 18 + safeRows * rowHeight + 12;
      };
      const drawKpiCards = (startY: number, items: Array<{ label: string; value: string }>) => {
        const columns = 2;
        const gapX = 12;
        const gapY = 12;
        const cardW = (pageWidth - marginX * 2 - gapX) / columns;
        const cardH = 64;
        const rows = Math.ceil(items.length / columns);

        items.forEach((item, idx) => {
          const col = idx % columns;
          const row = Math.floor(idx / columns);
          const x = marginX + col * (cardW + gapX);
          const y = startY + row * (cardH + gapY);
          const fill = idx % 2 === 0 ? [255, 255, 255] : brand.soft;

          doc.setDrawColor(brand.border[0], brand.border[1], brand.border[2]);
          doc.setFillColor(fill[0], fill[1], fill[2]);
          doc.roundedRect(x, y, cardW, cardH, 10, 10, 'FD');

          doc.setFillColor(brand.teal[0], brand.teal[1], brand.teal[2]);
          doc.roundedRect(x + 10, y + 10, 24, 4, 2, 2, 'F');

          doc.setFontSize(8.5);
          doc.setTextColor(brand.muted[0], brand.muted[1], brand.muted[2]);
          doc.text(item.label, x + 10, y + 28);

          doc.setFontSize(11);
          doc.setTextColor(brand.text[0], brand.text[1], brand.text[2]);
          const valueLines = doc.splitTextToSize(item.value, cardW - 20).slice(0, 2);
          doc.text(valueLines, x + 10, y + 46);
        });

        return startY + rows * cardH + Math.max(0, rows - 1) * gapY;
      };

      let cursorY = contentTop;
      const latestProfitLabel = latestProfitMonth ? `${formatMonth(latestProfitMonth.month)}: ${formatEuro(latestProfitMonth.profit)}` : '-';
      const latestTwrLabel = latestTwrMonth ? `${formatMonth(latestTwrMonth.month)}: ${formatPct(latestTwrMonth.twr)}` : '-';
      const kpis = [
        { label: 'Saldo actual', value: formatEuro(report?.saldo ?? overview.currentBalance ?? 0) },
        { label: 'Beneficio acumulado', value: formatEuro(report?.beneficioTotal ?? overview.cumulativeProfit ?? 0) },
        { label: 'Capital aportado', value: formatEuro(report?.incrementos ?? overview.totalIncrements ?? 0) },
        { label: 'Capital retirado', value: formatEuro(report?.decrementos ?? overview.totalDecrements ?? 0) },
        { label: 'Beneficio último mes', value: latestProfitLabel },
        { label: 'TWR último mes', value: latestTwrLabel },
        { label: 'TWR acumulado anual (YTD)', value: formatPct(twrYtd) }
      ];

      const maxSummaryRoom = pageHeight - tableMargin.bottom - contentTop - 20;
      const kpiRowsCount = Math.ceil(kpis.length / 2);
      const kpiEstimatedHeight = kpiRowsCount * 64 + Math.max(0, kpiRowsCount - 1) * 12 + 20;
      const monthlyEstimatedHeight = estimateTableHeight(monthly.length, 18) + 34;
      const contributionBreakdowns = clientReportData?.contributionBreakdowns ?? [];
      const movementsEstimatedHeight = estimateTableHeight(movementRows.length, 17) + 34;
      const summaryEstimate = kpiEstimatedHeight + monthlyEstimatedHeight + movementsEstimatedHeight + 56;

      cursorY = ensureRoom(cursorY, Math.min(summaryEstimate, maxSummaryRoom));
      cursorY = drawSectionTitle('KPIs', cursorY);
      cursorY = drawKpiCards(cursorY + space.xs, kpis) + space.l;

      cursorY = ensureRoom(cursorY, Math.min(monthlyEstimatedHeight, maxSummaryRoom));
      cursorY = drawSectionTitle('Detalle mensual', cursorY);

      autoTable(doc, {
        startY: cursorY + space.xs,
        margin: tableMargin,
        didDrawPage,
        pageBreak: 'avoid',
        head: [['Mes', 'Saldo', 'Beneficio', 'TWR mensual', 'TWR acumulado']],
        body: monthly.map((item) => {
          const twr = item.retPct ?? twrMonthly.find((row) => row.month === item.month)?.twr ?? 0;
          const twrCumulative = twrCumulativeByMonth.get(item.month) ?? 0;
          const monthBalance = monthEndBalance.get(item.month) ?? 0;
          return [
            formatMonth(item.month),
            formatEuro(monthBalance),
            formatEuro(item.profit),
            formatPct(twr),
            formatPct(twrCumulative)
          ];
        }),
        theme: 'grid',
        styles: {
          fontSize: 9,
          cellPadding: 6,
          textColor: brand.text,
          lineColor: brand.border,
          lineWidth: 0.6
        },
        headStyles: {
          fillColor: brand.teal,
          textColor: 255,
          fontStyle: 'bold'
        },
        alternateRowStyles: { fillColor: brand.soft },
        columnStyles: {
          1: { halign: 'right' },
          2: { halign: 'right' },
          3: { halign: 'right' },
          4: { halign: 'right' }
        }
      });

      cursorY = lastTableY() + space.l;
      if (contributionBreakdowns.length > 0) {
        const latestVisibleMonthKey = latestTwrMonth?.month ? reportMonthToKey(latestTwrMonth.month) : '';
        const latestVisibleReturn = report?.rentabilidadUltimoMes !== undefined
          ? report.rentabilidadUltimoMes / 100
          : overview?.latestReturnMonth?.retPct;
        const getVisibleContributionReturn = (monthValue: string, fallback: number) => {
          const monthKey = reportMonthToKey(monthValue);
          if (monthKey === latestVisibleMonthKey && latestVisibleReturn !== undefined && Number.isFinite(latestVisibleReturn)) {
            return latestVisibleReturn;
          }
          const monthlyRow = monthly.find((item) => reportMonthToKey(item.month) === monthKey);
          return monthlyRow?.retPct ?? fallback;
        };

        cursorY = ensureRoom(cursorY, 120);
        cursorY = drawSectionTitle('Detalle de meses con aportaciones', cursorY);

        contributionBreakdowns.forEach((breakdown) => {
          const visibleInitialReturn = getVisibleContributionReturn(breakdown.month, breakdown.initialReturnPct);
          const visibleInitialProfit = breakdown.initialCapital * visibleInitialReturn;
          const explainedTotalProfit = visibleInitialProfit + breakdown.contributions.reduce((sum, contribution) => sum + contribution.profit, 0);
          cursorY = ensureRoom(cursorY, estimateTableHeight(breakdown.contributions.length + 2, 18) + 36);
          doc.setFontSize(10);
          doc.setTextColor(brand.ink[0], brand.ink[1], brand.ink[2]);
          doc.text(`${breakdown.month} · resultado explicado: ${formatEuro(explainedTotalProfit)}`, marginX, cursorY);

          autoTable(doc, {
            startY: cursorY + space.xs,
            margin: tableMargin,
            didDrawPage,
            pageBreak: 'avoid',
            head: [['Concepto', 'Capital', 'Rentabilidad', 'Beneficio']],
            body: [
              [
                'Capital inicial del mes',
                { content: formatEuro(breakdown.initialCapital), styles: { halign: 'right' } },
                { content: formatPct(visibleInitialReturn), styles: { halign: 'right' } },
                { content: formatEuro(visibleInitialProfit), styles: { halign: 'right' } }
              ],
              ...breakdown.contributions.map((contribution) => [
                `Aportación ${formatDay(contribution.iso)}`,
                { content: formatEuro(contribution.amount), styles: { halign: 'right' } },
                { content: formatPct(contribution.returnPct), styles: { halign: 'right' } },
                { content: formatEuro(contribution.profit), styles: { halign: 'right' } }
              ]),
              [
                { content: 'Resultado explicado', styles: { fontStyle: 'bold' } },
                { content: '-', styles: { halign: 'right' } },
                { content: '-', styles: { halign: 'right' } },
                { content: formatEuro(explainedTotalProfit), styles: { halign: 'right', fontStyle: 'bold' } }
              ]
            ] as any,
            theme: 'grid',
            styles: {
              fontSize: 8.5,
              cellPadding: 6,
              textColor: brand.text,
              lineColor: brand.border,
              lineWidth: 0.6
            },
            headStyles: {
              fillColor: brand.teal,
              textColor: 255,
              fontStyle: 'bold'
            },
            alternateRowStyles: { fillColor: brand.soft },
            columnStyles: {
              1: { halign: 'right' },
              2: { halign: 'right' },
              3: { halign: 'right' }
            }
          });

          cursorY = lastTableY() + space.m;
        });
      }

      cursorY = ensureRoom(cursorY, Math.min(movementsEstimatedHeight, maxSummaryRoom));
      cursorY = drawSectionTitle('Ingresos y retiradas', cursorY);
      let runningNetCapital = 0;
      const movementCapitalRows = movementRows.map((row) => {
        runningNetCapital += (row.increment ?? 0) - (row.decrement ?? 0);
        return { ...row, netCapital: runningNetCapital };
      });

      autoTable(doc, {
        startY: cursorY + space.xs,
        margin: tableMargin,
        didDrawPage,
        pageBreak: 'avoid',
        head: [['Fecha', 'Ingreso', 'Retiro', 'Capital aportado']],
        body: movementCapitalRows.map((row) => [
          { content: new Date(row.iso).toLocaleDateString('es-ES') },
          row.increment
            ? { content: formatEuro(row.increment), styles: { textColor: brand.green, fontStyle: 'bold', halign: 'right' } }
            : { content: '-', styles: { textColor: brand.muted, halign: 'right' } },
          row.decrement
            ? { content: formatEuro(row.decrement), styles: { textColor: brand.red, fontStyle: 'bold', halign: 'right' } }
            : { content: '-', styles: { textColor: brand.muted, halign: 'right' } },
          { content: formatEuro(row.netCapital), styles: { halign: 'right' } }
        ]),
        theme: 'grid',
        styles: {
          fontSize: 8.5,
          cellPadding: 6,
          textColor: brand.text,
          lineColor: brand.border,
          lineWidth: 0.6
        },
        headStyles: {
          fillColor: brand.ink,
          textColor: 255,
          fontStyle: 'bold'
        },
        alternateRowStyles: { fillColor: brand.soft },
        columnStyles: {
          1: { halign: 'right' },
          2: { halign: 'right' },
          3: { halign: 'right' }
        }
      });

      // Charts + data (after tables)
      doc.addPage();
      drawHeader();
      const balanceChartEndY = drawLineChartPanel({
        title: 'Gráfico - Evolución del saldo mensual',
        data: balanceSeries,
        startY: contentTop + space.xs,
        color: brand.teal,
        valueFormatter: formatEuro
      });
      autoTable(doc, {
        startY: balanceChartEndY + space.s,
        margin: tableMargin,
        didDrawPage,
        head: [['Fecha', 'Saldo']],
        body: balanceSeries.map((row) => [formatMonth(row.month), formatEuro(row.value)]),
        theme: 'grid',
        styles: { fontSize: 9, cellPadding: 6, textColor: brand.text, lineColor: brand.border, lineWidth: 0.6 },
        headStyles: { fillColor: brand.teal, textColor: 255, fontStyle: 'bold' },
        alternateRowStyles: { fillColor: brand.soft },
        columnStyles: { 1: { halign: 'right' } }
      });

      doc.addPage();
      drawHeader();
      const twrChartEndY = drawTwrBarChartPanel({
        title: 'Gráfico - Rentabilidad mensual (TWR)',
        data: twrSeries,
        startY: contentTop + space.xs
      });
      autoTable(doc, {
        startY: twrChartEndY + space.s,
        margin: tableMargin,
        didDrawPage,
        head: [['Mes', 'TWR mensual']],
        body: twrSeries.map((row) => [row.label, formatPct(row.value)]),
        theme: 'grid',
        styles: { fontSize: 9, cellPadding: 6, textColor: brand.text, lineColor: brand.border, lineWidth: 0.6 },
        headStyles: { fillColor: brand.ink, textColor: 255, fontStyle: 'bold' },
        alternateRowStyles: { fillColor: brand.soft },
        columnStyles: { 1: { halign: 'right' } }
      });

      // Footer with pagination
      const totalPages = doc.getNumberOfPages();
      for (let page = 1; page <= totalPages; page += 1) {
        doc.setPage(page);
        doc.setFontSize(9);
        doc.setTextColor(brand.muted[0], brand.muted[1], brand.muted[2]);
        doc.text(`Página ${page} / ${totalPages}`, pageWidth - marginX, pageHeight - 18, { align: 'right' });
      }

      const filename = `portfolio-${safeName}-${now.toISOString().slice(0, 10)}.pdf`;
      doc.save(filename);
      const reportMonths = monthly.map((item) => item.month).filter(Boolean).sort();
      trackClientPdfDownload({
        reportClientId: clientId,
        reportLabel: loginId ?? clientId,
        periodStart: reportMonths[0] ?? 'todo',
        periodEnd: reportMonths[reportMonths.length - 1] ?? 'todo',
        filename,
        reportUpdatedAt: overview.updatedAt ?? Date.now()
      });
    } catch (pdfError) {
      console.error(pdfError);
      setError('No se pudo generar el PDF.');
    } finally {
      setPdfBusy(false);
    }
  };

  // demo1 con el diseño Luz: mismos botones, ventanas y contenido, en su propio marco. Para los demas clientes demoDesign es siempre 'actual' y no entra aqui.
  if (demoDesign !== 'actual') {
    return (
      <LangProvider lang={lang}>
        <React.Suspense fallback={null}>
          <LuzShell
            lang={lang}
            loginId={loginId}
            unreadCount={clientUnreadCount}
            onToggleMessages={() => {
              setSupportOpen((prev) => {
                trackClientUsage({ type: prev ? 'support_close' : 'support_open', label: 'Mensajes' });
                return !prev;
              });
            }}
            pdf={{
              disabled: !overview || Boolean(initialPosition) || (!shouldUseModernReportPdf && pdfBusy),
              busy: !shouldUseModernReportPdf && pdfBusy,
              title: initialPosition ? t('El PDF estará disponible después del primer cierre mensual.') : undefined,
              onDownload: () => {
                trackClientUsage({ type: 'report_download_request', label: 'Descargar PDF' });
                if (shouldUseModernReportPdf) {
                  setReportDownloadSignal((value) => value + 1);
                  return;
                }
                void downloadClientPdf();
              }
            }}
            news={{
              show: showNewsTour,
              onOpen: () => {
                setNewsTourOpen(true);
                trackClientUsage({ type: 'news_tour', label: 'Ver novedades' });
              }
            }}
            fiscal={{
              show: hasNewReportFeatures(clientId) && Boolean(report),
              open: fiscalOpen && Boolean(report),
              onOpen: () => {
                setFiscalOpen(true);
                trackClientUsage({ type: 'fiscal_open', label: 'Información fiscal' });
                void import('./services/commissionCloud').then(({ fetchClientCommissions }) => fetchClientCommissions(clientId)).then(setFiscalCommissions);
              },
              onClose: () => setFiscalOpen(false),
              panel: report ? (
                <AnnualReturnsPanel
                  source={report}
                  special={hasSpecialInvestments(clientId) ? sanitizeClientSpecialInvestments(overview?.specialInvestments) : []}
                  commissions={fiscalCommissions}
                  holderName={headerName}
                  clientCode={loginId ?? clientId}
                  clientId={clientId}
                  onDownloaded={(details) => trackClientUsage({ type: 'annual_returns_download', label: details.filename, metadata: { year: details.year, mode: details.mode, method: details.method } })}
                />
              ) : null
            }}
            languageSwitch={languageEnabled ? <LanguageSwitch onSave={clientLanguage.save} onUseOnce={clientLanguage.useOnce} /> : null}
            showFullscreen={hasNewReportFeatures(clientId)}
            onLogout={() => {
              void logoutClientPortal();
            }}
            kpiHint={kpiHint}
            textSize={{
              level: textSize.level,
              onChange: (level) => {
                textSize.setLevel(level);
                trackClientUsage({ type: 'text_size', label: level });
              },
              zoomStyle: textSize.zoomStyle
            }}
            status={{ error, loaded, hasOverview: Boolean(overview) }}
            newsTour={newsTourOpen && showNewsTour ? (
              <React.Suspense fallback={null}>
                <NewsTour onClose={closeNewsTour} onEvent={trackClientUsage} onShown={markNewsTourSeenForClient} />
              </React.Suspense>
            ) : null}
            support={{
              open: supportOpen,
              messages: supportMessages,
              text: supportText,
              setText: setSupportText,
              busy: supportBusy,
              error: supportError,
              onSend: () => {
                void sendClientSupportMessage();
              }
            }}
            content={initialPosition ? (
              <InitialClientPositionView
                clientCode={loginId ?? clientId}
                position={initialPosition}
              />
            ) : clientReportData ? (
              <ReportView
                reportData={clientReportData}
                downloadSignal={reportDownloadSignal}
                generalReferenceMonthly={overview?.generalReferenceMonthly}
                pendingCashMovements={pendingCashMovements}
                specialInvestments={hasSpecialInvestments(clientId) ? sanitizeClientSpecialInvestments(overview?.specialInvestments) : []}
                onDownloaded={trackClientPdfDownload}
                analyticsEnabled={analyticsReady}
                onAnalyticsEvent={trackClientUsage}
              />
            ) : null}
            onOpenLegal={() => setLegalNoticeOpen(true)}
            legalNotice={legalNoticeLoaded && legalNoticeOpen ? (
              <LegalPrivacyNotice
                required={legalNoticeRequired}
                busy={legalNoticeBusy}
                error={legalNoticeError}
                onAccept={() => { void acceptLegalNotice(); }}
                onClose={legalNoticeRequired ? undefined : () => setLegalNoticeOpen(false)}
              />
            ) : null}
            languageGate={clientLanguage.needsChoice ? <LanguageGate onChoose={clientLanguage.save} /> : null}
          />
        </React.Suspense>
      </LangProvider>
    );
  }

  return (
    <LangProvider lang={lang}>
    <main
      className="client-portal-page"
      style={{
        minHeight: '100vh',
        padding: '24px 16px',
        maxWidth: 980,
        margin: '0 auto',
        background: `radial-gradient(circle at top right, rgba(15,109,122,0.12), transparent 40%), ${palette.bg}`,
        color: palette.text
      }}
    >
      {clientId === DEMO_CLIENT_ID && lang === 'es' ? (
        <React.Suspense fallback={null}><DesignSwitch value={demoDesign} /></React.Suspense>
      ) : null}
      <header
        className="client-portal-toolbar"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
          marginBottom: 20,
          border: `1px solid ${palette.border}`,
          background: palette.card,
          borderRadius: 14,
          padding: '12px 14px',
          ...textSize.zoomStyle
        }}
      >
        <div className="client-portal-toolbar-title">
          <h1 style={{ margin: 0, color: palette.text }}>{t('Área Cliente')}</h1>
        </div>
        <div className="client-portal-toolbar-actions" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span className="client-portal-user" style={{ fontSize: 13, color: palette.muted }}>{loginId ? t('Usuario {usuario}', { usuario: loginId }) : ''}</span>
          <button
            type="button"
            className="client-portal-action"
            onClick={() => {
              setSupportOpen((prev) => {
                trackClientUsage({ type: prev ? 'support_close' : 'support_open', label: 'Mensajes' });
                return !prev;
              });
            }}
            style={{
              padding: '8px 12px',
              borderRadius: 10,
              border: `1px solid ${palette.border}`,
              background: '#ffffff',
              color: palette.text,
              fontWeight: 600,
              cursor: 'pointer',
              position: 'relative'
            }}
          >
            {t('Mensajes')}
            {clientUnreadCount > 0 ? (
              <span style={{
                marginLeft: 8,
                background: '#b42318',
                color: '#fff',
                borderRadius: 999,
                padding: '1px 7px',
                fontSize: 11,
                fontWeight: 700
              }}>
                {clientUnreadCount}
              </span>
            ) : null}
          </button>
          <button
            type="button"
            className="client-portal-action"
            onClick={() => {
              trackClientUsage({ type: 'report_download_request', label: 'Descargar PDF' });
              if (shouldUseModernReportPdf) {
                setReportDownloadSignal((value) => value + 1);
                return;
              }
              void downloadClientPdf();
            }}
            disabled={!overview || Boolean(initialPosition) || (!shouldUseModernReportPdf && pdfBusy)}
            title={initialPosition ? t('El PDF estará disponible después del primer cierre mensual.') : undefined}
            style={{
              padding: '8px 12px',
              borderRadius: 10,
              border: `1px solid ${palette.border}`,
              background: '#ffffff',
              color: palette.text,
              fontWeight: 600,
              cursor: 'pointer',
              opacity: !overview || initialPosition || (!shouldUseModernReportPdf && pdfBusy) ? 0.7 : 1
            }}
          >
            {!shouldUseModernReportPdf && pdfBusy ? t('Generando PDF...') : t('Descargar PDF')}
          </button>
          {showNewsTour ? (
            <button
              type="button"
              className="client-portal-action"
              onClick={() => {
                setNewsTourOpen(true);
                trackClientUsage({ type: 'news_tour', label: 'Ver novedades' });
              }}
              style={{
                padding: '8px 12px',
                borderRadius: 10,
                border: '1px solid #f59e0b',
                background: '#fff7e6',
                color: '#92400e',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              {t('Novedades')}
            </button>
          ) : null}
          {hasNewReportFeatures(clientId) && report ? (
            <button
              type="button"
              className="client-portal-action"
              data-tour="fiscal"
              onClick={() => {
                setFiscalOpen(true);
                trackClientUsage({ type: 'fiscal_open', label: 'Información fiscal' });
                void import('./services/commissionCloud').then(({ fetchClientCommissions }) => fetchClientCommissions(clientId)).then(setFiscalCommissions);
              }}
              style={{
                padding: '8px 12px',
                borderRadius: 10,
                border: `1px solid ${palette.border}`,
                background: '#ffffff',
                color: palette.text,
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              {t('Información fiscal')}
            </button>
          ) : null}
          {languageEnabled ? (
            <LanguageSwitch onSave={clientLanguage.save} onUseOnce={clientLanguage.useOnce} />
          ) : null}
          {hasNewReportFeatures(clientId) ? (
            <FullscreenButton
              className="client-portal-action"
              style={{ padding: '8px 12px', borderRadius: 10, border: `1px solid ${palette.border}`, background: '#ffffff', color: palette.text, fontWeight: 600 }}
            />
          ) : null}
          <button
            type="button"
            className="client-portal-action client-portal-logout"
            onClick={() => {
              void logoutClientPortal();
            }}
            style={{
              padding: '8px 12px',
              borderRadius: 10,
              border: 0,
              background: palette.accent,
              color: palette.accentText,
              fontWeight: 600
            }}
          >
            {t('Salir')}
          </button>
        </div>
      </header>

      {kpiHint ? (
        <div
          style={{
            position: 'fixed',
            left: kpiHint.x,
            top: kpiHint.y,
            zIndex: 2000,
            maxWidth: 280,
            pointerEvents: 'none',
            background: '#111827',
            color: '#ffffff',
            fontSize: 12,
            lineHeight: 1.35,
            borderRadius: 10,
            padding: '8px 10px',
            boxShadow: '0 12px 28px rgba(0, 0, 0, 0.28)'
          }}
        >
          {kpiHint.text}
        </div>
      ) : null}

      <TextSizeControl
        level={textSize.level}
        onChange={(level) => {
          textSize.setLevel(level);
          trackClientUsage({ type: 'text_size', label: level });
        }}
      />

      {error ? <p style={{ color: palette.error, fontWeight: 600 }}>{t(error)}</p> : null}
      {!loaded ? <p style={{ color: palette.muted }}>{t('Cargando tu resumen...')}</p> : null}
      {loaded && !overview ? (
        <p style={{ color: palette.muted }}>
          {t('Aún no hay resumen publicado para tu cuenta. El administrador debe sincronizar tus datos.')}
        </p>
      ) : null}

      {newsTourOpen && showNewsTour ? (
        <React.Suspense fallback={null}>
          <NewsTour onClose={closeNewsTour} onEvent={trackClientUsage} onShown={markNewsTourSeenForClient} />
        </React.Suspense>
      ) : null}

      {fiscalOpen && report ? (
        <div role="dialog" aria-modal="true" aria-label={t('Información fiscal')} style={{ position: 'fixed', inset: 0, zIndex: 3000, background: 'rgba(10,20,35,.45)', overflowY: 'auto', padding: '24px 16px' }}>
          <div style={{ maxWidth: 1180, margin: '0 auto', background: '#f6f8f9', borderRadius: 18, padding: 20, display: 'grid', gap: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
              <div><strong style={{ fontSize: 20 }}>{t('Información fiscal')}</strong><div style={{ fontSize: 13, color: palette.muted }}>{t('Informe anual de rendimientos')}</div></div>
              <button type="button" onClick={() => setFiscalOpen(false)} style={{ border: `1px solid ${palette.border}`, borderRadius: 10, padding: '8px 14px', background: '#fff', fontWeight: 600, cursor: 'pointer' }}>{t('Cerrar')}</button>
            </div>
            <React.Suspense fallback={<p style={{ color: palette.muted }}>{t('Preparando el informe...')}</p>}>
              <AnnualReturnsPanel
                source={report}
                special={hasSpecialInvestments(clientId) ? sanitizeClientSpecialInvestments(overview?.specialInvestments) : []}
                commissions={fiscalCommissions}
                holderName={headerName}
                clientCode={loginId ?? clientId}
                clientId={clientId}
                onDownloaded={(details) => trackClientUsage({ type: 'annual_returns_download', label: details.filename, metadata: { year: details.year, mode: details.mode, method: details.method } })}
              />
            </React.Suspense>
          </div>
        </div>
      ) : null}

      {supportOpen ? (
        <section className="client-portal-support" style={{ borderRadius: 12, border: `1px solid ${palette.border}`, background: palette.card, overflow: 'hidden', marginBottom: 16, ...textSize.zoomStyle }}>
          <div className="client-portal-support-head" style={{ padding: 14, borderBottom: `1px solid ${palette.border}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong>{t('Mensajes con administración')}</strong>
            <span style={{ fontSize: 12, color: palette.muted }}>{t('Si hay respuesta nueva, verás un aviso hasta que abras esta sección.')}</span>
          </div>
          <div style={{ padding: 14, display: 'grid', gap: 10 }}>
            <div style={{ maxHeight: 240, overflowY: 'auto', border: `1px solid ${palette.border}`, borderRadius: 10, background: palette.cardAlt, padding: 10, display: 'grid', gap: 8 }}>
              {supportMessages.length === 0 ? (
                <span style={{ color: palette.muted, fontSize: 13 }}>{t('No hay mensajes todavía.')}</span>
              ) : supportMessages.map((row) => (
                <div key={row.id} style={{
                  justifySelf: row.senderRole === 'client' ? 'end' : 'start',
                  maxWidth: '80%',
                  borderRadius: 10,
                  padding: '8px 10px',
                  background: row.senderRole === 'client' ? '#dff3f7' : '#fff',
                  border: `1px solid ${palette.border}`
                }}>
                  <div style={{ fontSize: 11, color: palette.muted, marginBottom: 4 }}>
                    {row.senderRole === 'client' ? t('Tú') : t('Administración')} • {new Date(row.createdAt).toLocaleString(localeOf(lang))}
                  </div>
                  <div style={{ fontSize: 13, color: palette.text, whiteSpace: 'pre-wrap' }}>{row.text}</div>
                </div>
              ))}
            </div>
            <div style={{ display: 'grid', gap: 8 }}>
              <textarea
                value={supportText}
                onChange={(event) => setSupportText(event.target.value)}
                rows={3}
                placeholder={t('Escribe tu duda para administración...')}
                style={{ border: `1px solid ${palette.border}`, borderRadius: 10, padding: 10, font: 'inherit', resize: 'vertical' }}
              />
              <div className="client-portal-support-compose" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 12, color: palette.muted }}>{t('Respuesta en el mismo hilo.')}</span>
                <button
                  type="button"
                  onClick={() => { void sendClientSupportMessage(); }}
                  disabled={supportBusy || !supportText.trim()}
                  style={{ padding: '8px 14px', borderRadius: 10, border: 0, background: palette.accent, color: palette.accentText, fontWeight: 600, cursor: 'pointer', opacity: supportBusy ? 0.7 : 1 }}
                >
                  {supportBusy ? t('Enviando...') : t('Enviar')}
                </button>
              </div>
              {supportError ? <span style={{ color: palette.error, fontSize: 12 }}>{t(supportError)}</span> : null}
            </div>
          </div>
        </section>
      ) : null}

      <div className="client-portal-text-zoom" style={textSize.zoomStyle}>
        {initialPosition ? (
          <InitialClientPositionView
            clientCode={loginId ?? clientId}
            position={initialPosition}
          />
        ) : clientReportData ? (
          <ReportView
            reportData={clientReportData}
            downloadSignal={reportDownloadSignal}
            generalReferenceMonthly={overview?.generalReferenceMonthly}
            pendingCashMovements={pendingCashMovements}
            specialInvestments={hasSpecialInvestments(clientId) ? sanitizeClientSpecialInvestments(overview?.specialInvestments) : []}
            onDownloaded={trackClientPdfDownload}
            analyticsEnabled={analyticsReady}
            onAnalyticsEvent={trackClientUsage}
          />
        ) : null}
      </div>
      <footer className="client-portal-legal-footer">
        <button type="button" onClick={() => setLegalNoticeOpen(true)}>{t('Privacidad y cookies')}</button>
      </footer>
      {legalNoticeLoaded && legalNoticeOpen ? (
        <LegalPrivacyNotice
          required={legalNoticeRequired}
          busy={legalNoticeBusy}
          error={legalNoticeError}
          onAccept={() => { void acceptLegalNotice(); }}
          onClose={legalNoticeRequired ? undefined : () => setLegalNoticeOpen(false)}
        />
      ) : null}
      {clientLanguage.needsChoice ? <LanguageGate onChoose={clientLanguage.save} /> : null}
    </main>
    </LangProvider>
  );
};

const AdminClientReportPreview = ({
  clientId,
  onClose
}: {
  clientId: string;
  onClose: () => void;
}) => {
  const [overview, setOverview] = useState<ClientOverview | null>(null);
  const [loginId, setLoginId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  useEffect(() => {
    let active = true;
    void fetchClientAccessProfile(clientId)
      .then((profile) => {
        if (active) setLoginId(profile?.loginId?.trim() || null);
      })
      .catch(() => {
        if (active) setLoginId(null);
      });
    return () => {
      active = false;
    };
  }, [clientId]);

  useEffect(() => {
    setLoaded(false);
    setError(null);
    const unsubscribe = subscribeClientOverview(
      clientId,
      (value) => {
        setOverview(value as ClientOverview | null);
        setLoaded(true);
      },
      () => {
        setError('No se pudo cargar la información publicada para este cliente.');
        setLoaded(true);
      }
    );
    return () => unsubscribe();
  }, [clientId]);

  const initialPosition = getInitialPositionFromOverview(overview);
  const pendingCashMovements = useMemo(
    () => getPendingCashMovements(overview),
    [overview]
  );
  const reportData = useMemo(
    () => buildPublishedClientReport(overview, clientId, loginId),
    [clientId, loginId, overview]
  );

  return (
    <div className="admin-client-report-preview" role="dialog" aria-modal="true" aria-label="Vista del informe publicado del cliente">
      <header className="admin-client-report-preview-bar">
        <div>
          <span>Vista del cliente</span>
          <strong>{loginId ?? clientId}</strong>
          <small>{pendingCashMovements.length > 0
            ? 'Vista publicada con los movimientos de capital provisionales posteriores.'
            : 'Estás viendo exactamente la última información publicada.'}</small>
        </div>
        <button type="button" onClick={onClose} aria-label="Cerrar vista del cliente">Cerrar <kbd>Esc</kbd></button>
      </header>
      <div className="admin-client-report-preview-body">
        {!loaded ? <div className="admin-client-report-preview-status">Cargando vista publicada...</div> : null}
        {error ? <div className="admin-client-report-preview-status is-error">{error}</div> : null}
        {loaded && !error && !overview ? (
          <div className="admin-client-report-preview-status">Este cliente todavía no tiene información publicada.</div>
        ) : null}
        {initialPosition ? (
          <InitialClientPositionView clientCode={loginId ?? clientId} position={initialPosition} />
        ) : reportData ? (
          <ReportView
            reportData={reportData}
            generalReferenceMonthly={overview?.generalReferenceMonthly}
            pendingCashMovements={pendingCashMovements}
            specialInvestments={sanitizeClientSpecialInvestments(overview?.specialInvestments)}
          />
        ) : null}
      </div>
    </div>
  );
};

const AuthShell = () => {
  const [session, setSession] = useState<SessionState>({
    loading: true,
    role: null,
    uid: null,
    clientId: null,
    email: null,
    loginId: null,
    displayName: null,
    error: null
  });
  const [loginBusy, setLoginBusy] = useState(false);
  const [loadingDots, setLoadingDots] = useState('.');
  const [adminStoreError, setAdminStoreError] = useState<string | null>(null);
  const [adminPreviewClientId, setAdminPreviewClientId] = useState<string | null>(null);
  const saveStatus = usePortfolioStore((state) => state.saveStatus);
  const pendingLogoutTimerRef = useRef<number | null>(null);
  const inactivityTimerRef = useRef<number | null>(null);
  const inactivityLastActivityAtRef = useRef(Date.now());
  const inactivityLogoutRef = useRef(false);
  const manualLogoutRef = useRef(false);
  const adminUidRef = useRef<string | null>(null);
  const hadAuthenticatedUserRef = useRef(false);

  useEffect(() => {
    const isPrimaryAdmin = session.role === 'admin' && normalizeEmail(session.email ?? '') === PRIMARY_ADMIN_EMAIL;
    if (!isPrimaryAdmin) {
      setAdminPreviewClientId(null);
      return;
    }

    const openClientPreview = (event: Event) => {
      const clientId = (event as CustomEvent<{ clientId?: string }>).detail?.clientId?.trim();
      if (clientId) setAdminPreviewClientId(clientId);
    };
    window.addEventListener('preview-client-report', openClientPreview);
    return () => window.removeEventListener('preview-client-report', openClientPreview);
  }, [session.email, session.role]);

  useEffect(() => {
    const user = auth.currentUser;
    if (!session.role || !user || session.uid !== user.uid) return;
    const inactivityExempt = session.role === 'admin'
      && normalizeEmail(session.email ?? '') === PRIMARY_ADMIN_EMAIL;
    if (!inactivityExempt) inactivityLastActivityAtRef.current = Date.now();
    return startPresenceHeartbeat(user, () => (
      document.visibilityState === 'visible' && (
        inactivityExempt || Date.now() - inactivityLastActivityAtRef.current < INACTIVITY_TIMEOUT_MS
      )
    ));
  }, [session.email, session.role, session.uid]);

  const clearInactivityTimer = () => {
    if (inactivityTimerRef.current !== null) {
      window.clearTimeout(inactivityTimerRef.current);
      inactivityTimerRef.current = null;
    }
  };

  const initializeAdminSession = useCallback(async (user: firebase.User, email: string | null) => {
    usePortfolioStore.setState({ canWrite: false, initialized: false });
    setAdminStoreError(null);
    setSession({
      loading: true,
      role: 'admin',
      uid: user.uid,
      clientId: null,
      email,
      loginId: null,
      displayName: user.displayName ?? null,
      error: null
    });

    try {
      await initializePortfolioStore();
      usePortfolioStore.getState().setWriteAccess(true);
      setSession({
        loading: false,
        role: 'admin',
        uid: user.uid,
        clientId: null,
        email,
        loginId: null,
        displayName: user.displayName ?? null,
        error: null
      });
      return true;
    } catch (error) {
      console.error('Admin store init failed', error);
      usePortfolioStore.setState({ canWrite: false, initialized: false });
      setAdminStoreError('No se han podido cargar los datos de Firestore. La edición está bloqueada para proteger la información existente.');
      setSession({
        loading: false,
        role: 'admin',
        uid: user.uid,
        clientId: null,
        email,
        loginId: null,
        displayName: user.displayName ?? null,
        error: null
      });
      return false;
    }
  }, []);

  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (session.role !== 'admin' || saveStatus !== 'saving') return;
      event.preventDefault();
      event.returnValue = '';
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [saveStatus, session.role]);

  useEffect(() => {
    const clearPendingLogoutTimer = () => {
      if (pendingLogoutTimerRef.current !== null) {
        window.clearTimeout(pendingLogoutTimerRef.current);
        pendingLogoutTimerRef.current = null;
      }
    };

    const markLoggedOut = (error: string | null) => {
      usePortfolioStore.setState({ canWrite: false, initialized: false });
      adminUidRef.current = null;
      setAdminStoreError(null);
      setSession({
        loading: false,
        role: null,
        uid: null,
        clientId: null,
        email: null,
        loginId: null,
        displayName: null,
        error
      });
    };

    const scheduleGracefulLogout = () => {
      if (pendingLogoutTimerRef.current !== null) {
        return;
      }
      setSession((prev) => (prev.role ? { ...prev, loading: true, error: 'Reconectando sesión...' } : prev));
      pendingLogoutTimerRef.current = window.setTimeout(() => {
        pendingLogoutTimerRef.current = null;
        if (auth.currentUser) {
          return;
        }
        markLoggedOut('Tu sesión expiró. Vuelve a iniciar sesión.');
      }, 4000);
    };

    void auth.setPersistence(firebase.auth.Auth.Persistence.SESSION).catch((error) => {
      console.error('No se pudo fijar persistencia SESSION en auth', error);
    });

    const unsubscribe = auth.onAuthStateChanged(async (user) => {
      if (!user) {
        if (inactivityLogoutRef.current) {
          inactivityLogoutRef.current = false;
          clearPendingLogoutTimer();
          markLoggedOut('Sesión cerrada por inactividad (15 minutos).');
          return;
        }
        if (manualLogoutRef.current) {
          manualLogoutRef.current = false;
          clearPendingLogoutTimer();
          markLoggedOut(null);
          return;
        }
        if (!hadAuthenticatedUserRef.current) {
          clearPendingLogoutTimer();
          markLoggedOut(null);
          return;
        }
        scheduleGracefulLogout();
        return;
      }

      hadAuthenticatedUserRef.current = true;
      clearPendingLogoutTimer();
      inactivityLogoutRef.current = false;
      setSession((prev) => (prev.role ? { ...prev, error: null } : { ...prev, loading: true, error: null }));
      void recordLoginEvent(user).catch((trackError) => {
        console.error('No se pudo registrar login event', trackError);
      });

      try {
        // If this UID was already verified as admin, keep admin session even if
        // email claims are transiently unavailable.
        if (adminUidRef.current && adminUidRef.current === user.uid) {
          if (usePortfolioStore.getState().initialized) {
            usePortfolioStore.getState().setWriteAccess(true);
            setAdminStoreError(null);
            setSession({
              loading: false,
              role: 'admin',
              uid: user.uid,
              clientId: null,
              email: user.email ?? null,
              loginId: null,
              displayName: user.displayName ?? null,
              error: null
            });
          } else {
            await initializeAdminSession(user, user.email ?? null);
          }
          return;
        }

        const tokenResult = await user.getIdTokenResult().catch(() => null);
        const tokenEmailClaim = typeof tokenResult?.claims?.email === 'string' ? tokenResult.claims.email : '';
        let profile: Awaited<ReturnType<typeof fetchAccessProfile>> = await fetchAccessProfile(user.uid);
        const isAdmin = profile?.role === 'admin' && profile.active !== false;

        if (isAdmin) {
          adminUidRef.current = user.uid;
          await initializeAdminSession(user, user.email ?? tokenEmailClaim ?? null);
          return;
        }

        if (!profile) {
          profile = await fetchAccessProfile(user.uid);
        }
        if (!profile || profile.active === false || profile.role !== 'client' || !profile.clientId) {
          await auth.signOut();
          setSession({
            loading: false,
            role: null,
            uid: null,
            clientId: null,
            email: null,
            loginId: null,
            displayName: null,
            error: 'Tu usuario no tiene perfil activo. Contacta con el administrador.'
          });
          return;
        }

        usePortfolioStore.getState().setWriteAccess(false);
        usePortfolioStore.getState().setInitialized(true);
        setSession({
          loading: false,
          role: 'client',
          uid: user.uid,
          clientId: profile.clientId,
          email: null,
          loginId: profile.loginId ?? loginIdFromAuthEmail(user.email),
          displayName: profile.displayName ?? user.displayName ?? null,
          error: null
        });
      } catch (error) {
        console.error(error);
        setSession((prev) =>
          prev.role
            ? { ...prev, loading: false, error: 'Conexión inestable. Intentando recuperar sesión...' }
            : {
                loading: false,
                role: null,
                uid: null,
                clientId: null,
                email: null,
                loginId: null,
                displayName: null,
                error: 'Error validando tu sesión.'
              }
        );
      }
    });

    return () => {
      clearPendingLogoutTimer();
      clearInactivityTimer();
      unsubscribe();
    };
  }, [initializeAdminSession]);

  useEffect(() => {
    const triggerInactivityLogout = () => {
      if (!auth.currentUser || !session.role || inactivityLogoutRef.current) return;
      inactivityLogoutRef.current = true;
      adminUidRef.current = null;
      setSession((prev) =>
        prev.role ? { ...prev, loading: true, error: 'Sesión cerrándose por inactividad...' } : prev
      );
      void (async () => {
        try {
          if (session.role === 'admin') {
            await waitForPendingPortfolioSave();
          }
          const currentUser = auth.currentUser;
          if (currentUser) await markPresenceOffline(currentUser).catch(() => undefined);
          await auth.signOut();
        } catch (error) {
          console.error('Error cerrando sesión por inactividad', error);
          inactivityLogoutRef.current = false;
          setSession((prev) => ({ ...prev, loading: false, error: 'No se pudo cerrar sesión por inactividad.' }));
        }
      })();
    };

    const checkInactivity = () => {
      if (Date.now() - inactivityLastActivityAtRef.current >= INACTIVITY_TIMEOUT_MS) {
        triggerInactivityLogout();
        return;
      }
      clearInactivityTimer();
      const remainingMs = Math.max(
        250,
        INACTIVITY_TIMEOUT_MS - (Date.now() - inactivityLastActivityAtRef.current)
      );
      inactivityTimerRef.current = window.setTimeout(checkInactivity, remainingMs);
    };

    const inactivityExempt = session.role === 'admin'
      && normalizeEmail(session.email ?? '') === PRIMARY_ADMIN_EMAIL;
    if (!session.role || inactivityExempt) {
      clearInactivityTimer();
      return;
    }

    inactivityLastActivityAtRef.current = Date.now();
    const onActivity = () => {
      if (Date.now() - inactivityLastActivityAtRef.current >= INACTIVITY_TIMEOUT_MS) {
        triggerInactivityLogout();
        return;
      }
      inactivityLastActivityAtRef.current = Date.now();
      checkInactivity();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        checkInactivity();
      }
    };
    const events: Array<keyof WindowEventMap> = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'];

    checkInactivity();
    events.forEach((eventName) => {
      window.addEventListener(eventName, onActivity, { passive: true });
    });
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      clearInactivityTimer();
      events.forEach((eventName) => {
        window.removeEventListener(eventName, onActivity);
      });
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [session.email, session.role]);

  useEffect(() => {
    if (!session.role) return;

    const refreshSession = async () => {
      const user = auth.currentUser;
      if (!user) return;
      try {
        await user.getIdToken(true);
      } catch (error) {
        console.error('No se pudo refrescar la sesión activa', error);
      }
    };

    void refreshSession();
    const intervalId = window.setInterval(() => {
      void refreshSession();
    }, SESSION_REFRESH_MS);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [session.role]);

  useEffect(() => {
    if (!session.loading) return;
    const timer = window.setInterval(() => {
      setLoadingDots((prev) => (prev.length >= 3 ? '.' : `${prev}.`));
    }, 350);
    return () => window.clearInterval(timer);
  }, [session.loading]);

  const handleLogin = async (identifier: string, password: string) => {
    const normalizedIdentifier = identifier.trim();
    try {
      setLoginBusy(true);
      setSession((prev) => ({ ...prev, error: null }));
      const authEmail = normalizedIdentifier.includes('@')
        ? normalizeEmail(normalizedIdentifier)
        : buildClientAuthEmail(normalizedIdentifier);
      await auth.signInWithEmailAndPassword(authEmail, password);
    } catch (error) {
      let message = 'No se pudo iniciar sesión. Inténtalo de nuevo.';
      const code = typeof error === 'object' && error && 'code' in error ? String((error as { code?: string }).code) : '';
      if (code === 'auth/invalid-credential' || code === 'auth/user-not-found' || code === 'auth/wrong-password') {
        message = 'Usuario o contraseña incorrectos.';
      }
      if (code === 'auth/network-request-failed' || code === 'auth/internal-error') {
        message = 'No se pudo conectar con el servicio. Comprueba tu conexión e inténtalo de nuevo.';
      }
      if (code === 'auth/too-many-requests') message = 'Demasiados intentos. Espera un momento e inténtalo otra vez.';
      if (code !== 'auth/network-request-failed' && code !== 'auth/internal-error') {
        recordLocalLoginFailure(normalizedIdentifier, code);
      }
      setSession((prev) => ({ ...prev, loading: false, error: message }));
    } finally {
      setLoginBusy(false);
    }
  };

  const handleLogout = async () => {
    manualLogoutRef.current = true;
    adminUidRef.current = null;
    inactivityLogoutRef.current = false;
    clearInactivityTimer();
    setSession((prev) => ({ ...prev, loading: true, error: null }));
    try {
      if (session.role === 'admin') {
        await waitForPendingPortfolioSave();
      }
      const currentUser = auth.currentUser;
      if (currentUser) await markPresenceOffline(currentUser).catch(() => undefined);
      await auth.signOut();
    } catch (error) {
      console.error('Error cerrando sesión', error);
      manualLogoutRef.current = false;
      setSession((prev) => ({
        ...prev,
        loading: false,
        error: session.role === 'admin' ? 'No se pudo guardar antes de salir.' : 'No se pudo cerrar sesión.'
      }));
    }
  };

  const handleRetryAdminStore = async () => {
    const user = auth.currentUser;
    if (!user) {
      await handleLogout();
      return;
    }
    adminUidRef.current = user.uid;
    await initializeAdminSession(user, session.email ?? user.email ?? null);
  };

  if (session.loading) {
    return (
      <main className="pmLoadingRoot">
        <style>{`
          .pmLoadingRoot {
            min-height: 100vh;
            display: grid;
            place-items: center;
            color: ${palette.text};
            background:
              radial-gradient(920px 520px at 8% 10%, rgba(15,109,122,.16), transparent 58%),
              radial-gradient(900px 520px at 92% 8%, rgba(240,195,104,.24), transparent 56%),
              linear-gradient(180deg, #f6faff 0%, #f3efe7 100%);
            padding: 16px;
          }
          .pmLoadingCard {
            width: min(460px, 96vw);
            border-radius: 24px;
            border: 1px solid rgba(36, 43, 54, 0.16);
            background: linear-gradient(180deg, rgba(255,255,255,.92), rgba(252,248,241,.86));
            box-shadow: 0 30px 60px rgba(22, 27, 39, 0.16);
            padding: 26px 22px;
            display: grid;
            gap: 14px;
            justify-items: center;
            text-align: center;
          }
          .pmLoadingOrb {
            width: 64px;
            height: 64px;
            border-radius: 999px;
            background: conic-gradient(from 0deg, #0f6d7a, #52a9c2, #f2c45f, #0f6d7a);
            display: grid;
            place-items: center;
            animation: pmSpin 1.4s linear infinite;
            box-shadow: 0 18px 30px rgba(15,109,122,.26);
          }
          .pmLoadingOrb::after {
            content: "";
            width: 44px;
            height: 44px;
            border-radius: 999px;
            background: rgba(255,255,255,.96);
            border: 1px solid rgba(36,43,54,.1);
          }
          .pmLoadingBars {
            width: 100%;
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            gap: 10px;
          }
          .pmLoadingBar {
            height: 8px;
            border-radius: 999px;
            background: linear-gradient(90deg, rgba(15,109,122,.2), rgba(15,109,122,.56));
            transform-origin: left;
            animation: pmPulse 1.2s ease-in-out infinite;
          }
          .pmLoadingBar:nth-child(2) { animation-delay: .15s; }
          .pmLoadingBar:nth-child(3) { animation-delay: .3s; }
          @keyframes pmSpin {
            from { transform: rotate(0deg); }
            to { transform: rotate(360deg); }
          }
          @keyframes pmPulse {
            0%, 100% { transform: scaleX(.35); opacity: .5; }
            50% { transform: scaleX(1); opacity: 1; }
          }
        `}</style>
        <div className="pmLoadingCard">
          <div className="pmLoadingOrb" />
          <strong style={{ fontSize: 20 }}>Cargando sesión{loadingDots}</strong>
          <span style={{ color: palette.muted, fontSize: 13 }}>Estamos validando tu acceso y preparando tu panel</span>
          <div className="pmLoadingBars">
            <div className="pmLoadingBar" />
            <div className="pmLoadingBar" />
            <div className="pmLoadingBar" />
          </div>
        </div>
      </main>
    );
  }

  if (!session.role) {
    return <LoginCard onLogin={handleLogin} busy={loginBusy} error={session.error} />;
  }

  if (session.role === 'admin' && adminStoreError) {
    return (
      <main
        style={{
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          padding: 20,
          color: palette.text,
          background:
            'radial-gradient(900px 520px at 10% 8%, rgba(15,109,122,.14), transparent 58%), linear-gradient(180deg, #f6faff 0%, #f3efe7 100%)'
        }}
      >
        <section
          role="alert"
          style={{
            width: 'min(520px, 96vw)',
            display: 'grid',
            gap: 14,
            padding: 26,
            border: `1px solid ${palette.border}`,
            borderRadius: 22,
            background: '#fff',
            boxShadow: '0 28px 60px rgba(22, 27, 39, 0.14)',
            textAlign: 'center'
          }}
        >
          <span style={{ color: palette.error, fontSize: 13, fontWeight: 800, letterSpacing: '.08em', textTransform: 'uppercase' }}>
            Edición bloqueada
          </span>
          <h1 style={{ margin: 0, fontSize: 25 }}>No se pudieron cargar los datos</h1>
          <p style={{ margin: 0, color: palette.muted, lineHeight: 1.55 }}>{adminStoreError}</p>
          <p style={{ margin: 0, color: palette.text, fontSize: 13, fontWeight: 700 }}>
            No se ha modificado ni guardado ningún dato.
          </p>
          <div style={{ display: 'flex', justifyContent: 'center', gap: 10, flexWrap: 'wrap', marginTop: 4 }}>
            <button
              type="button"
              onClick={() => { void handleRetryAdminStore(); }}
              style={{ border: 0, borderRadius: 10, padding: '10px 18px', background: palette.accent, color: palette.accentText, fontWeight: 800, cursor: 'pointer' }}
            >
              Reintentar carga
            </button>
            <button
              type="button"
              onClick={() => { void handleLogout(); }}
              style={{ border: `1px solid ${palette.border}`, borderRadius: 10, padding: '10px 18px', background: '#fff', color: palette.text, fontWeight: 700, cursor: 'pointer' }}
            >
              Cerrar sesión
            </button>
          </div>
        </section>
      </main>
    );
  }

  if (session.role === 'client' && session.clientId) {
    return (
      <ClientPortal
        clientId={session.clientId}
        profileUid={session.uid}
        loginId={session.loginId}
        displayName={session.displayName}
        onLogout={handleLogout}
      />
    );
  }

  return (
    <>
      <div
        style={{
          position: 'fixed',
          top: 10,
          right: 12,
          zIndex: 9999,
          display: 'flex',
          gap: 8,
          alignItems: 'center',
          background: '#ffffff',
          border: `1px solid ${palette.border}`,
          borderRadius: 999,
          padding: '6px 10px',
          color: palette.text,
          boxShadow: '0 10px 24px rgba(0, 0, 0, 0.08)'
        }}
      >
        <span style={{ fontSize: 12, color: palette.muted }}>{session.email}</span>
        <button
          type="button"
          onClick={() => {
            void handleLogout();
          }}
          style={{
            border: 0,
            borderRadius: 999,
            padding: '6px 10px',
            background: palette.accent,
            color: palette.accentText,
            fontWeight: 600
          }}
        >
          Salir
        </button>
      </div>
      <React.Suspense
        fallback={(
          <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', color: palette.text }}>
            <div role="status" aria-live="polite" style={{ display: 'grid', justifyItems: 'center', gap: 10 }}>
              <span className="admin-app-loading-spinner" aria-hidden="true" />
              <strong>Cargando panel de administración...</strong>
            </div>
          </main>
        )}
      >
        <AdminApp />
      </React.Suspense>
      {adminPreviewClientId ? (
        <AdminClientReportPreview
          clientId={adminPreviewClientId}
          onClose={() => setAdminPreviewClientId(null)}
        />
      ) : null}
    </>
  );
};

export default AuthShell;
