import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import dayjs from 'dayjs';
import { createPortal } from 'react-dom';
import { clsx } from 'clsx';
import { addClientProfile, CLIENTS, hasLanguageChoice, isDemoClient, PUBLICATION_CHECK_EXCLUDED_CLIENT_IDS, removeClientProfile } from './constants/clients';
import { ClientLanguageField } from './components/ClientLanguageField';
import { GENERAL_OPTION } from './constants/generalOption';
import { usePortfolioStore, waitForPendingPortfolioSave } from './store/portfolio';
import { formatCurrency, formatPercent, formatNumberEs, parseNumberEs } from './utils/format';
import { END_YEAR, getYearFromIso, START_YEAR } from './utils/dates';
import { useFocusDate } from './hooks/useFocusDate';
import { InformesView } from './components/InformesView';
import { ReportView } from './components/ReportView';
import { ClientActivityView } from './components/ClientActivityView';
import { calculateTWR, calculateAllMonthsTWR } from './utils/twr';
import {
  buildMonthlyStatsForMonths,
  getClientMonthReturnPct,
  getDominantMonthlyReturn,
  getStandaloneContributionReturnForMonth,
  hasMonthlyHistoryValue,
  normalizeMonthlyReturnPct
} from './utils/monthlyHistory';
import {
  fetchClientAccessProfile,
  fetchClientContributionJourneyVisibility,
  fetchClientPublicationState,
  fetchPublishedReports,
  fetchPublishedOverviews,
  buildPendingOverviews,
  ensureClientPublicationBaseline,
  isValidLoginId,
  listClientAccessProfiles,
  publishClientOverviews,
  publishSpecialInvestmentsOnly,
  provisionClientAccess,
  syncInitialClientOverviews,
  archiveClientAndRevokeAccess,
  CLIENT_PUBLICATION_PAYLOAD_VERSION,
  revokeClientAccess,
  setClientContributionJourneyVisibility,
  type ClientPublicationState,
  type AccessProfileRecord
} from './services/cloudPortfolio';
import { auth } from './services/firebaseApp';
import { schedulePushCommissionsMirror } from './services/commissionCloud';
import { AdminFiscalInfo } from './components/AdminFiscalInfo';
import { AdminWithdrawalsView } from './components/AdminWithdrawals';
import { AdminKpisView } from './components/AdminKpis';
import { AdminAuditView } from './components/AdminAudit';
import { useRecurringWithdrawals } from './services/recurringWithdrawalsCloud';
import { useSpecialInvestments } from './services/specialInvestmentsCloud';
import { AdminSpecialInvestmentsView } from './components/AdminSpecialInvestments';
import { toFirestoreSpecialState } from './utils/specialInvestments';
import { getPendingOccurrences, toIso } from './utils/recurringWithdrawals';
import { PublicationCheckDialog } from './components/PublicationCheckDialog';
import { PendingChangesPanel } from './components/PendingChangesPanel';
import { buildPublicationDiff } from './utils/publicationDiff';
import { buildPublicationCheck, type PublicationCheck, type PublishedReport } from './utils/publicationCheck';
import { CLIENT_ORIGINS } from './utils/fundBuyerKpis';
import {
  COMMISSION_RATE_PRESETS,
  formatCommissionRate,
  getCapitalPendingToRecover,
  getCommissionRate,
  getWithdrawalCommissions,
  loadCommissionRates,
  saveCommissionRates
} from './utils/commissions';
import {
  createAndDownloadAdminBackup,
  parseAdminBackup,
  restoreAdminBackup,
  type AdminBackupRestorePlan,
  type AdminBackupRestoreResult
} from './services/adminBackup';
import {
  ACTIVE_PRESENCE_VERSION,
  deleteReportDownloadEvent,
  fetchLoginEvents,
  fetchOnlinePresence,
  fetchReportDownloadEvents,
  subscribeLoginEvents,
  subscribeOnlinePresence,
  subscribeReportDownloadEvents,
  type LoginEvent,
  type OnlinePresence,
  type ReportDownloadEvent
} from './services/loginTracker';
import { isValidReportToken } from './services/reportLinks';
import { editAdminSupportMessage, markThreadSeenByAdmin, sendSupportMessage, subscribeSupportMessages, subscribeSupportThreads, type SupportMessage, type SupportThread } from './services/supportInbox';
import { getAvailableBalanceBeforeWithdrawal } from './utils/withdrawalBalance';

const INFO_VIEW = 'INFO_VIEW';
const COMISIONES_VIEW = 'COMISIONES_VIEW';
const INFORMES_VIEW = 'INFORMES_VIEW';
const STATS_VIEW = 'STATS_VIEW';
const SEGUIMIENTO_VIEW = 'SEGUIMIENTO_VIEW';
const MENSAJES_VIEW = 'MENSAJES_VIEW';
const ACCESOS_VIEW = 'ACCESOS_VIEW';
const ACTIVIDAD_VIEW = 'ACTIVIDAD_VIEW';
const BACKUP_VIEW = 'BACKUP_VIEW';
const FISCAL_VIEW = 'FISCAL_VIEW';
const RETIRADAS_VIEW = 'RETIRADAS_VIEW';
const KPIS_VIEW = 'KPIS_VIEW';
const ESPECIALES_VIEW = 'ESPECIALES_VIEW';
const AUDIT_VIEW = 'AUDIT_VIEW';
const CONTACTS_REVISION_STORAGE_KEY = 'portfolio-contacts-revision';
const createLocalRevision = () => `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
const getPortfolioClients = () => CLIENTS.filter((client) => !isDemoClient(client.id));
type ContactInfo = {
  name: string;
  surname: string;
  email: string;
  phone: string;
  waitlistAmount: string;
  waitlistNote: string;
  notes: string;
  // Como llego el cliente (solo para el admin): relacion personal, recomendacion u otro.
  origin: string;
  showContributionJourney: boolean;
};
type FollowUpTask = {
  id: string;
  title: string;
  dueDate: string;
  done: boolean;
  notes: string;
};
const EMPTY_CONTACT: ContactInfo = {
  name: '',
  surname: '',
  email: '',
  phone: '',
  waitlistAmount: '',
  waitlistNote: '',
  notes: '',
  origin: '',
  showContributionJourney: false
};
const normalizeContact = (input?: Partial<ContactInfo>): ContactInfo => ({
  ...EMPTY_CONTACT,
  ...(input ?? {})
});

const serializeContactsForPublicationRevision = (contacts: Record<string, ContactInfo>) => JSON.stringify(
  Object.fromEntries(Object.entries(contacts).map(([clientId, contact]) => {
    // El origen es solo para el admin: cambiarlo no deja cambios pendientes de publicar.
    const { showContributionJourney: _uiSetting, origin: _adminOnly, ...publishableContact } = contact;
    return [clientId, publishableContact];
  }))
);

const getContactFullName = (input?: Partial<ContactInfo>) => {
  const contact = normalizeContact(input);
  return `${contact.name} ${contact.surname}`.trim();
};

const splitFullName = (value?: string) => {
  const parts = (value ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { name: '', surname: '' };
  return { name: parts[0], surname: parts.slice(1).join(' ') };
};

const getClientDisplayName = (clientId: string, contacts: Record<string, ContactInfo>) => {
  const fullName = getContactFullName(contacts[clientId]);
  return fullName || CLIENTS.find((client) => client.id === clientId)?.name || clientId;
};

const parseReportTokenFromLocation = (): string | null => {
  const searchToken = new URLSearchParams(window.location.search).get('report');
  if (isValidReportToken(searchToken)) return searchToken;

  const hashRaw = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : window.location.hash;
  const hashToken = new URLSearchParams(hashRaw).get('report');
  if (isValidReportToken(hashToken)) return hashToken;

  return null;
};

function EditableCell({ value, onChange, isPercent = false }: { value: number | undefined; onChange: (v: number | undefined) => void; isPercent?: boolean }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (editing) { setText(isPercent ? formatPercent(value) : formatNumberEs(value)); setTimeout(() => ref.current?.select(), 10); } }, [editing, value]);
  const save = () => {
    const v = parseNumberEs(text);
    onChange(v);
    setEditing(false);
    window.dispatchEvent(new CustomEvent('show-toast', { detail: 'Guardado' }));
  };
  if (editing) return <input ref={ref} className="cell-input" value={text} onChange={(e) => setText(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === 'Enter') save(); else if (e.key === 'Escape') setEditing(false); }} />;
  return <span className="cell-content" onClick={() => setEditing(true)}>{isPercent ? formatPercent(value) : formatNumberEs(value)}</span>;
}

const getConsensusMonthlyReturn = (
  monthlyHistoryByClient: Record<string, Record<string, { returnPct?: number }>>,
  month: string
) => {
  const returns = Object.entries(monthlyHistoryByClient)
    .filter(([clientId]) => !isDemoClient(clientId))
    .map(([, months]) => normalizeMonthlyReturnPct(months[month]?.returnPct))
    .filter((value): value is number => value !== undefined);

  return getDominantMonthlyReturn(returns);
};

function StatsView({ contacts }: { contacts: Record<string, ContactInfo> }) {
  const { snapshot, monthlyHistoryByClient } = usePortfolioStore();
  const dailyRows = snapshot.dailyRows;
  const [periodMode, setPeriodMode] = useState<'annual' | 'month'>('annual');
  const [selectedFilterMonth, setSelectedFilterMonth] = useState<string>('');
  const [helpKey, setHelpKey] = useState<string | null>(null);
  const [helpPopover, setHelpPopover] = useState<{ key: string; x: number; y: number } | null>(null);
  const [twrExpanded, setTwrExpanded] = useState(false);
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  const [chartTooltip, setChartTooltip] = useState({ x: 0, y: 0, text: '', visible: false });

  useEffect(() => {
    const closeHelp = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('.stats-help-btn') || target?.closest('.stats-global-help')) return;
      setHelpKey(null);
      setHelpPopover(null);
    };
    document.addEventListener('pointerdown', closeHelp);
    return () => document.removeEventListener('pointerdown', closeHelp);
  }, []);

  const lastWithData = useMemo(
    () => [...dailyRows].reverse().find((r) => r.final !== undefined || r.profit !== undefined),
    [dailyRows]
  );
  const lastIso = lastWithData?.iso ?? '';

  const fullRows = useMemo(
    () => dailyRows.filter((r) => !!lastIso && r.iso <= lastIso),
    [dailyRows, lastIso]
  );

  const points = useMemo(() => {
    type Point = {
      iso: string;
      label: string;
      month: string;
      initial: number;
      equity: number;
      profit: number;
      ret: number;
      increment: number;
      decrement: number;
    };
    const out: Point[] = [];
    let runningEquity: number | undefined;

    fullRows.forEach((r) => {
      if (r.final !== undefined) runningEquity = r.final;
      if (runningEquity === undefined) return;

      const profit = r.profit ?? 0;
      const initial = r.initial ?? 0;
      const ret = r.profitPct ?? (initial !== 0 ? profit / initial : 0);

      out.push({
        iso: r.iso,
        label: r.label,
        month: r.iso.slice(0, 7),
        initial,
        equity: runningEquity,
        profit,
        ret,
        increment: r.increments ?? 0,
        decrement: r.decrements ?? 0
      });
    });

    return out;
  }, [fullRows]);

  const availableMonths = useMemo(
    () => Array.from(new Set(points.map((p) => p.month))).sort((a, b) => (a > b ? 1 : -1)),
    [points]
  );

  useEffect(() => {
    if (!selectedFilterMonth && availableMonths.length > 0) {
      setSelectedFilterMonth(availableMonths[availableMonths.length - 1]);
    }
  }, [availableMonths, selectedFilterMonth]);

  const filteredPoints = useMemo(() => {
    if (periodMode === 'annual') return points;
    if (!selectedFilterMonth) return points;
    return points.filter((p) => p.month === selectedFilterMonth);
  }, [points, periodMode, selectedFilterMonth]);

  const filteredRows = useMemo(() => {
    const selected = new Set(filteredPoints.map((p) => p.iso));
    return fullRows
      .filter((r) => selected.has(r.iso))
      .map((r) => ({ ...r, increment: r.increments, decrement: r.decrements }));
  }, [fullRows, filteredPoints]);

  const twrData = useMemo(() => {
    const periodResult = calculateTWR(filteredRows);
    const monthlyTWR = calculateAllMonthsTWR(filteredRows);
    return { period: periodResult, monthly: monthlyTWR };
  }, [filteredRows]);

  const metrics = useMemo(() => {
    const stdDev = (values: number[]) => {
      if (values.length <= 1) return 0;
      const mean = values.reduce((s, v) => s + v, 0) / values.length;
      const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / (values.length - 1);
      return Math.sqrt(Math.max(0, variance));
    };

    const returns = filteredPoints.map((p) => p.ret).filter((v) => Number.isFinite(v));
    const profits = filteredPoints.map((p) => p.profit);
    const increments = filteredPoints.reduce((s, p) => s + p.increment, 0);
    const decrements = filteredPoints.reduce((s, p) => s + p.decrement, 0);
    const totalProfit = profits.reduce((s, v) => s + v, 0);
    const assets = filteredPoints[filteredPoints.length - 1]?.equity ?? snapshot.totals.assets ?? 0;

    const positives = profits.filter((v) => v > 0);
    const negatives = profits.filter((v) => v < 0);
    const sumPos = positives.reduce((s, v) => s + v, 0);
    const sumNegAbs = Math.abs(negatives.reduce((s, v) => s + v, 0));

    const hitRate = positives.length + negatives.length > 0 ? positives.length / (positives.length + negatives.length) : 0;
    const meanRet = returns.length ? returns.reduce((s, v) => s + v, 0) / returns.length : 0;
    const volDaily = stdDev(returns);
    const volAnnual = volDaily * Math.sqrt(252);
    const downside = returns.filter((v) => v < 0);
    const downsideStd = stdDev(downside);
    const sharpe = volDaily > 0 ? (meanRet / volDaily) * Math.sqrt(252) : 0;
    const sortino = downsideStd > 0 ? (meanRet / downsideStd) * Math.sqrt(252) : 0;
    const profitFactor = sumNegAbs > 0 ? sumPos / sumNegAbs : sumPos > 0 ? 99 : 0;

    let peak = 0;
    let maxDrawdown = 0;
    let currentDrawdown = 0;
    let drawdownDuration = 0;
    let longestDrawdownDuration = 0;
    filteredPoints.forEach((p) => {
      if (p.equity > peak) {
        peak = p.equity;
        drawdownDuration = 0;
      }
      const dd = peak > 0 ? (p.equity - peak) / peak : 0;
      if (dd < 0) {
        drawdownDuration += 1;
        longestDrawdownDuration = Math.max(longestDrawdownDuration, drawdownDuration);
      } else {
        drawdownDuration = 0;
      }
      currentDrawdown = dd;
      maxDrawdown = Math.min(maxDrawdown, dd);
    });

    const byMonth = new Map<string, {
      month: string;
      profit: number;
      increments: number;
      decrements: number;
      start: number;
      end: number;
      days: number;
      positiveDays: number;
    }>();

    filteredPoints.forEach((p) => {
      if (!byMonth.has(p.month)) {
        byMonth.set(p.month, {
          month: p.month,
          profit: 0,
          increments: 0,
          decrements: 0,
          start: p.initial !== 0 ? p.initial : Math.max(1, p.equity - p.profit),
          end: p.equity,
          days: 0,
          positiveDays: 0
        });
      }
      const m = byMonth.get(p.month)!;
      m.profit += p.profit;
      m.increments += p.increment;
      m.decrements += p.decrement;
      m.end = p.equity;
      m.days += 1;
      if (p.profit > 0) m.positiveDays += 1;
    });

    const twrMonthMap = new Map(twrData.monthly.map((m) => [m.month, m.twr]));
    const monthly = Array.from(byMonth.values())
      .sort((a, b) => (a.month > b.month ? 1 : -1))
      .map((m) => {
        const historyReturn = getConsensusMonthlyReturn(monthlyHistoryByClient, m.month);
        const calculatedTwr = twrMonthMap.get(m.month);
        return {
          ...m,
          simpleReturnPct: m.start !== 0 ? m.profit / m.start : 0,
          returnPct: historyReturn ?? calculatedTwr ?? (m.start !== 0 ? m.profit / m.start : 0),
          hitRate: m.days > 0 ? m.positiveDays / m.days : 0,
          twr: historyReturn ?? calculatedTwr ?? 0
        };
      });

    const bestDay = filteredPoints.reduce((best, p) => (best === null || p.profit > best.profit ? p : best), null as (typeof filteredPoints[number] | null));
    const worstDay = filteredPoints.reduce((worst, p) => (worst === null || p.profit < worst.profit ? p : worst), null as (typeof filteredPoints[number] | null));
    const bestMonth = monthly.reduce((best, m) => (best === null || m.profit > best.profit ? m : best), null as (typeof monthly[number] | null));
    const worstMonth = monthly.reduce((worst, m) => (worst === null || m.profit < worst.profit ? m : worst), null as (typeof monthly[number] | null));

    let losingStreak = 0;
    let maxLosingStreak = 0;
    filteredPoints.forEach((p) => {
      if (p.profit < 0) {
        losingStreak += 1;
        maxLosingStreak = Math.max(maxLosingStreak, losingStreak);
      } else {
        losingStreak = 0;
      }
    });

    const movementToday = filteredPoints[filteredPoints.length - 1]
      ? {
        increment: filteredPoints[filteredPoints.length - 1].increment,
        decrement: filteredPoints[filteredPoints.length - 1].decrement
      }
      : { increment: 0, decrement: 0 };

    const movementWeek = filteredPoints.slice(-7).reduce(
      (acc, p) => ({ increment: acc.increment + p.increment, decrement: acc.decrement + p.decrement }),
      { increment: 0, decrement: 0 }
    );

    const clientsNoEmail = Object.values(contacts).filter((c) => !c.email).length;
    const missingClosures = fullRows.filter((r) => r.final === undefined).length;
    const extremeReturns = filteredPoints.filter((p) => Math.abs(p.ret) > 0.03).length;

    const clientSnapshot = getPortfolioClients().map((c) => {
      const rows = snapshot.clientRowsById[c.id] ?? [];
      const last = [...rows]
        .reverse()
        .find((r) => r.iso <= lastIso && (r.finalBalance !== undefined || r.baseBalance !== undefined || r.cumulativeProfit !== undefined));

      const balance = last?.finalBalance ?? last?.baseBalance ?? 0;
      const cumulative = last?.cumulativeProfit ?? 0;
      const fullName = getContactFullName(contacts[c.id]);

      return {
        id: c.id,
        name: fullName || c.name,
        balance,
        cumulative,
        share: assets > 0 ? balance / assets : 0
      };
    });

    const topClients = [...clientSnapshot].sort((a, b) => b.balance - a.balance).slice(0, 5);
    const laggards = [...clientSnapshot].sort((a, b) => a.cumulative - b.cumulative).slice(0, 5);
    const top3Concentration = assets > 0 ? topClients.slice(0, 3).reduce((s, c) => s + c.balance, 0) / assets : 0;

    const startBalance = filteredPoints[0] ? Math.max(0, filteredPoints[0].equity - filteredPoints[0].profit) : 0;
    const endBalance = filteredPoints[filteredPoints.length - 1]?.equity ?? 0;
    const netFlow = increments - decrements;
    const performanceContribution = endBalance - startBalance - netFlow;

    const monthlyComparison = monthly.length >= 2
      ? monthly[monthly.length - 1].profit - monthly[monthly.length - 2].profit
      : 0;

    const alerts: { level: 'high' | 'medium' | 'info'; text: string }[] = [];
    if (maxDrawdown <= -0.12) alerts.push({ level: 'high', text: `Drawdown maximo elevado: ${formatPercent(maxDrawdown)}` });
    if (maxLosingStreak >= 4) alerts.push({ level: 'medium', text: `Racha negativa: ${maxLosingStreak} dias seguidos` });
    if (volAnnual >= 0.35) alerts.push({ level: 'medium', text: `Volatilidad anualizada alta: ${formatPercent(volAnnual)}` });
    if (top3Concentration >= 0.6) alerts.push({ level: 'medium', text: `Concentracion Top 3 alta: ${formatPercent(top3Concentration)}` });
    if (clientsNoEmail > 0) alerts.push({ level: 'info', text: `Clientes sin email configurado: ${clientsNoEmail}` });
    if (alerts.length === 0) alerts.push({ level: 'info', text: 'Sin alertas criticas en el periodo seleccionado' });

    const insights: string[] = [];
    insights.push(`Aporte neto del periodo: ${formatCurrency(netFlow)}.`);
    insights.push(`Contribucion por rendimiento (sin flujos): ${formatCurrency(performanceContribution)}.`);
    if (monthly.length >= 2) insights.push(`Variacion de beneficio mensual vs mes previo: ${formatCurrency(monthlyComparison)}.`);
    if (bestDay && worstDay) insights.push(`Mejor dia: ${bestDay.label} (${formatCurrency(bestDay.profit)}), peor dia: ${worstDay.label} (${formatCurrency(worstDay.profit)}).`);
    if (bestMonth && worstMonth) insights.push(`Mejor mes: ${monthLabel(bestMonth.month)} (${formatCurrency(bestMonth.profit)}), peor mes: ${monthLabel(worstMonth.month)} (${formatCurrency(worstMonth.profit)}).`);

    const histogramBins = [
      { label: '< -3%', min: Number.NEGATIVE_INFINITY, max: -0.03, count: 0 },
      { label: '-3% a -1.5%', min: -0.03, max: -0.015, count: 0 },
      { label: '-1.5% a -0.5%', min: -0.015, max: -0.005, count: 0 },
      { label: '-0.5% a 0.5%', min: -0.005, max: 0.005, count: 0 },
      { label: '0.5% a 1.5%', min: 0.005, max: 0.015, count: 0 },
      { label: '1.5% a 3%', min: 0.015, max: 0.03, count: 0 },
      { label: '> 3%', min: 0.03, max: Number.POSITIVE_INFINITY, count: 0 }
    ];

    returns.forEach((r) => {
      const bucket = histogramBins.find((b) => r >= b.min && r < b.max);
      if (bucket) bucket.count += 1;
    });

    return {
      assets,
      totalProfit,
      twr: twrData.period.twr,
      maxDrawdown,
      currentDrawdown,
      longestDrawdownDuration,
      volatility: volAnnual,
      sharpe,
      sortino,
      hitRate,
      profitFactor,
      movementToday,
      movementWeek,
      missingClosures,
      extremeReturns,
      clientsNoEmail,
      top3Concentration,
      monthly,
      topClients,
      laggards,
      alerts,
      insights,
      histogramBins,
      startBalance,
      endBalance,
      increments,
      decrements,
      netFlow,
      performanceContribution,
      bestDay,
      worstDay,
      bestMonth,
      worstMonth
    };
  }, [filteredPoints, snapshot, contacts, lastIso, fullRows, twrData, monthlyHistoryByClient]);

  const chartData = useMemo(() => {
    const labels = filteredPoints.map((p) => p.label);

    const drawdown = (() => {
      let peak = 0;
      return filteredPoints.map((p) => {
        peak = Math.max(peak, p.equity);
        const dd = peak > 0 ? (p.equity - peak) / peak : 0;
        return { label: p.label, value: dd };
      });
    })();

    const netFlows = (() => {
      const byMonth = new Map<string, number>();
      filteredPoints.forEach((p) => {
        byMonth.set(p.month, (byMonth.get(p.month) ?? 0) + (p.increment - p.decrement));
      });
      return Array.from(byMonth.entries())
        .sort(([a], [b]) => (a > b ? 1 : -1))
        .map(([month, value]) => ({ label: monthLabel(month), value }));
    })();

    return {
      equity: filteredPoints.map((p, i) => ({ label: labels[i], value: p.equity })),
      drawdown,
      netFlows,
      monthlyEquity: metrics.monthly.map((m) => ({ label: monthLabel(m.month), value: m.end }))
    };
  }, [filteredPoints, metrics.monthly]);

  const formatRatio = (v: number) => (Number.isFinite(v) ? v.toFixed(2) : '-');

  const helpTexts: Record<string, string> = {
    patrimonio: 'Es el dinero total que tienes ahora en la cartera.',
    pnl: 'Es lo que has ganado o perdido en este periodo. Si sale en verde, vas ganando.',
    twr: 'Mide si la cartera lo ha hecho bien por rendimiento, sin que las entradas o salidas de dinero distorsionen el resultado.',
    drawdown: 'Es la mayor bajada desde un punto alto. Sirve para ver el peor bache que has tenido.',
    vol: 'Mide cuanto se mueve la cartera. Mas alto = mas altibajos.',
    sharpe: 'Resume si el resultado compensa el riesgo. Cuanto mas alto, mejor equilibrio.',
    hit: 'Porcentaje de dias en positivo. Ejemplo: 60% = 6 de cada 10 dias en verde.',
    pf: 'Compara lo ganado frente a lo perdido. Mas de 1 significa que ganas mas de lo que pierdes.',
    equity_card: 'Aqui ves como ha ido subiendo o bajando tu cartera y cuanto cae en los peores momentos.',
    flow_card: 'Muestra cuanto dinero entra o sale cada mes y como se reparten los dias buenos y malos.',
    heatmap_card: 'Cada cuadro es un mes. Color y porcentaje te dicen si ese mes fue bueno o malo.',
    waterfall_card: 'Explica el saldo final paso a paso: inicio, dinero que entra, dinero que sale y resultado.',
    monthly_equity_card: 'Muestra el saldo de cierre de cada mes para que veas la tendencia mensual de tu patrimonio.',
    monthly_table_card: 'Tabla mensual con las cifras clave: beneficio, rentabilidad, entradas, salidas y saldo final.',
    ranking_card: 'Ordena clientes: quien tiene mas saldo y quien va peor en resultado acumulado.',
    alerts_card: 'Son avisos simples para detectar rapido riesgos o datos que conviene revisar.'
  };

  const periodLabel = periodMode === 'annual'
    ? 'Anual (todos los meses)'
    : selectedFilterMonth
      ? monthLabel(selectedFilterMonth)
      : 'Mes';

  const kpis = [
    { key: 'patrimonio', label: 'Patrimonio', value: formatCurrency(metrics.assets), tone: 'neutral', sub: `Periodo ${periodLabel}` },
    { key: 'pnl', label: 'P&L periodo', value: formatCurrency(metrics.totalProfit), tone: metrics.totalProfit >= 0 ? 'positive' : 'negative', sub: `Flujo neto ${formatCurrency(metrics.netFlow)}` },
    { key: 'twr', label: 'TWR', value: formatPercent(metrics.twr), tone: metrics.twr >= 0 ? 'positive' : 'negative', sub: 'Rentabilidad real' },
    { key: 'drawdown', label: 'Max Drawdown', value: formatPercent(metrics.maxDrawdown), tone: metrics.maxDrawdown >= -0.08 ? 'positive' : 'negative', sub: `Actual ${formatPercent(metrics.currentDrawdown)}` },
    { key: 'vol', label: 'Volatilidad', value: formatPercent(metrics.volatility), tone: metrics.volatility <= 0.2 ? 'positive' : 'negative', sub: 'Anualizada' },
    { key: 'sharpe', label: 'Sharpe / Sortino', value: `${formatRatio(metrics.sharpe)} / ${formatRatio(metrics.sortino)}`, tone: metrics.sharpe >= 1 ? 'positive' : 'neutral', sub: 'Riesgo ajustado' },
    { key: 'hit', label: 'Hit ratio', value: formatPercent(metrics.hitRate), tone: metrics.hitRate >= 0.5 ? 'positive' : 'negative', sub: 'Dias en positivo' },
    { key: 'pf', label: 'Profit factor', value: formatRatio(metrics.profitFactor), tone: metrics.profitFactor >= 1 ? 'positive' : 'negative', sub: 'Ganancias / perdidas' }
  ];

  const monthRows = selectedMonth ? filteredPoints.filter((p) => p.month === selectedMonth) : [];

  const openHelp = (e: React.MouseEvent<HTMLButtonElement>, key: string) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const isSame = helpPopover?.key === key;
    if (isSame) {
      setHelpKey(null);
      setHelpPopover(null);
      return;
    }
    setHelpKey(key);
    setHelpPopover({
      key,
      x: Math.min(window.innerWidth - 340, Math.max(12, rect.left)),
      y: rect.bottom + 8
    });
  };

  return (
    <div className="stats-view stats-pro">
      <div className="chart-toolbar">
        <div>
          <p className="eyebrow">Analitica avanzada</p>
          <h3>Panel estadistico general</h3>
          <p className="stat-sub">Riesgo, rendimiento, distribucion y concentracion por cliente</p>
        </div>
        <div className="stats-period-controls">
          <div className="pill-group">
            <button className={clsx('pill', periodMode === 'annual' && 'active')} onClick={() => setPeriodMode('annual')}>
              Anual
            </button>
            <button className={clsx('pill', periodMode === 'month' && 'active')} onClick={() => setPeriodMode('month')}>
              Mensual
            </button>
          </div>
          {periodMode === 'month' && (
            <div className="select-wrapper stats-month-select">
              <select value={selectedFilterMonth} onChange={(e) => setSelectedFilterMonth(e.target.value)}>
                {availableMonths.map((m) => (
                  <option key={m} value={m}>{monthLabel(m)}</option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      <div className="stats-kpi-grid">
        {kpis.map((k) => (
          <div
            key={k.key}
            className={clsx('stat-card glow stats-kpi-card', k.tone === 'positive' && 'kpi-positive', k.tone === 'negative' && 'kpi-negative')}
          >
            <div className="stats-kpi-top">
              <div className="stat-label">{k.label}</div>
              <button
                className="stats-help-btn stats-info-anchor"
                onClick={(e) => openHelp(e, k.key)}
              >
                i
              </button>
            </div>
            <div className={clsx('stat-value', k.tone === 'positive' && 'positive', k.tone === 'negative' && 'negative')}>
              {k.value}
            </div>
            <div className="stat-sub">{k.sub}</div>
          </div>
        ))}
      </div>

      <div className="stats-chart-grid">
        <div className="chart-card">
          <div className="chart-card-header">
            <div>
              <p className="eyebrow">Patrimonio y caida</p>
              <h4>Equity curve y drawdown</h4>
              <p className="muted">Click en TWR para abrir el detalle mensual.</p>
            </div>
            <div className="stats-header-actions">
              <button
                className="stats-help-btn stats-info-anchor"
                onClick={(e) => openHelp(e, 'equity_card')}
              >
                i
              </button>
              <button className="ghost-btn" onClick={() => setTwrExpanded((v) => !v)}>
                {twrExpanded ? 'Ocultar TWR' : 'Ver TWR'}
              </button>
            </div>
          </div>
          <div style={{ padding: '0 16px 16px' }}>
            <ModernLineChart
              data={chartData.equity}
              color="#0f6d7a"
              height={280}
              valueFormatter={formatCurrency}
              onHover={(text, x, y) => setChartTooltip({ x, y, text, visible: !!text })}
            />
          </div>
          <div style={{ padding: '0 16px 20px' }}>
            <ModernLineChart
              data={chartData.drawdown}
              color="#dc2626"
              height={180}
              valueFormatter={formatPercent}
              onHover={(text, x, y) => setChartTooltip({ x, y, text, visible: !!text })}
            />
          </div>
        </div>

        <div className="chart-card">
          <div className="chart-card-header">
            <div>
              <p className="eyebrow">Flujos y distribucion</p>
              <h4>Flujo neto mensual y retorno diario</h4>
              <p className="muted">Aportes - retiros por mes y frecuencia de retornos.</p>
            </div>
            <div className="stats-header-actions">
              <button
                className="stats-help-btn stats-info-anchor"
                onClick={(e) => openHelp(e, 'flow_card')}
              >
                i
              </button>
              <span className="badge-soft">Riesgo</span>
            </div>
          </div>
          <div style={{ padding: '0 16px 16px' }}>
            <ModernBarChart
              data={chartData.netFlows}
              height={250}
              valueFormatter={formatCurrency}
              onHover={(text, x, y) => setChartTooltip({ x, y, text, visible: !!text })}
            />
          </div>
          <div className="stats-histogram-wrap">
            {metrics.histogramBins.map((b) => {
              const maxCount = Math.max(1, ...metrics.histogramBins.map((x) => x.count));
              const width = `${(b.count / maxCount) * 100}%`;
              return (
                <div key={b.label} className="stats-hist-row">
                  <span>{b.label}</span>
                  <div className="stats-hist-track">
                    <div className="stats-hist-bar" style={{ width }} />
                  </div>
                  <strong>{b.count}</strong>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="stats-chart-grid">
        <div className="chart-card">
          <div className="chart-card-header">
            <div>
              <p className="eyebrow">Seguimiento mensual</p>
              <h4>Evolucion de patrimonio por cierre de mes</h4>
              <p className="muted">Vista de tendencia mensual para comparar rapido cada cierre.</p>
            </div>
            <button
              className="stats-help-btn stats-info-anchor"
              onClick={(e) => openHelp(e, 'monthly_equity_card')}
            >
              i
            </button>
          </div>
          <div style={{ padding: '0 16px 16px' }}>
            <ModernLineChart
              data={chartData.monthlyEquity}
              color="#0b4f6c"
              height={280}
              valueFormatter={formatCurrency}
              onHover={(text, x, y) => setChartTooltip({ x, y, text, visible: !!text })}
            />
          </div>
        </div>

        <div className="chart-card">
          <div className="chart-card-header">
            <div>
              <p className="eyebrow">Detalle mensual</p>
              <h4>Resumen mensual global</h4>
              <p className="muted">Incluye rendimiento, flujos y cierre de patrimonio.</p>
            </div>
            <button
              className="stats-help-btn stats-info-anchor"
              onClick={(e) => openHelp(e, 'monthly_table_card')}
            >
              i
            </button>
          </div>
          <div className="data-table compact">
            <div className="table-header" style={{ gridTemplateColumns: '1.1fr 1fr 0.9fr 1fr 1fr 1fr 0.9fr' }}>
              <div>Mes</div>
              <div>Beneficio</div>
              <div>Rentab.</div>
              <div>Aportes</div>
              <div>Retiros</div>
              <div>Flujo neto</div>
              <div>Saldo</div>
            </div>
            {metrics.monthly.length === 0 && <div className="table-row"><div>Sin datos mensuales</div></div>}
            {metrics.monthly.map((m) => (
              <div className="table-row" key={m.month} style={{ gridTemplateColumns: '1.1fr 1fr 0.9fr 1fr 1fr 1fr 0.9fr' }}>
                <div>{monthLabel(m.month)}</div>
                <div className={clsx(m.profit >= 0 ? 'positive' : 'negative')}>{formatCurrency(m.profit)}</div>
                <div className={clsx(m.returnPct >= 0 ? 'positive' : 'negative')}>{formatPercent(m.returnPct)}</div>
                <div>{formatCurrency(m.increments)}</div>
                <div>{formatCurrency(m.decrements)}</div>
                <div className={clsx((m.increments - m.decrements) >= 0 ? 'positive' : 'negative')}>
                  {formatCurrency(m.increments - m.decrements)}
                </div>
                <div>{formatCurrency(m.end)}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="stats-chart-grid">
        <div className="chart-card">
          <div className="chart-card-header">
            <div>
              <p className="eyebrow">Heatmap mensual</p>
              <h4>Retorno mensual y TWR</h4>
              <p className="muted">Pulsa un mes para ver el detalle diario.</p>
            </div>
            <button
              className="stats-help-btn stats-info-anchor"
              onClick={(e) => openHelp(e, 'heatmap_card')}
            >
              i
            </button>
          </div>
          <div className="stats-heatmap">
            {metrics.monthly.map((m) => {
              const intensity = Math.min(1, Math.abs(m.returnPct) / 0.08);
              const bg = m.returnPct >= 0
                ? `rgba(5,150,105,${0.15 + intensity * 0.65})`
                : `rgba(220,38,38,${0.15 + intensity * 0.65})`;

              return (
                <button key={m.month} className="stats-heat-cell" style={{ background: bg }} onClick={() => setSelectedMonth(m.month)}>
                  <span>{monthLabel(m.month)}</span>
                  <strong>{formatPercent(m.returnPct)}</strong>
                  <small>Simple {formatPercent(m.simpleReturnPct)}</small>
                </button>
              );
            })}
            {metrics.monthly.length === 0 && <p className="muted" style={{ margin: 0 }}>Sin datos mensuales en este rango.</p>}
          </div>
        </div>

        <div className="chart-card">
          <div className="chart-card-header">
            <div>
              <p className="eyebrow">Waterfall y operativa</p>
              <h4>Descomposicion del crecimiento</h4>
            </div>
            <button
              className="stats-help-btn stats-info-anchor"
              onClick={(e) => openHelp(e, 'waterfall_card')}
            >
              i
            </button>
          </div>
          <div className="stats-waterfall">
            <div className="stats-water-row"><span>Saldo inicial</span><strong>{formatCurrency(metrics.startBalance)}</strong></div>
            <div className="stats-water-row"><span>Aportes</span><strong className="positive">+{formatCurrency(metrics.increments)}</strong></div>
            <div className="stats-water-row"><span>Retiros</span><strong className="negative">-{formatCurrency(metrics.decrements)}</strong></div>
            <div className="stats-water-row"><span>Rendimiento puro</span><strong className={clsx(metrics.performanceContribution >= 0 ? 'positive' : 'negative')}>{formatCurrency(metrics.performanceContribution)}</strong></div>
            <div className="stats-water-row total"><span>Saldo final</span><strong>{formatCurrency(metrics.endBalance)}</strong></div>
          </div>
          <div className="stats-mini-kpis">
            <div><span>Mov. hoy</span><strong>+{formatCurrency(metrics.movementToday.increment)} / -{formatCurrency(metrics.movementToday.decrement)}</strong></div>
            <div><span>Mov. 7 dias</span><strong>+{formatCurrency(metrics.movementWeek.increment)} / -{formatCurrency(metrics.movementWeek.decrement)}</strong></div>
            <div><span>Concentracion Top 3</span><strong>{formatPercent(metrics.top3Concentration)}</strong></div>
            <div><span>Duracion max DD</span><strong>{metrics.longestDrawdownDuration} dias</strong></div>
          </div>
        </div>
      </div>

      <div className="stats-chart-grid">
        <div className="chart-card">
          <div className="chart-card-header">
            <div>
              <p className="eyebrow">Ranking de clientes</p>
              <h4>Top por balance y laggards por P&L</h4>
            </div>
            <button
              className="stats-help-btn stats-info-anchor"
              onClick={(e) => openHelp(e, 'ranking_card')}
            >
              i
            </button>
          </div>
          <div className="stats-rank-grid">
            <div>
              <p className="stats-rank-title">Top balance</p>
              {metrics.topClients.map((c) => (
                <div key={c.id} className="stats-rank-row">
                  <span>{c.name}</span>
                  <strong>{formatCurrency(c.balance)}</strong>
                </div>
              ))}
            </div>
            <div>
              <p className="stats-rank-title">Bottom P&L acumulado</p>
              {metrics.laggards.map((c) => (
                <div key={c.id} className="stats-rank-row">
                  <span>{c.name}</span>
                  <strong className={clsx(c.cumulative >= 0 ? 'positive' : 'negative')}>{formatCurrency(c.cumulative)}</strong>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="chart-card">
          <div className="chart-card-header">
            <div>
              <p className="eyebrow">Alertas e insights</p>
              <h4>Lectura automatica del periodo</h4>
            </div>
            <button
              className="stats-help-btn stats-info-anchor"
              onClick={(e) => openHelp(e, 'alerts_card')}
            >
              i
            </button>
          </div>
          <div className="stats-alerts">
            {metrics.alerts.map((a, idx) => (
              <div key={`${a.text}-${idx}`} className={clsx('stats-alert', `alert-${a.level}`)}>
                {a.text}
              </div>
            ))}
          </div>
          <div className="stats-insights">
            {metrics.insights.map((text, idx) => (
              <p key={`${text}-${idx}`}>{text}</p>
            ))}
            <p>Sin cierre de dia: {metrics.missingClosures} | Retornos extremos: {metrics.extremeReturns} | Clientes sin email: {metrics.clientsNoEmail}</p>
            <p>Mejor dia: {metrics.bestDay ? `${metrics.bestDay.label} (${formatCurrency(metrics.bestDay.profit)})` : '-'} | Peor dia: {metrics.worstDay ? `${metrics.worstDay.label} (${formatCurrency(metrics.worstDay.profit)})` : '-'}</p>
            <p>Mejor mes: {metrics.bestMonth ? `${monthLabel(metrics.bestMonth.month)} (${formatCurrency(metrics.bestMonth.profit)})` : '-'} | Peor mes: {metrics.worstMonth ? `${monthLabel(metrics.worstMonth.month)} (${formatCurrency(metrics.worstMonth.profit)})` : '-'}</p>
          </div>
        </div>
      </div>

      {twrExpanded && (
        <div className="twr-detail glass-card" style={{ marginBottom: 16, padding: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h4 style={{ margin: 0 }}>Detalle TWR por mes</h4>
            <button className="ghost-btn" onClick={() => setTwrExpanded(false)}>Cerrar</button>
          </div>
          <div className="data-table compact">
            <div className="table-header">
              <div>Mes</div>
              <div>TWR</div>
              <div>Dias con datos</div>
            </div>
            {twrData.monthly.length === 0 && <div className="table-row"><div>Sin datos</div></div>}
            {twrData.monthly.map((m) => (
              <div className="table-row" key={m.month}>
                <div>{monthLabel(m.month)}</div>
                <div className={clsx(m.twr >= 0 ? 'positive' : 'negative')}>{formatPercent(m.twr)}</div>
                <div>{m.periods.length}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {selectedMonth && (
        <div className="client-analytics-overlay" onClick={() => setSelectedMonth(null)}>
          <div className="client-analytics-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Detalle diario de {monthLabel(selectedMonth)}</h3>
              <button onClick={() => setSelectedMonth(null)}>x</button>
            </div>
            <div className="data-table compact">
              <div className="table-header">
                <div>Fecha</div>
                <div>Incr.</div>
                <div>Decr.</div>
                <div>Beneficio</div>
                <div>Retorno</div>
                <div>Saldo</div>
              </div>
              {monthRows.map((r) => (
                <div className="table-row" key={r.iso}>
                  <div>{r.label}</div>
                  <div>{formatCurrency(r.increment)}</div>
                  <div>{formatCurrency(r.decrement)}</div>
                  <div className={clsx(r.profit >= 0 ? 'positive' : 'negative')}>{formatCurrency(r.profit)}</div>
                  <div className={clsx(r.ret >= 0 ? 'positive' : 'negative')}>{formatPercent(r.ret)}</div>
                  <div>{formatCurrency(r.equity)}</div>
                </div>
              ))}
              {monthRows.length === 0 && <div className="table-row"><div>Sin datos para este mes</div></div>}
            </div>
          </div>
        </div>
      )}

      {chartTooltip.visible && (
        <div className="chart-tooltip" style={{ left: chartTooltip.x + 12, top: chartTooltip.y + 12 }}>
          {chartTooltip.text}
        </div>
      )}
      {helpPopover && helpKey && createPortal(
        <div
          className="stats-global-help"
          style={{ left: helpPopover.x, top: helpPopover.y }}
        >
          {helpTexts[helpKey]}
        </div>,
        document.body
      )}
    </div>
  );
}
function ModernBarChart({
  data,
  height = 300,
  onHover,
  valueFormatter = formatCurrency
}: {
  data: { label: string; value: number }[];
  height?: number;
  onHover: (text: string, x: number, y: number) => void;
  valueFormatter?: (v?: number | null) => string;
}) {
  const width = 920;
  const margin = { top: 16, right: 20, bottom: 64, left: 84 };
  const plotW = width - margin.left - margin.right;
  const plotH = height - margin.top - margin.bottom;

  if (!data.length) {
    return (
      <div style={{ height, display: 'grid', placeItems: 'center', color: '#64748b', fontSize: 13 }}>
        Sin datos para mostrar.
      </div>
    );
  }

  const values = data.map((d) => d.value);
  const minVal = Math.min(0, ...values);
  const maxVal = Math.max(0, ...values);
  const rawRange = maxVal - minVal;
  const range = rawRange > 0 ? rawRange : Math.max(1, Math.abs(maxVal) || 1);
  const yFor = (value: number) => margin.top + (1 - (value - minVal) / range) * plotH;
  const zeroY = yFor(0);
  const tickCount = 5;
  const ticks = Array.from({ length: tickCount }, (_, i) => maxVal - (i / (tickCount - 1)) * range);
  const slotW = plotW / Math.max(1, data.length);
  const barW = Math.max(12, Math.min(34, slotW * 0.58));
  const labelStep = data.length > 10 ? 2 : 1;

  return (
    <div style={{ height, width: '100%' }}>
      <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: '100%', display: 'block' }}>
        {ticks.map((tick, i) => {
          const y = yFor(tick);
          return (
            <g key={`tick-${i}`}>
              <line x1={margin.left} y1={y} x2={margin.left + plotW} y2={y} stroke="rgba(14,165,233,0.12)" />
              <text x={margin.left - 10} y={y + 4} textAnchor="end" fontSize="11" fill="#64748b">
                {valueFormatter(tick)}
              </text>
            </g>
          );
        })}

        <line x1={margin.left} y1={zeroY} x2={margin.left + plotW} y2={zeroY} stroke="rgba(100,116,139,0.65)" strokeWidth="1.4" />

        {data.map((item, i) => {
          const xCenter = margin.left + slotW * i + slotW / 2;
          const yTop = yFor(Math.max(0, item.value));
          const yBottom = yFor(Math.min(0, item.value));
          const rectY = Math.min(yTop, yBottom);
          const rectH = Math.max(2, Math.abs(yBottom - yTop));
          const isNegative = item.value < 0;
          const fill = isNegative ? '#ef4444' : '#0ea5e9';
          return (
            <g
              key={`bar-${item.label}-${i}`}
              onMouseMove={(e) => onHover(`${item.label}: ${valueFormatter(item.value)}`, e.clientX, e.clientY - 12)}
              onMouseLeave={() => onHover('', 0, 0)}
              style={{ cursor: 'pointer' }}
            >
              <rect x={xCenter - barW / 2} y={rectY} width={barW} height={rectH} rx={8} fill={fill} opacity={0.9} />
              {i % labelStep === 0 || i === data.length - 1 ? (
                <text x={xCenter} y={height - 16} textAnchor="middle" fontSize="10.5" fill="#334155">
                  {item.label}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
function ModernLineChart({
  data,
  color = '#0ea5e9',
  height = 280,
  onHover,
  valueFormatter = formatCurrency
}: {
  data: { label: string; value: number }[];
  color?: string;
  height?: number;
  onHover: (text: string, x: number, y: number) => void;
  valueFormatter?: (v?: number | null) => string;
}) {
  const width = 920;
  const margin = { top: 16, right: 20, bottom: 60, left: 84 };
  const plotW = width - margin.left - margin.right;
  const plotH = height - margin.top - margin.bottom;

  if (!data.length) {
    return (
      <div style={{ height, display: 'grid', placeItems: 'center', color: '#64748b', fontSize: 13 }}>
        Sin datos para mostrar.
      </div>
    );
  }

  const values = data.map((d) => d.value);
  const minVal = Math.min(0, ...values);
  const maxVal = Math.max(...values, 0.000001);
  const range = Math.max(0.000001, maxVal - minVal);
  const yFor = (value: number) => margin.top + (1 - (value - minVal) / range) * plotH;
  const xFor = (index: number) =>
    data.length > 1 ? margin.left + (index / (data.length - 1)) * plotW : margin.left + plotW / 2;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => minVal + t * range);
  const points = data.map((row, i) => ({ x: xFor(i), y: yFor(row.value), label: row.label, value: row.value }));
  const pathD = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
  const areaD =
    points.length > 1
      ? `${pathD} L ${points[points.length - 1].x} ${margin.top + plotH} L ${points[0].x} ${margin.top + plotH} Z`
      : '';
  const labelStep = data.length > 10 ? 2 : 1;

  return (
    <div style={{ width: '100%', height }}>
      <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: '100%', display: 'block' }}>
        {ticks.map((tick, i) => {
          const y = yFor(tick);
          return (
            <g key={`tick-${i}`}>
              <line x1={margin.left} y1={y} x2={margin.left + plotW} y2={y} stroke="rgba(14,165,233,0.12)" />
              <text x={margin.left - 10} y={y + 4} textAnchor="end" fontSize="11" fill="#64748b">
                {valueFormatter(tick)}
              </text>
            </g>
          );
        })}

        {areaD ? <path d={areaD} fill={color} opacity={0.12} /> : null}
        <path d={pathD} fill="none" stroke={color} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />

        {points.map((point, i) => (
          <g key={`point-${i}`}>
            <circle
              cx={point.x}
              cy={point.y}
              r="6"
              fill={color}
              stroke="#fff"
              strokeWidth="2"
              onMouseMove={(e) => onHover(`${point.label}: ${valueFormatter(point.value)}`, e.clientX, e.clientY - 12)}
              onMouseLeave={() => onHover('', 0, 0)}
              style={{ cursor: 'pointer' }}
            />
            {i % labelStep === 0 || i === points.length - 1 ? (
              <text x={point.x} y={height - 16} textAnchor="middle" fontSize="10.5" fill="#334155">
                {point.label}
              </text>
            ) : null}
          </g>
        ))}
      </svg>
    </div>
  );
}

function extractPastedValues(raw: string) {
  return raw
    .split(/[\r\n\t]+/)
    .map((value) => value.trim())
    .filter((value) => value !== '');
}

function CurrencyCell({
  value,
  onChange,
  cellId,
  onTabNext,
  fallbackValueOnEmptyTab,
  onBulkPaste
}: {
  value: number | undefined;
  onChange: (v: number | undefined) => void;
  cellId?: string;
  onTabNext?: () => void;
  fallbackValueOnEmptyTab?: number;
  onBulkPaste?: (values: Array<number | undefined>) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (editing) { setText(formatCurrency(value).replace('€', '').trim()); setTimeout(() => ref.current?.select(), 10); } }, [editing, value]);
  const save = (options?: { useFallbackOnEmpty?: boolean }) => {
    const normalizedText = text.replace('€', '').trim();
    const isEmpty = normalizedText === '' || normalizedText === '-';
    const parsedValue = parseNumberEs(isEmpty ? '' : normalizedText);
    const nextValue =
      isEmpty && options?.useFallbackOnEmpty && fallbackValueOnEmptyTab !== undefined
        ? fallbackValueOnEmptyTab
        : parsedValue;
    onChange(nextValue);
    setEditing(false);
  };
  if (editing) {
    return (
      <input
        ref={ref}
        className="cell-input"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onPaste={(e) => {
          if (!onBulkPaste) return;
          const values = extractPastedValues(e.clipboardData.getData('text/plain'))
            .map((entry) => parseNumberEs(entry.replace('€', '').trim()));
          if (values.length <= 1) return;
          e.preventDefault();
          onBulkPaste(values);
          setEditing(false);
        }}
        onBlur={() => save()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            save();
          } else if (e.key === 'Escape') {
            setEditing(false);
          } else if (e.key === 'Tab' && !e.shiftKey && onTabNext) {
            e.preventDefault();
            save({ useFallbackOnEmpty: true });
            window.setTimeout(() => onTabNext(), 0);
          }
        }}
      />
    );
  }
  return <span data-final-cell={cellId} className="cell-content currency" onClick={() => setEditing(true)}>{formatCurrency(value)}</span>;
}

function PercentCell({
  value,
  onChange,
  onBulkPaste
}: {
  value: number | undefined;
  onChange: (v: number | undefined) => void;
  onBulkPaste?: (values: Array<number | undefined>) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editing) return;
    setText(value === undefined ? '' : formatNumberEs(value * 100));
    setTimeout(() => ref.current?.select(), 10);
  }, [editing, value]);

  const save = () => {
    const normalizedText = text.trim().replace('%', '');
    const parsedValue = parseNumberEs(normalizedText);
    onChange(parsedValue === undefined ? undefined : parsedValue / 100);
    setEditing(false);
  };

  if (editing) {
    return (
      <input
        ref={ref}
        className="cell-input"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onPaste={(e) => {
          if (!onBulkPaste) return;
          const values = extractPastedValues(e.clipboardData.getData('text/plain'))
            .map((entry) => {
              const parsedValue = parseNumberEs(entry.replace('%', '').trim());
              return parsedValue === undefined ? undefined : parsedValue / 100;
            });
          if (values.length <= 1) return;
          e.preventDefault();
          onBulkPaste(values);
          setEditing(false);
        }}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === 'Tab') {
            if (e.key === 'Tab') {
              e.preventDefault();
            }
            save();
          } else if (e.key === 'Escape') {
            setEditing(false);
          }
        }}
      />
    );
  }

  return <span className="cell-content currency" onClick={() => setEditing(true)}>{formatPercent(value)}</span>;
}

function AutosaveIndicator({ status }: { status: string }) {
  if (status === 'idle' || status === 'success') return null;
  const label = status === 'saving' ? 'Guardando…' : status === 'dirty' ? 'Pendiente' : 'Error';
  return <span className={clsx('badge', `status-${status}`)}>{label}</span>;
}

function ClientDropdown({ selected, onSelect }: { selected: string; onSelect: (c: string) => void }) {
  return (
    <div className="client-dropdown glass-card fade-in" style={{ padding: '16px 20px', maxWidth: 320 }}>
      <div className="eyebrow" style={{ marginBottom: 8 }}>Selecciona vista</div>
      <div className="select-wrapper">
        <select value={selected} onChange={(e) => onSelect(e.target.value)}>
          <option value={GENERAL_OPTION}>General</option>
          {CLIENTS.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
      </div>
    </div>
  );
}

function HeroHeader({ today }: { today: string }) {
  return (
    <section className="hero glass-card fade-in">
      <div>
        <div className="eyebrow">Panel diario · {today}</div>
        <h1>Portfolio Manager</h1>
        <p className="hero-copy">Controla rentabilidad diaria, movimientos por cliente y guarda cambios automáticamente.</p>
      </div>
    </section>
  );
}

function DailyGrid({
  focusDate,
  setFocusDate,
  contacts,
  onOpenMonthlyReturnTool,
  latestMonthlyCoverageGap
}: {
  focusDate: string;
  setFocusDate: (d: string) => void;
  contacts: Record<string, ContactInfo>;
  onOpenMonthlyReturnTool: () => void;
  latestMonthlyCoverageGap?: { month: string; missingClientIds: string[] };
}) {
  type MovementTooltipState = {
    x: number;
    y: number;
    kind: 'increment' | 'decrement';
    dateLabel: string;
    items: { name: string; amount: number }[];
    total: number;
  };
  const { snapshot, monthlyHistoryByClient } = usePortfolioStore();
  const setDayFinal = usePortfolioStore((s) => s.setDayFinal);
  const rows = useMemo(() => [...snapshot.dailyRows], [snapshot.dailyRows]);
  const tableRef = useRef<HTMLTableElement>(null);
  const [tooltip, setTooltip] = useState<MovementTooltipState | null>(null);

  const focusNextEditableFinalCell = (currentIso: string) => {
    const currentIndex = rows.findIndex((row) => row.iso === currentIso);
    if (currentIndex < 0) return;

    const nextRow = rows.slice(currentIndex + 1).find((row) => !row.isWeekend);
    if (!nextRow) return;

    setFocusDate(nextRow.iso);
    window.setTimeout(() => {
      const target = tableRef.current?.querySelector<HTMLElement>(`[data-final-cell="${nextRow.iso}"]`);
      target?.click();
    }, 40);
  };

  const getPreviousFinalValue = (currentIso: string) => {
    const currentIndex = rows.findIndex((row) => row.iso === currentIso);
    if (currentIndex <= 0) return undefined;

    for (let index = currentIndex - 1; index >= 0; index -= 1) {
      const previousValue = rows[index].final;
      if (previousValue !== undefined && !Number.isNaN(previousValue)) {
        return previousValue;
      }
    }

    return undefined;
  };

  useEffect(() => {
    if (!tableRef.current || !focusDate) return;
    const row = tableRef.current.querySelector<HTMLTableRowElement>(`tr[data-iso='${focusDate}']`);
    if (row) {
      row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [focusDate, rows.length]);

  const getMovementClients = (iso: string, type: 'increment' | 'decrement') => {
    const clients: { name: string; amount: number }[] = [];
    getPortfolioClients().forEach((c) => {
      const row = snapshot.clientRowsById[c.id]?.find((r) => r.iso === iso);
      const amount = type === 'increment' ? row?.increment : row?.decrement;
      if (amount && amount !== 0) {
        const ct = contacts[c.id];
        const fullName = `${ct?.name ?? ''} ${ct?.surname ?? ''}`.trim();
        const displayName = fullName || c.name;
        clients.push({ name: displayName, amount });
      }
    });
    return clients;
  };

  const showValue = (v?: number) => (v === undefined ? '-' : formatCurrency(v));
  const showPercent = (v?: number) => (v === undefined ? '-' : formatPercent(v));
  const getDisplayProfitPct = (row: typeof rows[number]) => {
    const month = row.iso.slice(0, 7);
    const isMonthEnd = dayjs(row.iso).endOf('month').format('YYYY-MM-DD') === row.iso;
    return isMonthEnd ? getConsensusMonthlyReturn(monthlyHistoryByClient, month) ?? row.profitPct : row.profitPct;
  };
  const showMovementTooltip = (
    e: React.MouseEvent<HTMLTableCellElement>,
    data: Omit<MovementTooltipState, 'x' | 'y'>
  ) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setTooltip({
      x: rect.left,
      y: rect.bottom + 6,
      ...data
    });
  };
  return (
    <div className="glass-card grid-card fade-in">
      <div className="grid-header">
        <div>
          <div className="eyebrow">General</div>
          <h2>Grid diario</h2>
          <p className="grid-copy">Valores finales, beneficio y % de cada día.</p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          {latestMonthlyCoverageGap && (
            <button
              type="button"
              className="ghost-btn"
              onClick={onOpenMonthlyReturnTool}
              style={{
                padding: '6px 10px',
                borderColor: 'rgba(249,115,22,0.35)',
                color: '#c2410c',
                background: 'rgba(249,115,22,0.08)'
              }}
            >
              Falta {monthLabel(latestMonthlyCoverageGap.month)} · {latestMonthlyCoverageGap.missingClientIds.length}
            </button>
          )}
          <div className="pill-group">
            <button type="button" className="pill active" onClick={onOpenMonthlyReturnTool}>
              Rentab. mensual
            </button>
          </div>
          <span className="badge">{rows.length} días</span>
        </div>
      </div>
      <div className="table-scroll general-grid-scroll">
        <table ref={tableRef}>
          <thead><tr><th>Fecha</th><th>Incr.</th><th>Decr.</th><th>Inicial</th><th>Final</th><th>Beneficio</th><th>%</th><th>Acumulado</th></tr></thead>
          <tbody>
            {rows.map(r => (
              <tr
                key={r.iso}
                data-iso={r.iso}
                className={clsx(focusDate === r.iso && 'focus', r.isWeekend && 'weekend')}
                onClick={() => setFocusDate(r.iso)}
              >
                <td><span>{r.label}</span><small>{r.weekday}</small><small>{r.iso.slice(0, 4)}</small></td>
                <td
                  onMouseEnter={(e) => {
                    const clients = getMovementClients(r.iso, 'increment');
                    const total = r.increments ?? 0;
                    if (total !== 0) {
                      showMovementTooltip(e, {
                        kind: 'increment',
                        dateLabel: r.label,
                        items: clients,
                        total
                      });
                    }
                  }}
                  onMouseLeave={() => setTooltip(null)}
                  style={{ cursor: r.increments ? 'pointer' : 'default' }}
                >
                  {showValue(r.increments)}
                </td>
                <td
                  onMouseEnter={(e) => {
                    const clients = getMovementClients(r.iso, 'decrement');
                    const total = r.decrements ?? 0;
                    if (total !== 0) {
                      showMovementTooltip(e, {
                        kind: 'decrement',
                        dateLabel: r.label,
                        items: clients,
                        total
                      });
                    }
                  }}
                  onMouseLeave={() => setTooltip(null)}
                  style={{ cursor: r.decrements ? 'pointer' : 'default' }}
                >
                  {showValue(r.decrements)}
                </td>
                <td>{showValue(r.initial)}</td>
                <td>
                  {r.isWeekend ? (
                    showValue(r.final)
                  ) : (
                    <CurrencyCell
                      cellId={r.iso}
                      value={r.final}
                      onChange={(v) => setDayFinal(r.iso, v)}
                      onTabNext={() => focusNextEditableFinalCell(r.iso)}
                      fallbackValueOnEmptyTab={getPreviousFinalValue(r.iso)}
                    />
                  )}
                </td>
                <td className={clsx(r.profit !== undefined && r.profit >= 0 ? 'profit' : 'loss')}>{showValue(r.profit)}</td>
                <td className={clsx(getDisplayProfitPct(r) !== undefined && (getDisplayProfitPct(r) ?? 0) >= 0 ? 'profit' : 'loss')}>
                  {showPercent(getDisplayProfitPct(r))}
                </td>
                <td>{showValue(r.cumulativeProfit)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {tooltip && createPortal(
        <div
          className={clsx('movement-tooltip', tooltip.kind === 'increment' ? 'movement-tooltip-inc' : 'movement-tooltip-dec')}
          style={{ position: 'fixed', top: tooltip.y, left: tooltip.x, zIndex: 2147483647 }}
        >
          <div className="movement-tooltip-header">
            <span className="movement-tooltip-title">{tooltip.kind === 'increment' ? 'Incrementos' : 'Decrementos'}</span>
            <span className="movement-tooltip-date">{tooltip.dateLabel}</span>
          </div>
          <div className="movement-tooltip-body">
            {tooltip.items.length > 0 ? tooltip.items.map((item) => (
              <div className="movement-tooltip-row" key={`${item.name}-${item.amount}`}>
                <span className="movement-tooltip-client">{item.name}</span>
                <span className="movement-tooltip-amount">{formatCurrency(item.amount)}</span>
              </div>
            )) : (
              <div className="movement-tooltip-row">
                <span className="movement-tooltip-client">Sin detalle por cliente</span>
                <span className="movement-tooltip-amount">-</span>
              </div>
            )}
          </div>
          <div className="movement-tooltip-footer">
            <span>Total</span>
            <strong>{formatCurrency(tooltip.total)}</strong>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}

function monthLabel(isoMonth: string): string {
  const months = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
  const [year, month] = isoMonth.split('-');
  return `${months[parseInt(month) - 1]} ${year}`;
}

function formatClientDisplayName(clientId: string, contacts: Record<string, ContactInfo>) {
  return getClientDisplayName(clientId, contacts);
}

function hasClientMetadata(contact: ContactInfo) {
  return Object.values(contact).some((value) => typeof value === 'string' && value.trim() !== '');
}

function BulkMonthlyReturnModal({
  open,
  onClose,
  clientIds,
  month,
  onMonthChange,
  returnText,
  onReturnTextChange,
  selectedClientIds,
  onToggleClient,
  onSelectAll,
  onClear,
  onSelectMissing,
  onApply,
  contacts,
  months,
  missingClientIdsForMonth,
  monthlyReturnByClient,
  overrideReturnTextByClient,
  onOverrideReturnTextChange,
  latestCoverageGap,
  generalMonthFinal
}: {
  open: boolean;
  onClose: () => void;
  clientIds: string[];
  month: string;
  onMonthChange: (value: string) => void;
  returnText: string;
  onReturnTextChange: (value: string) => void;
  selectedClientIds: string[];
  onToggleClient: (clientId: string) => void;
  onSelectAll: () => void;
  onClear: () => void;
  onSelectMissing: () => void;
  onApply: () => void;
  contacts: Record<string, ContactInfo>;
  months: string[];
  missingClientIdsForMonth: string[];
  monthlyReturnByClient: Record<string, number | undefined>;
  overrideReturnTextByClient: Record<string, string>;
  onOverrideReturnTextChange: (clientId: string, value: string) => void;
  latestCoverageGap?: { month: string; missingClientIds: string[] };
  generalMonthFinal?: number;
}) {
  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 760 }}>
        <div className="modal-header">
          <strong>Aplicar rentabilidad mensual</strong>
          <button onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          <p className="muted" style={{ marginTop: 0 }}>
            Aplica una rentabilidad mensual a varios clientes. Para esos clientes, ese mes se calculará desde la rentabilidad indicada.
          </p>
          {latestCoverageGap && (
            <div
              style={{
                marginBottom: 12,
                padding: '10px 12px',
                borderRadius: 12,
                border: '1px solid rgba(234, 88, 12, 0.18)',
                background: 'rgba(249, 115, 22, 0.08)',
                fontSize: 12,
                color: '#9a3412'
              }}
            >
              Falta histórico mensual en {monthLabel(latestCoverageGap.month)} para {latestCoverageGap.missingClientIds.length} cliente(s).
            </div>
          )}
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: '200px 200px auto' }}>
            <label style={{ display: 'grid', gap: 6 }}>
              <span>Mes</span>
              <select value={month} onChange={(e) => onMonthChange(e.target.value)}>
                {months.map((item) => (
                  <option key={item} value={item}>{monthLabel(item)}</option>
                ))}
              </select>
            </label>
            <label style={{ display: 'grid', gap: 6 }}>
              <span>Rentabilidad %</span>
              <input
                value={returnText}
                onChange={(e) => onReturnTextChange(e.target.value)}
                placeholder="3,54"
              />
            </label>
            <div style={{ display: 'flex', alignItems: 'end', gap: 8 }}>
              <button className="ghost-btn" type="button" onClick={onSelectAll}>
                Seleccionar todos
              </button>
              <button className="ghost-btn" type="button" onClick={onSelectMissing} disabled={missingClientIdsForMonth.length === 0}>
                Solo pendientes
              </button>
              <button className="ghost-btn" type="button" onClick={onClear}>
                Limpiar
              </button>
            </div>
          </div>
          <div style={{ marginTop: 12, fontSize: 12, color: '#64748b' }}>
            {missingClientIdsForMonth.length > 0 ? (
              <>
                Pendientes en {monthLabel(month)}:{' '}
                <strong>
                  {missingClientIdsForMonth.map((clientId) => formatClientDisplayName(clientId, contacts)).join(', ')}
                </strong>
              </>
            ) : (
              <>Todos los clientes ya tienen histórico mensual para {monthLabel(month)}.</>
            )}
          </div>
          {generalMonthFinal !== undefined && (
            <div style={{ marginTop: 8, fontSize: 12, color: '#64748b' }}>
              Final general de cierre para {monthLabel(month)}: <strong>{formatCurrency(generalMonthFinal)}</strong>. Si bloqueas clientes con rentabilidad mensual, cualquier diferencia se reparte solo entre los no bloqueados.
            </div>
          )}
          <div style={{ marginTop: 10, fontSize: 12, color: '#0f172a' }}>
            Seleccionados: <strong>{selectedClientIds.length}</strong> de <strong>{clientIds.length}</strong>
          </div>

          <div className="data-table compact" style={{ marginTop: 16, maxHeight: 360, overflow: 'auto' }}>
            <div className="table-header" style={{ gridTemplateColumns: '88px 1fr 120px 130px 120px' }}>
              <div>Tick</div>
              <div>Cliente</div>
              <div>Actual</div>
              <div>Excepcion %</div>
              <div>Estado</div>
            </div>
            {clientIds.map((clientId) => {
              const label = formatClientDisplayName(clientId, contacts);
              const checked = selectedClientIds.includes(clientId);
              const isMissing = missingClientIdsForMonth.includes(clientId);
              const currentReturn = monthlyReturnByClient[clientId];
              const overrideText = overrideReturnTextByClient[clientId] ?? '';
              return (
                <label
                  key={clientId}
                  className="table-row"
                  style={{
                    gridTemplateColumns: '88px 1fr 120px 130px 120px',
                    alignItems: 'center',
                    cursor: 'pointer',
                    padding: '10px 0',
                    borderRadius: 12,
                    background: checked ? 'rgba(15, 109, 122, 0.08)' : 'transparent'
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span
                      aria-hidden="true"
                      style={{
                        width: 20,
                        height: 20,
                        borderRadius: 6,
                        border: checked ? '1px solid #0f6d7a' : '1px solid rgba(15, 109, 122, 0.28)',
                        background: checked ? '#0f6d7a' : '#ffffff',
                        color: '#ffffff',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: 13,
                        fontWeight: 800,
                        boxShadow: checked ? '0 4px 10px rgba(15,109,122,0.18)' : 'none'
                      }}
                    >
                      {checked ? '✓' : ''}
                    </span>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => onToggleClient(clientId)}
                      style={{ width: 18, height: 18, accentColor: '#0f6d7a' }}
                    />
                  </span>
                  <span>{label}</span>
                  <span style={{ fontWeight: 700, color: currentReturn === undefined ? '#94a3b8' : '#0f172a' }}>
                    {currentReturn === undefined ? '-' : `${(currentReturn * 100).toFixed(2)}%`}
                  </span>
                  <input
                    value={overrideText}
                    onClick={(event) => event.stopPropagation()}
                    onChange={(event) => onOverrideReturnTextChange(clientId, event.target.value)}
                    placeholder="General"
                    style={{ width: 104, padding: '8px 10px', borderRadius: 10 }}
                  />
                  <span className={clsx('badge-soft')} style={isMissing ? { background: 'rgba(249,115,22,0.12)', color: '#c2410c' } : undefined}>
                    {isMissing ? 'Pendiente' : 'Rellenado'}
                  </span>
                </label>
              );
            })}
          </div>
        </div>
        <div className="modal-actions">
          <button className="ghost-btn" onClick={onClose}>Cancelar</button>
          <button className="primary" onClick={onApply}>Aplicar</button>
        </div>
      </div>
    </div>
  );
}

function ClientPanel({ clientId, focusDate, contacts, setAlertMessage, canPreviewClientReport }: {
  clientId: string;
  focusDate: string;
  contacts: Record<string, ContactInfo>;
  setAlertMessage: React.Dispatch<React.SetStateAction<string | null>>;
  canPreviewClientReport: boolean;
}) {
  const { snapshot } = usePortfolioStore();
  const setClientMovement = usePortfolioStore((s) => s.setClientMovement);
  const setClientMonthlyHistory = usePortfolioStore((s) => s.setClientMonthlyHistory);
  const monthlyHistory = usePortfolioStore((s) => s.monthlyHistoryByClient[clientId] ?? {});
  const clientMovements = usePortfolioStore((s) => s.movementsByClient[clientId]);
  const clientRows = useMemo(() => snapshot.clientRowsById[clientId] || [], [snapshot, clientId]);
  const withdrawalCommissionByIso = useMemo(
    () => new Map(
      getWithdrawalCommissions(clientMovements, getCommissionRate(clientId, loadCommissionRates()))
        .map((withdrawal) => [withdrawal.iso, withdrawal])
    ),
    [clientId, clientMovements]
  );
  // Al apuntar una retirada, avisa de si genera comision o de cuanto capital falta por recuperar.
  const showWithdrawalCommissionNotice = (iso: string, amount: number) => {
    const rate = getCommissionRate(clientId, loadCommissionRates());
    const movements = { ...(clientMovements ?? {}), [iso]: { ...(clientMovements?.[iso] ?? {}), decrement: amount } };
    const withdrawal = getWithdrawalCommissions(movements, rate).find((item) => item.iso === iso);
    if (!withdrawal) return;
    const capitalLeft = Math.max(0, withdrawal.capitalPendingBefore - withdrawal.amount);
    if (rate === null) {
      setAlertMessage(`Retirada de ${formatCurrency(amount)}. Este cliente no tiene comisión.`);
    } else if (withdrawal.commission > 0) {
      setAlertMessage(
        `Comisión de esta retirada: ${formatCurrency(withdrawal.commission)} (${formatCommissionRate(rate)} sobre ${formatCurrency(withdrawal.commissionableAmount)} de beneficio retirado).`
      );
    } else {
      setAlertMessage(
        `Sin comisión: esta retirada todavía es capital aportado. Faltan ${formatCurrency(capitalLeft)} de retiradas para empezar a cobrar el ${formatCommissionRate(rate)}.`
      );
    }
  };
  const activeYear = useMemo(() => getYearFromIso(focusDate), [focusDate]);
  const yearRows = useMemo(
    () => clientRows.filter((r) => r.iso.startsWith(`${activeYear}-`)),
    [activeYear, clientRows]
  );
  const displayRows = clientRows;
  const statsRows = displayRows;
  const historyMonths = useMemo(() => {
    const months: string[] = [];
    for (let year = START_YEAR; year <= END_YEAR; year += 1) {
      for (let month = 1; month <= 12; month += 1) {
        months.push(`${year}-${String(month).padStart(2, '0')}`);
      }
    }
    return months;
  }, []);
  const tableRef = useRef<HTMLTableElement>(null);
  const initialScrollDoneRef = useRef(false);

  // Scroll inicial sólo una vez al cargar para ir al día en foco
  useEffect(() => {
    if (initialScrollDoneRef.current) return;
    if (!tableRef.current || !focusDate) return;
    const row = tableRef.current.querySelector<HTMLTableRowElement>(`tr[data-iso='${focusDate}']`);
    if (row) {
      row.scrollIntoView({ behavior: 'smooth', block: 'center' });
      initialScrollDoneRef.current = true;
    }
  }, [focusDate, displayRows.length]);

  const [showAnalytics, setShowAnalytics] = useState(false);
  const [showMonthlyHistory, setShowMonthlyHistory] = useState(false);
  const [hoverOrigin, setHoverOrigin] = useState<'inc' | 'dec' | 'profit' | 'return' | 'twr' | null>(null);
  const [twrExpanded, setTwrExpanded] = useState(false);
  const [tooltip, setTooltip] = useState({ x: 0, y: 0, text: '', visible: false });
  const movementsRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const analyticsScrollRef = useRef<HTMLDivElement>(null);

  // Igual que el informe del cliente: si empezo ese mes y su aportacion tiene rentabilidad propia, manda la suya
  // (no la general guardada en el historico del mes).
  const getClientMonthReturn = (month: string) => getClientMonthReturnPct(clientMovements ?? {}, monthlyHistory, month);

  const getClientDisplayProfitPct = (row?: (typeof statsRows)[number] | null) => {
    if (!row) return undefined;
    const month = row.iso.slice(0, 7);
    const isMonthEnd = dayjs(row.iso).endOf('month').format('YYYY-MM-DD') === row.iso;
    if (!isMonthEnd) return row.profitPct;
    const manualReturnAdjustment = statsRows
      .filter((item) => item.iso.startsWith(month))
      .reduce((sum, item) => sum + (normalizeMonthlyReturnPct(item.manualProfitPct) ?? 0), 0);
    const historyReturn = getClientMonthReturn(month);
    return historyReturn !== undefined ? historyReturn + manualReturnAdjustment : row.profitPct;
  };

  const stats = useMemo(() => {
    const validRows = [...statsRows].reverse();
    const last = validRows.find((r) =>
      r.finalBalance !== undefined || r.baseBalance !== undefined || r.cumulativeProfit !== undefined
    );
    const estimatedBalance = last?.finalBalance ?? last?.baseBalance ?? 0;
    const totalProfit = last?.cumulativeProfit ?? 0;
    const dailyProfit = last?.profit ?? 0;
    const participation = last?.sharePct ?? 0;
    const profitPct = getClientDisplayProfitPct(last) ?? 0;
    const totalIncrements = statsRows.reduce((sum, r) => sum + (r.increment ?? 0), 0);
    const totalDecrements = statsRows.reduce((sum, r) => sum + (r.decrement ?? 0), 0);
    return { estimatedBalance, totalProfit, dailyProfit, participation, profitPct, totalIncrements, totalDecrements };
  }, [statsRows, monthlyHistory, clientMovements]);

  const movementDetails = useMemo(
    () =>
      statsRows
        .filter((r) => (r.increment ?? 0) || (r.decrement ?? 0))
        .map((r) => ({
          iso: r.iso,
          label: r.label,
          increment: r.increment ?? 0,
          decrement: r.decrement ?? 0,
          net: (r.increment ?? 0) - (r.decrement ?? 0)
        })),
    [statsRows]
  );

  const trackedMonthKeys = useMemo(
    () =>
      Array.from(new Set([...statsRows.map((r) => r.iso.slice(0, 7)), ...Object.keys(monthlyHistory)])).sort((a, b) =>
        a > b ? 1 : -1
      ),
    [statsRows, monthlyHistory]
  );

  const analytics = useMemo(() => {
    const { monthlyStats } = buildMonthlyStatsForMonths(statsRows, monthlyHistory, trackedMonthKeys);
    const monthly = monthlyStats
      .filter((item) => item.hasData && (item.profit !== 0 || item.profitPct !== 0 || item.endBalance !== 0))
      .map((item) => ({
        month: item.monthKey,
        profit: item.profit,
        retPct: item.profitPct / 100,
        finalEnd: item.endBalance
      }));
    const evolution = monthly.map((item) => ({ month: item.month, balance: item.finalEnd }));

    const profitAbsMax = monthly.length ? Math.max(...monthly.map((item) => Math.abs(item.profit))) : 1;
    const profitPosMax = monthly.length ? Math.max(...monthly.map((item) => Math.max(0, item.profit))) : 0;
    const hasPositive = profitPosMax > 0;
    const retMax = monthly.length ? Math.max(...monthly.map((item) => Math.abs(item.retPct))) : 0.01;
    const evoMax = evolution.length ? Math.max(...evolution.map((item) => Math.abs(item.balance))) : 1;

    return {
      monthly,
      evolution,
      hasPositive,
      profitMaxAbs: Math.max(1, profitAbsMax),
      profitMaxPos: Math.max(1, profitPosMax || profitAbsMax),
      retMax: Math.max(0.01, retMax),
      evoMax: Math.max(1, evoMax)
    };
  }, [statsRows, monthlyHistory, trackedMonthKeys]);

  // Buscar último mes con beneficio distinto de 0, o el último disponible
  const latestProfitMonth = (() => {
    for (let i = analytics.monthly.length - 1; i >= 0; i--) {
      if (analytics.monthly[i].profit !== 0) return analytics.monthly[i];
    }
    return analytics.monthly[analytics.monthly.length - 1];
  })();
  
  // Buscar último mes con rentabilidad distinta de 0, o el último disponible
  const latestReturnMonth = (() => {
    for (let i = analytics.monthly.length - 1; i >= 0; i--) {
      if (analytics.monthly[i].retPct !== 0) return analytics.monthly[i];
    }
    return analytics.monthly[analytics.monthly.length - 1];
  })();

  // Calcular TWR (Time-Weighted Return)
  const twrData = useMemo(() => {
    const ytdResult = calculateTWR(statsRows);
    const overrideMonths = new Set(
      statsRows
        .filter((row) => (row.increment ?? 0) > 0 && row.incrementReturnPct !== undefined)
        .map((row) => row.iso.slice(0, 7))
    );
    const monthlyTWR = calculateAllMonthsTWR(statsRows).map((item) => {
      const manualReturnAdjustment = statsRows
        .filter((row) => row.iso.startsWith(item.month))
        .reduce((sum, row) => sum + (normalizeMonthlyReturnPct(row.manualProfitPct) ?? 0), 0);
      const historyReturn = overrideMonths.has(item.month) || manualReturnAdjustment !== 0
        ? getClientMonthReturn(item.month)
        : undefined;
      return historyReturn === undefined ? item : { ...item, twr: historyReturn + manualReturnAdjustment };
    });
    const adjustedTwr = monthlyTWR.length
      ? monthlyTWR.reduce((factor, item) => factor * (1 + item.twr), 1) - 1
      : ytdResult.twr;
    return { ytd: { ...ytdResult, twr: adjustedTwr }, monthly: monthlyTWR };
  }, [statsRows, monthlyHistory, clientMovements]);

  const handleMouseMove = (e: React.MouseEvent, text: string) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setTooltip({ x: rect.left + rect.width / 2, y: rect.top - 8, text, visible: true });
  };
  const handleMouseLeave = () => setTooltip({ x: 0, y: 0, text: '', visible: false });

  useEffect(() => {
    if (!showAnalytics) return;
    const id = window.requestAnimationFrame(() => {
      if (analyticsScrollRef.current) analyticsScrollRef.current.scrollTop = 0;
    });
    return () => window.cancelAnimationFrame(id);
  }, [showAnalytics, clientId]);

  const scrollToMovements = () => {
    const body = analyticsScrollRef.current;
    const target = movementsRef.current;
    if (!body || !target) return;
    const bodyRect = body.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const nextTop = body.scrollTop + (targetRect.top - bodyRect.top) - 12;
    body.scrollTo({ top: Math.max(0, nextTop), behavior: 'smooth' });
  };

  return (
    <div className="client-panel">
      <div className="glass-card grid-card fade-in" style={{ overflow: 'visible' }}>
        <div className="grid-header">
          <div>
            <div className="eyebrow">Cliente</div>
            <h2>{getClientDisplayName(clientId, contacts)}</h2>
            <p className="grid-copy">Movimientos diarios y rentabilidad</p>
          </div>
          <div className="panel-actions">
            <button className="ghost-btn" onClick={() => window.dispatchEvent(new CustomEvent('goto-general'))}>Volver a General</button>
            {canPreviewClientReport ? (
              <button
                className="ghost-btn client-report-preview-trigger"
                onClick={() => window.dispatchEvent(new CustomEvent('preview-client-report', { detail: { clientId } }))}
              >
                Ver como cliente
              </button>
            ) : null}
            <button className="ghost-btn" onClick={() => setShowMonthlyHistory(true)}>Histórico mensual</button>
            <button className="primary" onClick={() => setShowAnalytics(true)}>Ver estadísticas</button>
          </div>
        </div>

        <div className="analytics-grid two-row" style={{ marginBottom: 12 }}>
          <div className="stat-card glow">
            <div className="stat-label">Saldo actual</div>
            <div className="stat-value">{formatCurrency(stats.estimatedBalance)}</div>
          </div>
          <div className="stat-card glow">
            <div className="stat-label">Beneficio total</div>
            <div className={clsx('stat-value', stats.totalProfit >= 0 ? 'positive' : 'negative')}>
              {formatCurrency(stats.totalProfit)}
            </div>
          </div>
          <div className="stat-card glow">
            <div className="stat-label">Beneficio día</div>
            <div className={clsx('stat-value', stats.dailyProfit >= 0 ? 'positive' : 'negative')}>
              {formatCurrency(stats.dailyProfit)}
            </div>
          </div>
          <div className="stat-card glow">
            <div className="stat-label">% diario</div>
            <div className={clsx('stat-value', stats.profitPct >= 0 ? 'positive' : 'negative')}>
              {formatPercent(stats.profitPct)}
            </div>
          </div>
        </div>

        <div className="analytics-grid two-row" style={{ marginBottom: 12 }}>
          <div className="stat-card glow">
            <div className="stat-label">Participación</div>
            <div className="stat-value">{formatPercent(stats.participation)}</div>
          </div>
          <div
            className="stat-card glow clickable"
            style={{ position: 'relative', overflow: 'visible' }}
            onClick={() => setHoverOrigin((v) => (v === 'inc' ? null : 'inc'))}
          >
            <div className="stat-label">Incrementos totales</div>
            <div className="stat-value positive">{formatCurrency(stats.totalIncrements)}</div>
            <div className="stat-sub">Total registrado · Click para ver detalle</div>
            {hoverOrigin === 'inc' && (
              <div className="mini-popup" ref={popupRef} onClick={(e) => e.stopPropagation()}>
                <div className="mini-popup-header">
                  <strong>Detalle movimientos</strong>
                  <button onClick={() => setHoverOrigin(null)}>×</button>
                </div>
                <div className="mini-popup-body">
                  {movementDetails.length === 0 && <p className="muted">Sin movimientos</p>}
                  {movementDetails.map((m) => (
                    <div key={m.iso} className="mini-row">
                      <span>{m.label}</span>
                      <span className={clsx(m.increment > 0 && 'positive')}>{m.increment > 0 ? `+${formatCurrency(m.increment)}` : ''}</span>
                      <span className={clsx(m.decrement > 0 && 'negative')}>{m.decrement > 0 ? `-${formatCurrency(m.decrement)}` : ''}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div
            className="stat-card glow clickable"
            style={{ position: 'relative', overflow: 'visible' }}
            onClick={() => setHoverOrigin((v) => (v === 'dec' ? null : 'dec'))}
          >
            <div className="stat-label">Decrementos totales</div>
            <div className="stat-value negative">{formatCurrency(stats.totalDecrements)}</div>
            <div className="stat-sub">Total registrado · Click para ver detalle</div>
            {hoverOrigin === 'dec' && (
              <div className="mini-popup" ref={popupRef} onClick={(e) => e.stopPropagation()}>
                <div className="mini-popup-header">
                  <strong>Detalle movimientos</strong>
                  <button onClick={() => setHoverOrigin(null)}>×</button>
                </div>
                <div className="mini-popup-body">
                  {movementDetails.length === 0 && <p className="muted">Sin movimientos</p>}
                  {movementDetails.map((m) => (
                    <div key={m.iso} className="mini-row">
                      <span>{m.label}</span>
                      <span className={clsx(m.increment > 0 && 'positive')}>{m.increment > 0 ? `+${formatCurrency(m.increment)}` : ''}</span>
                      <span className={clsx(m.decrement > 0 && 'negative')}>{m.decrement > 0 ? `-${formatCurrency(m.decrement)}` : ''}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div
            className="stat-card glow clickable"
            style={{ position: 'relative', overflow: 'visible' }}
            onMouseEnter={() => setHoverOrigin('profit')}
            onMouseLeave={() => setHoverOrigin((v) => (v === 'profit' ? null : v))}
          >
            <div className="stat-label">Beneficio mensual</div>
            <div className={clsx('stat-value', (latestProfitMonth?.profit ?? 0) >= 0 ? 'positive' : 'negative')}>
              {formatCurrency(latestProfitMonth?.profit ?? 0)}
            </div>
            <div className="stat-sub">Último mes · Hover para ver todos</div>
            {hoverOrigin === 'profit' && (
              <div className="mini-popup wide popup-left" onClick={(e) => e.stopPropagation()}>
                <div className="mini-popup-header">
                  <strong>Beneficio por mes</strong>
                  <button onClick={() => setHoverOrigin(null)}>×</button>
                </div>
                <div className="mini-popup-body">
                  {analytics.monthly.length === 0 && <p className="muted">Sin datos</p>}
                  {analytics.monthly.map((m) => (
                    <div key={m.month} className="mini-row">
                      <span>{monthLabel(m.month)}</span>
                      <span className={clsx(m.profit >= 0 ? 'positive' : 'negative')}>{formatCurrency(m.profit)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div
            className="stat-card glow clickable"
            style={{ position: 'relative', overflow: 'visible' }}
            onMouseEnter={() => setHoverOrigin('return')}
            onMouseLeave={() => setHoverOrigin((v) => (v === 'return' ? null : v))}
          >
            <div className="stat-label">Rentabilidad mensual</div>
            <div className={clsx('stat-value', (latestReturnMonth?.retPct ?? 0) >= 0 ? 'positive' : 'negative')}>
              {formatPercent(latestReturnMonth?.retPct ?? 0)}
            </div>
            <div className="stat-sub">Último mes · Hover para ver todos</div>
            {hoverOrigin === 'return' && (
              <div className="mini-popup wide popup-center" onClick={(e) => e.stopPropagation()}>
                <div className="mini-popup-header">
                  <strong>Rentabilidad por mes</strong>
                  <button onClick={() => setHoverOrigin(null)}>×</button>
                </div>
                <div className="mini-popup-body">
                  {analytics.monthly.length === 0 && <p className="muted">Sin datos</p>}
                  {analytics.monthly.map((m) => (
                    <div key={m.month} className="mini-row">
                      <span>{monthLabel(m.month)}</span>
                      <span className={clsx(m.retPct >= 0 ? 'positive' : 'negative')}>{formatPercent(m.retPct)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div
            className="stat-card glow clickable"
            style={{ position: 'relative', overflow: 'visible' }}
            onMouseEnter={() => setHoverOrigin('twr')}
            onMouseLeave={() => setHoverOrigin((v) => (v === 'twr' ? null : v))}
            onClick={() => setTwrExpanded(!twrExpanded)}
          >
            <div className="stat-label">Rentabilidad TWR</div>
            <div className={clsx('stat-value', twrData.ytd.twr >= 0 ? 'positive' : 'negative')}>
              {formatPercent(twrData.ytd.twr)}
            </div>
            <div className="stat-sub">YTD · Click para detalle</div>
            {hoverOrigin === 'twr' && !twrExpanded && (
              <div className="mini-popup wide popup-center" onClick={(e) => e.stopPropagation()}>
                <div className="mini-popup-header">
                  <strong>¿Qué es TWR?</strong>
                  <button onClick={() => setHoverOrigin(null)}>×</button>
                </div>
                <div className="mini-popup-body" style={{ fontSize: 12, lineHeight: 1.5 }}>
                  <p style={{ margin: '0 0 8px' }}>La <strong>rentabilidad TWR</strong> (Time-Weighted Return) mide el rendimiento real eliminando el efecto de aportes y retiros.</p>
                  <p style={{ margin: 0 }}>Se calcula dividiendo el periodo en subperiodos entre cada flujo, calculando el retorno de cada uno y multiplicando los factores (1+r). Así puedes comparar rendimientos de forma justa.</p>
                </div>
              </div>
            )}
          </div>
        </div>

        {twrExpanded && (
          <div className="twr-detail glass-card" style={{ marginBottom: 12, padding: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h4 style={{ margin: 0 }}>Detalle TWR por mes</h4>
              <button className="ghost-btn" onClick={() => setTwrExpanded(false)}>Cerrar</button>
            </div>
            <div className="data-table compact">
              <div className="table-header">
                <div>Mes</div>
                <div>TWR</div>
                <div>Días con datos</div>
              </div>
              {twrData.monthly.length === 0 && <div className="table-row"><div>Sin datos</div></div>}
              {twrData.monthly.map((m) => (
                <div className="table-row" key={m.month}>
                  <div>{monthLabel(m.month)}</div>
                  <div className={clsx(m.twr >= 0 ? 'positive' : 'negative')}>{formatPercent(m.twr)}</div>
                  <div>{m.periods.length}</div>
                </div>
              ))}
            </div>
            <p style={{ fontSize: 11, color: '#94a3b8', marginTop: 12, marginBottom: 0 }}>
              TWR elimina el efecto de aportes/retiros multiplicando los retornos de cada subperiodo: (1+r₁)×(1+r₂)×...−1
            </p>
          </div>
        )}
        
        <div className="table-scroll client-day-table-scroll">
          <table style={{ tableLayout: 'auto' }} ref={tableRef}>
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Incremento</th>
                <th>Rentab. ingreso</th>
                <th>Decremento</th>
                <th>Rentab. hasta retirada</th>
                <th>Beneficio manual %</th>
                <th>Inicial</th>
                <th>Final</th>
                <th>Beneficio</th>
                <th>%</th>
                <th>Beneficio acum.</th>
                <th>Participación</th>
              </tr>
            </thead>
            <tbody>
              {displayRows.map((r) => {
                const displayProfitPct = getClientDisplayProfitPct(r);

                return (
                <tr key={r.iso} data-iso={r.iso} className={clsx(focusDate === r.iso && 'focus', r.isWeekend && 'weekend')}>
                  <td><span>{r.label}</span><small>{r.weekday}</small><small>{r.iso.slice(0, 4)}</small></td>
                  <td>{r.isWeekend ? (r.increment === undefined ? '—' : formatCurrency(r.increment)) : <CurrencyCell value={r.increment} onChange={(v) => setClientMovement(clientId, r.iso, 'increment', v)} />}</td>
                  <td>
                    {(r.increment ?? 0) > 0 ? (
                      <div>
                        {r.isWeekend ? (
                          r.incrementReturnPct === undefined ? '—' : formatPercent(r.incrementReturnPct)
                        ) : (
                          <PercentCell
                            value={r.incrementReturnPct}
                            onChange={(v) => setClientMovement(clientId, r.iso, 'incrementReturnPct', v)}
                          />
                        )}
                        {r.incrementReturnPct !== undefined && (
                          <small style={{ display: 'block', marginTop: 4, color: '#16a34a', whiteSpace: 'nowrap' }}>
                            Genera {formatCurrency((r.increment ?? 0) * r.incrementReturnPct)}
                          </small>
                        )}
                      </div>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>{r.isWeekend ? (r.decrement === undefined ? '—' : formatCurrency(r.decrement)) : (
                    <CurrencyCell
                      value={r.decrement}
                      onChange={(v) => {
                        const max = getAvailableBalanceBeforeWithdrawal(clientRows, r.iso);
                        if (v !== undefined && !Number.isNaN(v) && v > max) {
                          setAlertMessage(`Saldo excedido. Máximo disponible: ${formatCurrency(max)}`);
                          return;
                        }
                        setClientMovement(clientId, r.iso, 'decrement', v);
                        if (v !== undefined && !Number.isNaN(v) && v > 0 && v !== r.decrement) {
                          showWithdrawalCommissionNotice(r.iso, v);
                        }
                      }}
                    />
                  )}
                  {(r.decrement ?? 0) > 0 && withdrawalCommissionByIso.get(r.iso) ? (
                    <small style={{ display: 'block', marginTop: 4, whiteSpace: 'nowrap', color: (withdrawalCommissionByIso.get(r.iso)?.commission ?? 0) > 0 ? '#b45309' : '#64748b' }}>
                      {(withdrawalCommissionByIso.get(r.iso)?.commission ?? 0) > 0
                        ? `Comisión ${formatCurrency(withdrawalCommissionByIso.get(r.iso)?.commission ?? 0)}`
                        : 'Sin comisión'}
                    </small>
                  ) : null}</td>
                  <td>
                    {(r.decrement ?? 0) > 0 ? (
                      <div>
                        {r.isWeekend ? (
                          r.decrementReturnPct === undefined ? '—' : formatPercent(r.decrementReturnPct)
                        ) : (
                          <PercentCell
                            value={r.decrementReturnPct}
                            onChange={(v) => setClientMovement(clientId, r.iso, 'decrementReturnPct', v)}
                          />
                        )}
                        {r.decrementReturnPct !== undefined && (
                          <small style={{ display: 'block', marginTop: 4, color: '#16a34a', whiteSpace: 'nowrap' }}>
                            Genera {formatCurrency((r.decrement ?? 0) * r.decrementReturnPct)}
                          </small>
                        )}
                      </div>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>
                    <PercentCell
                      value={r.manualProfitPct ?? (r.baseBalance ? (r.manualProfit ?? 0) / r.baseBalance : undefined)}
                      onChange={(v) => setClientMovement(clientId, r.iso, 'manualProfitPct', v)}
                    />
                    {r.manualProfit !== undefined && (
                      <small style={{ display: 'block', marginTop: 4, color: '#64748b' }}>
                        {formatCurrency(r.manualProfit)}
                      </small>
                    )}
                  </td>
                  <td>{r.baseBalance === undefined ? '—' : formatCurrency(r.baseBalance)}</td>
                  <td>{r.finalBalance === undefined ? '—' : formatCurrency(r.finalBalance)}</td>
                  <td className={clsx(r.profit !== undefined && r.profit >= 0 ? 'profit' : 'loss')}>
                    {r.profit === undefined ? '—' : formatCurrency(r.profit)}
                  </td>
                  <td className={clsx(displayProfitPct !== undefined && displayProfitPct >= 0 ? 'profit' : 'loss')}>
                    {displayProfitPct === undefined ? '—' : formatPercent(displayProfitPct)}
                  </td>
                  <td>{r.cumulativeProfit === undefined ? '—' : formatCurrency(r.cumulativeProfit)}</td>
                  <td>{r.sharePct === undefined ? '—' : formatPercent(r.sharePct)}</td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {showMonthlyHistory && (
        <div className="client-analytics-overlay" onClick={(e) => { if (e.target === e.currentTarget) setShowMonthlyHistory(false); }}>
          <div className="client-analytics-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Histórico mensual · {getClientDisplayName(clientId, contacts)}</h3>
              <button onClick={() => setShowMonthlyHistory(false)}>×</button>
            </div>

            <div className="analytics-body">
              <p className="muted" style={{ marginTop: 0 }}>
                Introduce saldo final y rentabilidad mensual para cargar meses antiguos sin rellenar el diario.
              </p>
              <div className="table-scroll" style={{ maxHeight: '70vh' }}>
                <table style={{ tableLayout: 'auto' }}>
                  <thead>
                    <tr>
                      <th>Mes</th>
                      <th>Saldo final</th>
                      <th>Rentab. %</th>
                    </tr>
                  </thead>
                  <tbody>
                    {historyMonths.map((month, monthIndex) => {
                      const entry = monthlyHistory[month] ?? {};
                      return (
                        <tr key={month}>
                          <td>{monthLabel(month)}</td>
                          <td>
                            <CurrencyCell
                              value={entry.finalBalance}
                              onChange={(v) => setClientMonthlyHistory(clientId, month, 'finalBalance', v)}
                              onBulkPaste={(values) => {
                                values.forEach((pasteValue, index) => {
                                  const targetMonth = historyMonths[monthIndex + index];
                                  if (!targetMonth) return;
                                  setClientMonthlyHistory(clientId, targetMonth, 'finalBalance', pasteValue);
                                });
                              }}
                            />
                          </td>
                          <td>
                            <PercentCell
                              value={entry.returnPct}
                              onChange={(v) => setClientMonthlyHistory(clientId, month, 'returnPct', v)}
                              onBulkPaste={(values) => {
                                values.forEach((pasteValue, index) => {
                                  const targetMonth = historyMonths[monthIndex + index];
                                  if (!targetMonth) return;
                                  setClientMonthlyHistory(clientId, targetMonth, 'returnPct', pasteValue);
                                });
                              }}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {showAnalytics && (
        <div className="client-analytics-overlay" onClick={(e) => { if (e.target === e.currentTarget) setShowAnalytics(false); }}>
          <div className="client-analytics-modal" ref={analyticsScrollRef} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Análisis de {getClientDisplayName(clientId, contacts)}</h3>
              <button onClick={() => setShowAnalytics(false)}>×</button>
            </div>

            <div className="analytics-body">
              <div className="analytics-grid">
                <div className="stat-card glow">
                  <div className="stat-label">Saldo actual</div>
                  <div className="stat-value">{formatCurrency(stats.estimatedBalance)}</div>
                  <div className="stat-sub">Última fecha cerrada</div>
                </div>
                <div className="stat-card glow">
                  <div className="stat-label">Beneficio total</div>
                  <div className={clsx('stat-value', stats.totalProfit >= 0 ? 'positive' : 'negative')}>
                    {formatCurrency(stats.totalProfit)}
                  </div>
                  <div className="stat-sub">Suma acumulada</div>
                </div>
                <div className="stat-card glow">
                  <div className="stat-label">Beneficio día</div>
                  <div className={clsx('stat-value', stats.dailyProfit >= 0 ? 'positive' : 'negative')}>
                    {formatCurrency(stats.dailyProfit)}
                  </div>
                  <div className="stat-sub">Última entrada</div>
                </div>
                <div className="stat-card glow">
                  <div className="stat-label">% diario</div>
                  <div className={clsx('stat-value', stats.profitPct >= 0 ? 'positive' : 'negative')}>
                    {formatPercent(stats.profitPct)}
                  </div>
                </div>
                <div className="stat-card glow">
                  <div className="stat-label">Participación</div>
                  <div className="stat-value">{formatPercent(stats.participation)}</div>
                  <div className="stat-sub">Peso vs patrimonio</div>
                </div>
                <div
                  className="stat-card glow clickable"
                  onClick={scrollToMovements}
                >
                  <div className="stat-label">Incrementos totales</div>
                  <div className="stat-value positive">{formatCurrency(stats.totalIncrements)}</div>
                  <div className="stat-sub">Total registrado · <span className="link-text">Ver detalle</span></div>
                </div>
                <div
                  className="stat-card glow clickable"
                  onClick={scrollToMovements}
                >
                  <div className="stat-label">Decrementos totales</div>
                  <div className="stat-value negative">{formatCurrency(stats.totalDecrements)}</div>
                  <div className="stat-sub">Total registrado · <span className="link-text">Ver detalle</span></div>
                </div>
              </div>

              <div className="chart-grid-modern">
                <div className="chart-card">
                  <div className="chart-card-header">
                    <div>
                      <p className="eyebrow">Beneficio mensual (€)</p>
                      <h4>Performance mensual</h4>
                      <p className="muted">Escala absoluta con eje cero visible.</p>
                    </div>
                    <div className="badge-soft">Barras</div>
                  </div>
                  <ModernBarChart
                    data={analytics.monthly.map((m) => ({ label: monthLabel(m.month), value: m.profit }))}
                    onHover={(text: string, x: number, y: number) => setTooltip({ x, y, text, visible: !!text })}
                    height={320}
                  />
                </div>

                <div className="chart-card">
                  <div className="chart-card-header">
                    <div>
                      <p className="eyebrow">Rentabilidad mensual (%)</p>
                      <h4>Retorno por mes</h4>
                      <p className="muted">Escala simétrica si hay negativos.</p>
                    </div>
                    <div className="badge-soft">Línea</div>
                  </div>
                  <ModernLineChart
                    data={analytics.monthly.map((m) => ({ label: monthLabel(m.month), value: m.retPct }))}
                    color="#6366f1"
                    valueFormatter={formatPercent}
                    onHover={(text: string, x: number, y: number) => setTooltip({ x, y, text, visible: !!text })}
                    height={280}
                  />
                </div>

                <div className="chart-card">
                  <div className="chart-card-header">
                    <div>
                      <p className="eyebrow">Evolución patrimonio</p>
                      <h4>Saldo a fin de mes</h4>
                      <p className="muted">Usa el saldo del último día con dato en cada mes.</p>
                    </div>
                    <div className="badge-soft">Línea</div>
                  </div>
                  <ModernLineChart
                    data={analytics.evolution.map((m) => ({ label: monthLabel(m.month), value: m.balance }))}
                    color="#0ea5e9"
                    onHover={(text: string, x: number, y: number) => setTooltip({ x, y, text, visible: !!text })}
                    height={280}
                  />
                </div>

                <div className="chart-card compact">
                  <div className="chart-card-header">
                    <p className="eyebrow">Detalle mensual</p>
                    <h4>Tabla rápida</h4>
                  </div>
                  <div className="data-table compact">
                    <div className="table-header">
                      <div>Mes</div>
                      <div>Beneficio</div>
                      <div>% Total</div>
                      <div>Balance</div>
                    </div>
                    {analytics.monthly.map((m, i) => {
                      const profit = m.profit;
                      const balance = analytics.evolution[i]?.balance ?? profit;
                      return (
                        <div className="table-row" key={i}>
                          <div>{monthLabel(m.month)}</div>
                          <div className={clsx(profit >= 0 ? 'positive' : 'negative')}>{formatCurrency(profit)}</div>
                          <div className={clsx(m.retPct >= 0 ? 'positive' : 'negative')}>{formatPercent(m.retPct)}</div>
                          <div>{formatCurrency(balance)}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Detalle de movimientos */}
                <div className="chart-card compact" ref={movementsRef}>
                  <div className="chart-card-header">
                    <div>
                      <p className="eyebrow">Detalle movimientos</p>
                      <h4>Incrementos y Decrementos</h4>
                    </div>
                    <div className="movements-totals">
                      <span className="total-badge positive">+{formatCurrency(stats.totalIncrements)}</span>
                      <span className="total-badge negative">-{formatCurrency(stats.totalDecrements)}</span>
                    </div>
                  </div>
                  <div className="data-table compact movements-table">
                    <div className="table-header">
                      <div>Fecha</div>
                      <div>Incremento</div>
                      <div>Decremento</div>
                    </div>
                    {movementDetails.length === 0 && <div className="table-row empty"><div>Sin movimientos registrados</div></div>}
                    {movementDetails.map((m) => (
                      <div className="table-row" key={m.iso}>
                        <div className="date-cell">{m.label}</div>
                        <div className={clsx(m.increment > 0 && 'positive')}>{m.increment > 0 ? formatCurrency(m.increment) : '—'}</div>
                        <div className={clsx(m.decrement > 0 && 'negative')}>{m.decrement > 0 ? formatCurrency(m.decrement) : '—'}</div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {tooltip.visible && (
        <div className="chart-tooltip" style={{ left: tooltip.x, top: tooltip.y }}>
          {tooltip.text}
        </div>
      )}
    </div>
  );
}

function TotalsBanner() {
  const { snapshot, monthlyHistoryByClient } = usePortfolioStore();
  const { totals } = snapshot;
  const monthlyMetrics = useMemo(() => {
    const rowsWithData = snapshot.dailyRows.filter((row) => row.initial !== undefined || row.final !== undefined || row.profit !== undefined);
    const byMonth = new Map<string, { profit: number; final?: number }>();
    rowsWithData.forEach((row) => {
      const month = row.iso.slice(0, 7);
      if (!byMonth.has(month)) {
        byMonth.set(month, { profit: 0, final: undefined });
      }
      const entry = byMonth.get(month)!;
      if (row.profit !== undefined) entry.profit += row.profit;
      if (row.final !== undefined && row.final > 0) entry.final = row.final;
    });

    const twrByMonth = new Map(calculateAllMonthsTWR(rowsWithData).map((item) => [item.month, item.twr]));

    return Array.from(byMonth.entries())
      .sort((a, b) => (a[0] > b[0] ? 1 : -1))
      .map(([month, entry]) => ({
        month,
        profit: entry.profit,
        endBalance: entry.final ?? 0,
        returnPct: getConsensusMonthlyReturn(monthlyHistoryByClient, month) ?? twrByMonth.get(month) ?? 0
      }))
      .filter((item) => item.endBalance > 0 || item.profit !== 0 || item.returnPct !== 0);
  }, [snapshot.dailyRows, monthlyHistoryByClient]);
  const [selectedMonth, setSelectedMonth] = useState<string>('');

  useEffect(() => {
    if (monthlyMetrics.length === 0) {
      if (selectedMonth !== '') setSelectedMonth('');
      return;
    }
    const latestMonth = monthlyMetrics[monthlyMetrics.length - 1]?.month ?? '';
    if (!selectedMonth || !monthlyMetrics.some((item) => item.month === selectedMonth)) {
      setSelectedMonth(latestMonth);
    }
  }, [monthlyMetrics, selectedMonth]);

  const selectedMonthMetrics = monthlyMetrics.find((item) => item.month === selectedMonth) ?? monthlyMetrics[monthlyMetrics.length - 1];
  return (
    <div className="glass-card totals-banner fade-in">
      <div>
        <p>Total portfolio</p>
        <h1>{formatCurrency(totals.assets)}</h1>
      </div>
      <div>
        <p>{selectedMonthMetrics ? `Beneficio ${monthLabel(selectedMonthMetrics.month)}` : 'Beneficio mes'}</p>
        <h1 className={clsx((selectedMonthMetrics?.profit ?? 0) >= 0 ? 'profit' : 'loss')}>
          {formatCurrency(selectedMonthMetrics?.profit)}
        </h1>
      </div>
      <div>
        <div className="totals-banner-head">
          <p>{selectedMonthMetrics ? `Rentab. ${monthLabel(selectedMonthMetrics.month)}` : 'Rentab. mes'}</p>
          {monthlyMetrics.length > 0 && (
            <div className="select-wrapper totals-banner-select">
              <select value={selectedMonth} onChange={(e) => setSelectedMonth(e.target.value)}>
                {monthlyMetrics.map((item) => (
                  <option key={item.month} value={item.month}>{monthLabel(item.month)}</option>
                ))}
              </select>
            </div>
          )}
        </div>
        <h1 className={clsx((selectedMonthMetrics?.returnPct ?? 0) >= 0 ? 'profit' : 'loss')}>
          {formatPercent(selectedMonthMetrics?.returnPct)}
        </h1>
      </div>
    </div>
  );
}

function AdminMessagesView({ contacts }: { contacts: Record<string, ContactInfo> }) {
  const QUICK_TEMPLATES_STORAGE_KEY = 'portfolio-admin-quick-templates';
  const defaultQuickTemplates = [
    'He recibido tu mensaje. Revisare tu solicitud y te respondere en breve.',
    'Para continuar, necesito que confirmes la fecha, el importe y una breve descripcion del caso.',
    'He finalizado la gestion de tu solicitud. Si deseas una revision adicional, responde en este mismo hilo.'
  ];
  const [threads, setThreads] = useState<SupportThread[]>([]);
  const [selectedClientId, setSelectedClientId] = useState<string>('');
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [editId, setEditId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [quickTemplates, setQuickTemplates] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(QUICK_TEMPLATES_STORAGE_KEY);
      if (!raw) return defaultQuickTemplates;
      const parsed = JSON.parse(raw) as string[];
      if (!Array.isArray(parsed)) return defaultQuickTemplates;
      const clean = parsed.map((row) => String(row).trim()).filter((row) => row.length > 0);
      return clean.length ? clean : defaultQuickTemplates;
    } catch {
      return defaultQuickTemplates;
    }
  });
  const [newTemplateText, setNewTemplateText] = useState('');
  const [templateEditIndex, setTemplateEditIndex] = useState<number | null>(null);
  const [templateEditText, setTemplateEditText] = useState('');

  const getClientOrderNumber = (clientId: string) => {
    const match = clientId.match(/(\d+)(?!.*\d)/);
    if (!match) return Number.MAX_SAFE_INTEGER;
    const parsed = Number.parseInt(match[1], 10);
    return Number.isFinite(parsed) ? parsed : Number.MAX_SAFE_INTEGER;
  };

  useEffect(() => {
    localStorage.setItem(QUICK_TEMPLATES_STORAGE_KEY, JSON.stringify(quickTemplates));
  }, [quickTemplates]);

  const getClientName = (clientId: string) => {
    const contact = contacts[clientId];
    const fullName = `${contact?.name ?? ''} ${contact?.surname ?? ''}`.trim();
    if (fullName) return fullName;
    return CLIENTS.find((row) => row.id === clientId)?.name ?? clientId;
  };

  const getClientEmail = (clientId: string) => {
    return contacts[clientId]?.email?.trim().toLowerCase() ?? '';
  };

  useEffect(() => {
    const unsubscribe = subscribeSupportThreads(
      (value) => {
        setThreads(value);
      },
      () => setError('No se pudieron cargar los hilos de mensajes.')
    );
    return () => unsubscribe();
  }, []);

  const clientRows = useMemo(
    () =>
      CLIENTS.map((client) => {
        const thread = threads.find((row) => row.clientId === client.id);
        return {
          clientId: client.id,
          name: getClientName(client.id),
          email: getClientEmail(client.id),
          unread: thread?.adminUnreadCount ?? 0,
          lastMessageAt: thread?.lastMessageAt ?? 0,
          lastMessageText: thread?.lastMessageText ?? ''
        };
      }).sort((a, b) => {
        const unreadDiff = (b.unread > 0 ? 1 : 0) - (a.unread > 0 ? 1 : 0);
        if (unreadDiff !== 0) return unreadDiff;
        if (a.lastMessageAt !== b.lastMessageAt) return b.lastMessageAt - a.lastMessageAt;
        const idDiff = getClientOrderNumber(a.clientId) - getClientOrderNumber(b.clientId);
        if (idDiff !== 0) return idDiff;
        return a.clientId.localeCompare(b.clientId, 'es');
      }),
    [threads, contacts]
  );

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return clientRows;
    return clientRows.filter((row) => `${row.clientId} ${row.name} ${row.email}`.toLowerCase().includes(q));
  }, [clientRows, search]);

  useEffect(() => {
    if (!selectedClientId) {
      setSelectedClientId(filteredRows[0]?.clientId ?? '');
      return;
    }
    const exists = filteredRows.some((row) => row.clientId === selectedClientId);
    if (!exists) setSelectedClientId(filteredRows[0]?.clientId ?? '');
  }, [filteredRows, selectedClientId]);

  useEffect(() => {
    if (!selectedClientId) {
      setMessages([]);
      return;
    }
    const unsubscribe = subscribeSupportMessages(
      selectedClientId,
      (value) => setMessages(value),
      () => setError('No se pudo cargar la conversacion seleccionada.')
    );
    return () => unsubscribe();
  }, [selectedClientId]);

  const selectedRow = filteredRows.find((row) => row.clientId === selectedClientId) ?? null;

  const sendAdminMessage = async () => {
    const cleanText = draft.trim();
    if (!selectedClientId || !cleanText) return;
    setBusy(true);
    setError(null);
    try {
      const senderName = auth.currentUser?.email?.trim() || 'Admin';
      await sendSupportMessage({
        clientId: selectedClientId,
        clientName: getClientName(selectedClientId),
        clientEmail: getClientEmail(selectedClientId),
        senderRole: 'admin',
        senderName,
        text: cleanText
      });
      setDraft('');
    } catch (sendError) {
      console.error(sendError);
      setError('No se pudo enviar el mensaje.');
    } finally {
      setBusy(false);
    }
  };

  const markSeen = async () => {
    if (!selectedClientId) return;
    try {
      await markThreadSeenByAdmin(selectedClientId);
    } catch (seenError) {
      console.error(seenError);
      setError('No se pudo marcar como visto.');
    }
  };

  const saveEdit = async () => {
    if (!selectedClientId || !editId || !editText.trim()) return;
    try {
      await editAdminSupportMessage({
        clientId: selectedClientId,
        messageId: editId,
        text: editText
      });
      setEditId(null);
      setEditText('');
    } catch (editError) {
      console.error(editError);
      setError('No se pudo editar el mensaje.');
    }
  };

  const addQuickTemplate = () => {
    const clean = newTemplateText.trim();
    if (!clean) return;
    setQuickTemplates((prev) => [...prev, clean]);
    setNewTemplateText('');
  };

  const startEditQuickTemplate = (index: number) => {
    setTemplateEditIndex(index);
    setTemplateEditText(quickTemplates[index] ?? '');
  };

  const saveQuickTemplateEdit = () => {
    if (templateEditIndex === null) return;
    const clean = templateEditText.trim();
    if (!clean) return;
    setQuickTemplates((prev) => prev.map((row, idx) => (idx === templateEditIndex ? clean : row)));
    setTemplateEditIndex(null);
    setTemplateEditText('');
  };

  const deleteQuickTemplate = (index: number) => {
    setQuickTemplates((prev) => prev.filter((_, idx) => idx !== index));
    if (templateEditIndex === index) {
      setTemplateEditIndex(null);
      setTemplateEditText('');
    }
  };

  return (
    <div className="info-clients-container fade-in">
      <aside className="info-sidebar">
        <div className="info-sidebar-header">
          <h4>Mensajes</h4>
          <input
            type="text"
            className="info-search"
            placeholder="Buscar cliente..."
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <p className="muted" style={{ marginTop: 8 }}>Escribe a cualquier cliente, aunque no te haya contactado.</p>
        </div>
        <div className="info-list">
          {filteredRows.map((row) => (
            <button
              key={row.clientId}
              className={clsx('info-item', selectedClientId === row.clientId && 'active')}
              onClick={() => setSelectedClientId(row.clientId)}
            >
              <span className="info-name">{row.name}</span>
              <span className="info-id">{row.clientId}</span>
              {row.unread > 0 ? (
                <span style={{ marginTop: 6, justifySelf: 'start', background: '#b42318', color: '#fff', borderRadius: 999, padding: '2px 8px', fontSize: 11, fontWeight: 700 }}>
                  No leido: {row.unread}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      </aside>

      <main className="info-detail">
        <header className="info-detail-header">
          <div>
            <h3 style={{ margin: 0 }}>{selectedRow ? selectedRow.name : 'Selecciona un cliente'}</h3>
            <p className="muted" style={{ marginTop: 6 }}>
              {selectedRow?.email || 'Sin email'} {selectedRow ? `• ${selectedRow.clientId}` : ''}
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="info-add-btn" onClick={() => { void markSeen(); }} disabled={!selectedClientId}>
              Marcar visto
            </button>
          </div>
        </header>

        <section className="info-section" style={{ display: 'grid', gap: 12 }}>
          <div style={{ border: '1px solid #d7d2c8', borderRadius: 12, background: '#fff', maxHeight: 380, overflowY: 'auto', padding: 12, display: 'grid', gap: 8 }}>
            {messages.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>Sin mensajes en este hilo.</p>
            ) : messages.map((row) => (
              <div key={row.id} style={{
                justifySelf: row.senderRole === 'admin' ? 'end' : 'start',
                width: 'min(82%, 760px)',
                border: '1px solid #d7d2c8',
                borderRadius: 12,
                padding: 10,
                background: row.senderRole === 'admin' ? '#dff3f7' : '#ffffff'
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                  <strong style={{ fontSize: 12 }}>{row.senderRole === 'admin' ? 'Tu (admin)' : selectedRow?.name || 'Cliente'}</strong>
                  <span style={{ fontSize: 11, color: '#5f5a52' }}>{new Date(row.createdAt).toLocaleString('es-ES')}</span>
                </div>
                {editId === row.id ? (
                  <div style={{ display: 'grid', gap: 8 }}>
                    <textarea
                      value={editText}
                      onChange={(event) => setEditText(event.target.value)}
                      rows={3}
                      style={{ border: '1px solid #d7d2c8', borderRadius: 10, padding: 8, font: 'inherit' }}
                    />
                    <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                      <button type="button" className="info-add-btn" onClick={() => { setEditId(null); setEditText(''); }} style={{ background: '#fff', color: '#1f1d1b', border: '1px solid #d7d2c8' }}>
                        Cancelar
                      </button>
                      <button type="button" className="info-add-btn" onClick={() => { void saveEdit(); }}>
                        Guardar
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{row.text}</p>
                    <div style={{ marginTop: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontSize: 11, color: '#5f5a52' }}>
                        {row.senderRole === 'admin' ? (row.clientRead ? `Leido por cliente: ${row.clientReadAt ? new Date(row.clientReadAt).toLocaleString('es-ES') : 'si'}` : 'No leido por cliente') : ''}
                        {row.edited ? ' • Editado' : ''}
                      </span>
                      {row.senderRole === 'admin' ? (
                        <button
                          type="button"
                          onClick={() => {
                            setEditId(row.id);
                            setEditText(row.text);
                          }}
                          style={{ border: '1px solid #d7d2c8', background: '#fff', borderRadius: 8, padding: '4px 8px', fontSize: 12, cursor: 'pointer' }}
                        >
                          Editar
                        </button>
                      ) : null}
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>

          <div style={{ border: '1px solid #d7d2c8', borderRadius: 12, background: '#fff', padding: 12, display: 'grid', gap: 10 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {quickTemplates.map((template, index) => (
                <button
                  key={`${template}-${index}`}
                  type="button"
                  onClick={() => setDraft(template)}
                  style={{ border: '1px solid #d7d2c8', borderRadius: 999, background: '#fff', padding: '6px 10px', fontSize: 12, cursor: 'pointer' }}
                >
                  {template.length > 34 ? `${template.slice(0, 34)}...` : template}
                </button>
              ))}
            </div>
            <div style={{ border: '1px solid #d7d2c8', borderRadius: 10, padding: 10, display: 'grid', gap: 8, background: '#fcfbf8' }}>
              <strong style={{ fontSize: 13 }}>Gestion de respuestas rapidas</strong>
              <div style={{ display: 'grid', gap: 6 }}>
                {quickTemplates.length === 0 ? (
                  <span className="muted" style={{ fontSize: 12 }}>No hay respuestas guardadas.</span>
                ) : quickTemplates.map((template, index) => (
                  <div key={`template-row-${index}`} style={{ display: 'grid', gridTemplateColumns: '1fr auto auto', gap: 8, alignItems: 'start' }}>
                    {templateEditIndex === index ? (
                      <textarea
                        value={templateEditText}
                        onChange={(event) => setTemplateEditText(event.target.value)}
                        rows={2}
                        style={{ border: '1px solid #d7d2c8', borderRadius: 8, padding: 8, font: 'inherit' }}
                      />
                    ) : (
                      <span style={{ fontSize: 12, color: '#1f1d1b', paddingTop: 6 }}>{template}</span>
                    )}
                    {templateEditIndex === index ? (
                      <button type="button" onClick={saveQuickTemplateEdit} style={{ border: '1px solid #d7d2c8', background: '#fff', borderRadius: 8, padding: '5px 8px', fontSize: 12, cursor: 'pointer' }}>
                        Guardar
                      </button>
                    ) : (
                      <button type="button" onClick={() => startEditQuickTemplate(index)} style={{ border: '1px solid #d7d2c8', background: '#fff', borderRadius: 8, padding: '5px 8px', fontSize: 12, cursor: 'pointer' }}>
                        Editar
                      </button>
                    )}
                    {templateEditIndex === index ? (
                      <button type="button" onClick={() => { setTemplateEditIndex(null); setTemplateEditText(''); }} style={{ border: '1px solid #d7d2c8', background: '#fff', borderRadius: 8, padding: '5px 8px', fontSize: 12, cursor: 'pointer' }}>
                        Cancelar
                      </button>
                    ) : (
                      <button type="button" onClick={() => deleteQuickTemplate(index)} style={{ border: '1px solid #d7d2c8', background: '#fff', borderRadius: 8, padding: '5px 8px', fontSize: 12, cursor: 'pointer' }}>
                        Borrar
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8 }}>
                <input
                  type="text"
                  value={newTemplateText}
                  onChange={(event) => setNewTemplateText(event.target.value)}
                  placeholder="Nueva respuesta rapida..."
                  style={{ border: '1px solid #d7d2c8', borderRadius: 8, padding: '8px 10px', font: 'inherit' }}
                />
                <button type="button" onClick={addQuickTemplate} style={{ border: 0, borderRadius: 8, background: '#0f6d7a', color: '#fff', padding: '8px 12px', fontWeight: 700, cursor: 'pointer' }}>
                  Anadir
                </button>
              </div>
            </div>
            <textarea
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              rows={4}
              placeholder="Escribe aqui tu respuesta o mensaje nuevo para el cliente..."
              style={{ border: '1px solid #d7d2c8', borderRadius: 10, padding: 10, font: 'inherit', resize: 'vertical' }}
            />
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="muted" style={{ fontSize: 12 }}>El cliente recibira notificacion hasta abrir el hilo.</span>
              <button type="button" className="info-add-btn" onClick={() => { void sendAdminMessage(); }} disabled={!selectedClientId || busy || !draft.trim()}>
                {busy ? 'Enviando...' : 'Enviar'}
              </button>
            </div>
            {error ? <p style={{ margin: 0, color: '#b42318', fontSize: 12 }}>{error}</p> : null}
          </div>
        </section>
      </main>
    </div>
  );
}

function LoginAccessView({
  events,
  onlinePresence,
  presenceNow,
  downloadEvents,
  error,
  accessProfiles,
  contacts,
  deletingDownloadId,
  onDeleteDownload,
  onRevokeAccess,
  onRefresh,
  refreshing
}: {
  events: LoginEvent[];
  onlinePresence: OnlinePresence[];
  presenceNow: number;
  downloadEvents: ReportDownloadEvent[];
  error: string | null;
  accessProfiles: AccessProfileRecord[];
  contacts: Record<string, ContactInfo>;
  deletingDownloadId: string | null;
  onDeleteDownload: (event: ReportDownloadEvent) => Promise<void>;
  onRevokeAccess: (profile: AccessProfileRecord) => Promise<void>;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  const formatMadridDateTime = (timestamp: number, timeStyle: 'short' | 'medium' = 'medium') =>
    new Date(timestamp).toLocaleString('es-ES', {
      dateStyle: 'short',
      timeStyle,
      timeZone: 'Europe/Madrid'
    });
  const dayKeyFromTs = (ts: number) => new Date(ts).toLocaleDateString('en-CA');
  const normalizedEvents = useMemo(() => {
    const unique = new Map<string, LoginEvent>();
    events.forEach((event) => {
      const key = event.authEventKey || event.id;
      const prev = unique.get(key);
      if (!prev || event.createdAt > prev.createdAt) {
        unique.set(key, event);
      }
    });
    return Array.from(unique.values()).sort((a, b) => b.loginAt - a.loginAt);
  }, [events]);

  const groups = useMemo(() => {
    const map = new Map<string, { dayKey: string; dayLabel: string; events: LoginEvent[] }>();
    normalizedEvents.forEach((event) => {
      const date = new Date(event.loginAt);
      const dayKey = dayKeyFromTs(event.loginAt);
      const dayLabel = date.toLocaleDateString('es-ES', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
      const row = map.get(dayKey) ?? { dayKey, dayLabel, events: [] };
      row.events.push(event);
      map.set(dayKey, row);
    });
    return Array.from(map.values()).sort((a, b) => (a.dayKey < b.dayKey ? 1 : -1));
  }, [normalizedEvents]);

  const [selectedDay, setSelectedDay] = useState<string>('');
  const [expandedDays, setExpandedDays] = useState<Record<string, boolean>>({});

  const visibleGroups = useMemo(
    () => (selectedDay ? groups.filter((group) => group.dayKey === selectedDay) : groups),
    [groups, selectedDay]
  );

  const uniqueUsers = useMemo(() => new Set(normalizedEvents.map((row) => row.email)).size, [normalizedEvents]);

  const todayKey = dayKeyFromTs(Date.now());
  const todayCount = useMemo(
    () => normalizedEvents.filter((row) => dayKeyFromTs(row.loginAt) === todayKey).length,
    [normalizedEvents, todayKey]
  );

  const accessRows = useMemo(
    () =>
      accessProfiles
        .map((profile) => {
          const clientLabel = profile.clientId
            ? getClientDisplayName(profile.clientId, contacts)
            : profile.uid;
          return {
            ...profile,
            clientLabel: clientLabel.trim()
          };
        })
        .sort((a, b) => a.clientLabel.localeCompare(b.clientLabel)),
    [accessProfiles, contacts]
  );

  const onlineRows = useMemo(() => {
    const profilesByUid = new Map(accessProfiles.map((profile) => [profile.uid, profile]));
    return onlinePresence
      .filter((presence) => (
        presence.presenceVersion === ACTIVE_PRESENCE_VERSION &&
        presence.lastSeen >= presenceNow - 130_000
      ))
      .map((presence) => {
        const profile = profilesByUid.get(presence.uid);
        if (!profile || profile.active === false) return null;
        return {
          uid: presence.uid,
          user: profile.loginId || presence.email.split('@')[0] || 'Usuario',
          client: profile.clientId ? getClientDisplayName(profile.clientId, contacts) : '',
          lastSeen: presence.lastSeen
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null)
      .sort((left, right) => right.lastSeen - left.lastSeen);
  }, [accessProfiles, contacts, onlinePresence, presenceNow]);

  return (
    <div className="glass-card fade-in" style={{ display: 'grid', gap: 14 }}>
      <section className="admin-online-panel">
        <header>
          <div>
            <h3>Conectados ahora</h3>
            <p>Clientes con una sesión activa en este momento.</p>
          </div>
          <span>{onlineRows.length} online</span>
        </header>
        {onlineRows.length ? (
          <div className="admin-online-list">
            {onlineRows.map((row) => (
              <article key={row.uid}>
                <i aria-hidden="true" />
                <div>
                  <strong>{row.user}</strong>
                  {row.client ? <span>{row.client}</span> : null}
                </div>
                <small>En línea</small>
              </article>
            ))}
          </div>
        ) : (
          <p className="admin-online-empty">No hay ningún cliente conectado ahora.</p>
        )}
      </section>

      <section className="admin-download-log">
        <header>
          <div>
            <h3>Descargas de informes</h3>
            <p>Usuario, informe, periodo y hora de descarga confirmada por el servidor.</p>
          </div>
          <span>{downloadEvents.length} descargas</span>
        </header>
        {downloadEvents.length ? (
          <div className="admin-download-table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Descarga</th>
                  <th>Usuario</th>
                  <th>Informe</th>
                  <th>Periodo</th>
                  <th>Archivo</th>
                  <th>Datos publicados</th>
                  <th>Accion</th>
                </tr>
              </thead>
              <tbody>
                {downloadEvents.map((event) => (
                  <tr key={event.id}>
                    <td>
                      {event.downloadedAt > 0 ? formatMadridDateTime(event.downloadedAt) : 'Pendiente'}
                      {!event.downloadedAtTrusted ? (
                        <small className="admin-download-time-warning">Registro anterior: hora tomada del dispositivo y no verificada.</small>
                      ) : null}
                    </td>
                    <td><strong>{event.loginId || event.email.split('@')[0] || 'Usuario'}</strong></td>
                    <td>{event.reportLabel || event.reportClientId}</td>
                    <td>{event.periodStart === 'todo' && event.periodEnd === 'todo' ? 'Todo el histórico' : `${event.periodStart} — ${event.periodEnd}`}</td>
                    <td title={event.filename}>{event.filename}</td>
                    <td title="Momento en que esta version de los datos se publico para el cliente">
                      {event.reportUpdatedAt > 0 ? formatMadridDateTime(event.reportUpdatedAt, 'short') : '—'}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="admin-download-delete"
                        disabled={deletingDownloadId === event.id}
                        onClick={() => { void onDeleteDownload(event); }}
                      >
                        {deletingDownloadId === event.id ? 'Eliminando...' : 'Eliminar'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="admin-download-empty">Todavía no hay descargas registradas.</p>
        )}
      </section>

      <section className="admin-access-assignments" style={{ border: '1px solid #d7d2c8', borderRadius: 12, background: '#fff', overflow: 'hidden' }}>
        <header style={{ padding: '12px 14px', borderBottom: '1px solid #ebe6dd', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <h3 style={{ margin: 0 }}>Asignaciones activas</h3>
            <p className="muted" style={{ margin: '6px 0 0 0' }}>Aqui eliminas una asignacion para volver a crear otra desde Info Clientes.</p>
          </div>
          <span className="badge-soft">{accessRows.length} accesos activos</span>
        </header>
        {accessRows.length === 0 ? (
          <p className="muted" style={{ margin: 0, padding: 14 }}>No hay clientes con acceso asignado.</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 720 }}>
              <thead>
                <tr>
                  <th style={{ textAlign: 'left', fontSize: 12, color: '#5f5a52', padding: '10px 12px', borderBottom: '1px solid #ebe6dd' }}>Cliente</th>
                  <th style={{ textAlign: 'left', fontSize: 12, color: '#5f5a52', padding: '10px 12px', borderBottom: '1px solid #ebe6dd' }}>Usuario</th>
                  <th style={{ textAlign: 'left', fontSize: 12, color: '#5f5a52', padding: '10px 12px', borderBottom: '1px solid #ebe6dd' }}>UID</th>
                  <th style={{ textAlign: 'right', fontSize: 12, color: '#5f5a52', padding: '10px 12px', borderBottom: '1px solid #ebe6dd' }}>Accion</th>
                </tr>
              </thead>
              <tbody>
                {accessRows.map((profile) => (
                  <tr key={profile.uid}>
                    <td style={{ padding: '10px 12px', borderBottom: '1px solid #f1ece2', fontSize: 13 }}>{profile.clientLabel}</td>
                    <td style={{ padding: '10px 12px', borderBottom: '1px solid #f1ece2', fontSize: 13, fontWeight: 700 }}>{profile.loginId || '(sin usuario)'}</td>
                    <td style={{ padding: '10px 12px', borderBottom: '1px solid #f1ece2', fontSize: 12, color: '#5f5a52' }}>{profile.uid}</td>
                    <td style={{ padding: '10px 12px', borderBottom: '1px solid #f1ece2', textAlign: 'right' }}>
                      <button
                        type="button"
                        className="ghost-btn"
                        onClick={() => {
                          void onRevokeAccess(profile);
                        }}
                      >
                        Eliminar asignacion
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div>
          <h3 style={{ margin: 0 }}>Registro de accesos</h3>
          <p className="muted" style={{ marginTop: 6 }}>Detalle dia por dia con usuario y hora de inicio de sesion.</p>
        </div>
        <div style={{ display: 'flex', alignItems: 'stretch', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            style={{ border: '1px solid #0f6d7a', borderRadius: 10, padding: '8px 14px', background: refreshing ? '#e8f1f2' : '#0f6d7a', color: refreshing ? '#0f5f6f' : '#fff', cursor: refreshing ? 'default' : 'pointer', fontWeight: 750 }}
          >
            {refreshing ? 'Recargando...' : 'Recargar accesos'}
          </button>
          <div style={{ border: '1px solid #d7d2c8', background: '#fff', borderRadius: 10, padding: '8px 10px' }}>
            <div style={{ fontSize: 11, color: '#5f5a52' }}>Eventos</div>
            <strong>{normalizedEvents.length}</strong>
          </div>
          <div style={{ border: '1px solid #d7d2c8', background: '#fff', borderRadius: 10, padding: '8px 10px' }}>
            <div style={{ fontSize: 11, color: '#5f5a52' }}>Usuarios</div>
            <strong>{uniqueUsers}</strong>
          </div>
          <div style={{ border: '1px solid #d7d2c8', background: '#fff', borderRadius: 10, padding: '8px 10px' }}>
            <div style={{ fontSize: 11, color: '#5f5a52' }}>Hoy</div>
            <strong>{todayCount}</strong>
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <label htmlFor="access-day-filter" style={{ fontSize: 12, color: '#5f5a52' }}>Filtrar dia</label>
        <input
          id="access-day-filter"
          type="date"
          value={selectedDay}
          onChange={(event) => {
            const nextDay = event.target.value;
            setSelectedDay(nextDay);
            if (nextDay) setExpandedDays((prev) => ({ ...prev, [nextDay]: true }));
          }}
          style={{ border: '1px solid #d7d2c8', borderRadius: 10, padding: '7px 10px', background: '#fff' }}
        />
        <button
          type="button"
          onClick={() => setSelectedDay('')}
          style={{ border: '1px solid #d7d2c8', borderRadius: 10, padding: '7px 10px', background: '#fff', cursor: 'pointer' }}
        >
          Ver todos
        </button>
      </div>

      {error ? <p style={{ margin: 0, color: '#b42318', fontSize: 12 }}>{error}</p> : null}

      {visibleGroups.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>Aun no hay accesos registrados.</p>
      ) : (
        <div style={{ display: 'grid', gap: 12 }}>
          {visibleGroups.map((group) => {
            const expanded = !!expandedDays[group.dayKey];
            const panelId = `access-day-${group.dayKey}`;
            return (
              <section key={group.dayKey} className="admin-access-day-group">
                <button
                  type="button"
                  className="admin-access-day-toggle"
                  aria-expanded={expanded}
                  aria-controls={panelId}
                  onClick={() => setExpandedDays((prev) => ({ ...prev, [group.dayKey]: !expanded }))}
                >
                  <span className="admin-access-day-icon" aria-hidden="true">{expanded ? '-' : '+'}</span>
                  <span className="admin-access-day-label">{group.dayLabel}</span>
                  <span className="admin-access-day-count">{group.events.length} acceso(s)</span>
                </button>
                {expanded ? (
                  <div id={panelId} className="admin-access-day-content">
                    <table>
                      <thead>
                        <tr>
                          <th>Hora</th>
                          <th>Usuario</th>
                        </tr>
                      </thead>
                      <tbody>
                        {group.events.map((event) => (
                          <tr key={event.id}>
                            <td>{new Date(event.loginAt).toLocaleTimeString('es-ES')}</td>
                            <td>{event.email?.includes('@clients.portfolio-manager.local') ? event.email.split('@')[0] : event.email || '(sin dato)'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

const RESTORE_CONFIRMATION_WORD = 'RESTAURAR';

function AdminBackupView({
  busy,
  error,
  success,
  onDownload,
  onRestore
}: {
  busy: boolean;
  error: string | null;
  success: string | null;
  onDownload: () => void;
  onRestore: (
    plan: AdminBackupRestorePlan,
    onProgress: (message: string) => void
  ) => Promise<AdminBackupRestoreResult & { safetyBackupFilename: string }>;
}) {
  const [restoreFileName, setRestoreFileName] = useState<string | null>(null);
  const [restorePlan, setRestorePlan] = useState<AdminBackupRestorePlan | null>(null);
  const [restoreConfirmation, setRestoreConfirmation] = useState('');
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreProgress, setRestoreProgress] = useState<string | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreDone, setRestoreDone] = useState<(AdminBackupRestoreResult & { safetyBackupFilename: string }) | null>(null);

  const selectRestoreFile = async (file: File | undefined) => {
    setRestorePlan(null);
    setRestoreError(null);
    setRestoreDone(null);
    setRestoreConfirmation('');
    setRestoreFileName(file?.name ?? null);
    if (!file) return;
    try {
      setRestorePlan(parseAdminBackup(await file.text()));
    } catch (parseError) {
      setRestoreError(parseError instanceof Error ? parseError.message : 'No se pudo leer el archivo.');
    }
  };

  const runRestore = async () => {
    if (!restorePlan || restoreBusy || restoreConfirmation.trim() !== RESTORE_CONFIRMATION_WORD) return;
    setRestoreBusy(true);
    setRestoreError(null);
    try {
      const result = await onRestore(restorePlan, setRestoreProgress);
      setRestoreDone(result);
      setRestoreProgress(null);
    } catch (restoreFailure) {
      console.error('No se pudo restaurar el backup', restoreFailure);
      setRestoreProgress(null);
      setRestoreError(
        restoreFailure instanceof Error && restoreFailure.message.startsWith('No se pudo descargar')
          ? restoreFailure.message
          : `${restoreFailure instanceof Error ? restoreFailure.message : 'Error desconocido'}. La restauracion no se completo: recarga la pagina y, si hace falta, vuelve a restaurar este archivo o la copia descargada justo antes.`
      );
    } finally {
      setRestoreBusy(false);
    }
  };

  const restoreDate = restorePlan?.createdAt
    ? new Date(restorePlan.createdAt).toLocaleString('es-ES')
    : 'fecha desconocida';

  return (
    <div className="glass-card fade-in" style={{ display: 'grid', gap: 14 }}>
      <section style={{ border: '1px solid #d7d2c8', borderRadius: 12, background: '#fff', overflow: 'hidden' }}>
        <header style={{ padding: '14px 16px', borderBottom: '1px solid #ebe6dd', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <h3 style={{ margin: 0 }}>Backup completo</h3>
            <p className="muted" style={{ margin: '6px 0 0 0' }}>
              Descarga un archivo JSON con todos los datos necesarios para una futura restauracion.
            </p>
          </div>
          <span className="badge-soft">Solo lectura</span>
        </header>
        <div style={{ padding: 16, display: 'grid', gap: 14 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
            <div style={{ border: '1px solid #ebe6dd', borderRadius: 12, padding: 12, background: '#fbfaf7' }}>
              <strong>Incluye datos financieros</strong>
              <p className="muted" style={{ margin: '6px 0 0 0' }}>General, clientes, movimientos, rentabilidades e historicos mensuales.</p>
            </div>
            <div style={{ border: '1px solid #ebe6dd', borderRadius: 12, padding: 12, background: '#fbfaf7' }}>
              <strong>Incluye perfiles</strong>
              <p className="muted" style={{ margin: '6px 0 0 0' }}>Usuarios, loginId, cliente asociado, rol y estado activo/inactivo.</p>
            </div>
            <div style={{ border: '1px solid #ebe6dd', borderRadius: 12, padding: 12, background: '#fbfaf7' }}>
              <strong>No borra nada</strong>
              <p className="muted" style={{ margin: '6px 0 0 0' }}>Este boton solo lee datos y descarga un archivo. No escribe ni reemplaza informacion.</p>
            </div>
          </div>
          <div style={{ border: '1px solid #d7d2c8', borderRadius: 12, padding: 14, background: '#f8fbff' }}>
            <p style={{ margin: 0, color: '#1f2937' }}>
              Importante: no incluye contrasenas reales en claro porque Firebase no permite leerlas. Si algun dia restauramos,
              los datos volveran y las contrasenas se regeneraran o se restauraran desde Firebase Auth.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <button type="button" className="info-add-btn" onClick={onDownload} disabled={busy}>
              {busy ? 'Preparando backup...' : 'Descargar backup completo'}
            </button>
            {success ? <span className="positive" style={{ fontWeight: 700 }}>{success}</span> : null}
            {error ? <span style={{ color: '#b42318', fontWeight: 700 }}>{error}</span> : null}
          </div>
        </div>
      </section>

      <section style={{ border: '1px solid #d7d2c8', borderRadius: 12, background: '#fff', overflow: 'hidden' }}>
        <header style={{ padding: '14px 16px', borderBottom: '1px solid #ebe6dd' }}>
          <h3 style={{ margin: 0 }}>Restaurar desde archivo</h3>
          <p className="muted" style={{ margin: '6px 0 0 0' }}>
            Sube un backup descargado aqui y la web vuelve a dejar los datos como estaban en ese momento.
          </p>
        </header>
        <div style={{ padding: 16, display: 'grid', gap: 14 }}>
          <div style={{ border: '1px solid #d7d2c8', borderRadius: 12, padding: 14, background: '#fffaf0', display: 'grid', gap: 6 }}>
            <strong>Antes de restaurar, se descarga automaticamente un backup del estado actual.</strong>
            <span className="muted">
              Si te equivocas de archivo, puedes restaurar esa copia y volver a como estaba. Nunca se borra nada que no
              este en el archivo. Los clientes ven lo que tenian publicado en la fecha del backup.
            </span>
          </div>

          {restoreDone ? (
            <div style={{ border: '1px solid #9fd8b4', borderRadius: 12, padding: 14, background: '#f0fbf4', display: 'grid', gap: 8 }}>
              <strong className="positive">Restauracion completada.</strong>
              <span>Copia previa descargada: {restoreDone.safetyBackupFilename}</span>
              <span>Datos principales restaurados: {restoreDone.coreWritten} · Datos del navegador: {restoreDone.localKeys}</span>
              <span>
                Historial restaurado: {restoreDone.historyWritten}
                {restoreDone.historyFailed > 0 ? ` · ${restoreDone.historyFailed} registros de historial no se pudieron reescribir (permisos de Firebase); siguen guardados en el archivo.` : ''}
              </span>
              <div>
                <button type="button" className="info-add-btn" onClick={() => window.location.reload()}>
                  Recargar la pagina para ver los datos
                </button>
              </div>
            </div>
          ) : (
            <>
              <label style={{ display: 'grid', gap: 6 }}>
                <span style={{ fontWeight: 700 }}>1. Elige el archivo de backup (.json)</span>
                <input
                  type="file"
                  accept="application/json,.json"
                  disabled={restoreBusy}
                  onChange={(event) => { void selectRestoreFile(event.target.files?.[0]); }}
                />
              </label>

              {restorePlan ? (
                <div style={{ border: '1px solid #ebe6dd', borderRadius: 12, padding: 14, background: '#fbfaf7', display: 'grid', gap: 6 }}>
                  <strong>2. Revisa que es el backup correcto</strong>
                  <span>Archivo: {restoreFileName}</span>
                  <span>Fecha del backup: {restoreDate}{restorePlan.createdByEmail ? ` · hecho por ${restorePlan.createdByEmail}` : ''}</span>
                  <span>
                    Clientes: {restorePlan.summary.clients} ({restorePlan.summary.clientsWithMovements} con movimientos) ·
                    Movimientos: {restorePlan.summary.movements} · Dias con saldo: {restorePlan.summary.dailyFinals}
                  </span>
                  <span>
                    Accesos de clientes: {restorePlan.summary.accessProfiles} · Resumenes publicados: {restorePlan.summary.clientOverviews} ·
                    Mensajes: {restorePlan.summary.supportMessages}
                  </span>
                  <span>
                    Historial (accesos y actividad): {restorePlan.summary.historyRecords} · Datos del navegador: {restorePlan.summary.localKeys}
                  </span>
                  {restorePlan.skippedExpiredReportLinks > 0 ? (
                    <span className="muted">{restorePlan.skippedExpiredReportLinks} enlaces de informe caducados no se restauran (ya no funcionaban).</span>
                  ) : null}
                </div>
              ) : null}

              {restorePlan ? (
                <label style={{ display: 'grid', gap: 6, maxWidth: 360 }}>
                  <span style={{ fontWeight: 700 }}>3. Escribe {RESTORE_CONFIRMATION_WORD} para confirmar</span>
                  <input
                    value={restoreConfirmation}
                    disabled={restoreBusy}
                    autoComplete="off"
                    onChange={(event) => setRestoreConfirmation(event.target.value)}
                  />
                </label>
              ) : null}

              {restorePlan ? (
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="info-delete-btn"
                    onClick={() => { void runRestore(); }}
                    disabled={restoreBusy || restoreConfirmation.trim() !== RESTORE_CONFIRMATION_WORD}
                  >
                    {restoreBusy ? 'Restaurando...' : 'Restaurar este backup'}
                  </button>
                  {restoreProgress ? <span className="muted">{restoreProgress}</span> : null}
                </div>
              ) : null}
            </>
          )}
          {restoreError ? <span style={{ color: '#b42318', fontWeight: 700 }}>{restoreError}</span> : null}
        </div>
      </section>
    </div>
  );
}

export default function App() {
  // Check for report token in URL
  const [reportToken, setReportToken] = useState<string | null>(() => parseReportTokenFromLocation());

  const [activeView, setActiveView] = useState<string>(GENERAL_OPTION);
  const [menuOpen, setMenuOpen] = useState(false);
  // En el movil, al cambiar de pantalla desde el menu se empieza arriba (si no, se quedaba a media pagina).
  const firstViewRef = useRef(true);
  useEffect(() => {
    if (firstViewRef.current) {
      firstViewRef.current = false;
      return;
    }
    if (window.matchMedia('(hover: none), (max-width: 900px)').matches) window.scrollTo({ top: 0 });
  }, [activeView]);
  const [alertMessage, setAlertMessage] = useState<string | null>(null);
  const [portfolioSaveConflict, setPortfolioSaveConflict] = useState(false);
  const [contacts, setContacts] = useState<Record<string, ContactInfo>>(() => {
    // Try loading from localStorage first
    const raw = localStorage.getItem('portfolio-contacts');
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Record<string, Partial<ContactInfo>>;
        // Merge with defaults for any missing clients
        const merged: Record<string, ContactInfo> = {};
        CLIENTS.forEach((c) => {
          merged[c.id] = normalizeContact(parsed[c.id]);
        });
        return merged;
      } catch (e) {
        console.warn('Failed to parse contacts', e);
      }
    }
    // Default: empty contact info
    const initial: Record<string, ContactInfo> = {};
    CLIENTS.forEach((c) => {
      initial[c.id] = { ...EMPTY_CONTACT };
    });
    return initial;
  });
  const [guarantees, setGuarantees] = useState<Record<string, number>>(() => {
    const raw = localStorage.getItem('portfolio-guarantees');
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Record<string, number>;
        const merged: Record<string, number> = {};
        CLIENTS.forEach((c) => { merged[c.id] = parsed[c.id] ?? 0; });
        return merged;
      } catch (e) {
        console.warn('Failed to parse guarantees', e);
      }
    }
    const init: Record<string, number> = {};
    CLIENTS.forEach((c) => { init[c.id] = 0; });
    return init;
  });
  const [comisionesCobradas, setComisionesCobradas] = useState<Record<string, number>>(() => {
    const raw = localStorage.getItem('portfolio-comisiones-cobradas');
    if (raw) {
      try {
        return JSON.parse(raw) as Record<string, number>;
      } catch (e) {
        console.warn('Failed to parse comisiones cobradas', e);
      }
    }
    return {};
  });
  const [comisionEstado, setComisionEstado] = useState<Record<string, boolean>>(() => {
    const raw = localStorage.getItem('portfolio-comision-estado');
    if (raw) {
      try {
        return JSON.parse(raw) as Record<string, boolean>;
      } catch (e) {
        console.warn('Failed to parse comision estado', e);
      }
    }
    return {};
  });
  const derivedFocusDate = useFocusDate();
  const removeClientData = usePortfolioStore((s) => s.removeClientData);
  const setClientMonthlyHistory = usePortfolioStore((s) => s.setClientMonthlyHistory);
  const monthlyHistoryByClient = usePortfolioStore((s) => s.monthlyHistoryByClient);
  const finalByDay = usePortfolioStore((s) => s.finalByDay);
  const movementsByClient = usePortfolioStore((s) => s.movementsByClient);
  const snapshot = usePortfolioStore((s) => s.snapshot);
  const portfolioRevision = usePortfolioStore((s) => s.revision);
  const portfolioInitialized = usePortfolioStore((s) => s.initialized);
  const portfolioSaveStatus = usePortfolioStore((s) => s.saveStatus);
  const portfolioLastSavedAt = usePortfolioStore((s) => s.lastSavedAt);
  const [contactsRevision, setContactsRevision] = useState(() => {
    const existing = localStorage.getItem(CONTACTS_REVISION_STORAGE_KEY);
    if (existing) return existing;
    const initial = createLocalRevision();
    localStorage.setItem(CONTACTS_REVISION_STORAGE_KEY, initial);
    return initial;
  });
  const contactsSerialRef = useRef(serializeContactsForPublicationRevision(contacts));
  const [showBulkMonthlyReturn, setShowBulkMonthlyReturn] = useState(false);
  const [bulkMonthlyMonth, setBulkMonthlyMonth] = useState(`${getYearFromIso(derivedFocusDate)}-01`);
  const [bulkMonthlyReturnText, setBulkMonthlyReturnText] = useState('');
  const [bulkMonthlyClientIds, setBulkMonthlyClientIds] = useState<string[]>([]);
  const [bulkMonthlyOverrideTextByClient, setBulkMonthlyOverrideTextByClient] = useState<Record<string, string>>({});
  const [followUpByClient, setFollowUpByClient] = useState<Record<string, FollowUpTask[]>>(() => {
    const raw = localStorage.getItem('portfolio-followup-by-client');
    if (!raw) return {};
    try {
      return JSON.parse(raw) as Record<string, FollowUpTask[]>;
    } catch (e) {
      console.warn('Failed to parse follow up tasks', e);
      return {};
    }
  });
  const [focusDate, setFocusDate] = useState(derivedFocusDate);
  const generalActiveYear = useMemo(() => getYearFromIso(focusDate), [focusDate]);
  const [toast, setToast] = useState<string | null>(null);
  const [supportUnreadTotal, setSupportUnreadTotal] = useState(0);
  const [currentUserEmail, setCurrentUserEmail] = useState(() => auth.currentUser?.email?.trim().toLowerCase() ?? '');
  const [ownerLoginEvents, setOwnerLoginEvents] = useState<LoginEvent[]>([]);
  const [ownerOnlinePresence, setOwnerOnlinePresence] = useState<OnlinePresence[]>([]);
  const [ownerPresenceNow, setOwnerPresenceNow] = useState(() => Date.now());
  const [ownerReportDownloads, setOwnerReportDownloads] = useState<ReportDownloadEvent[]>([]);
  const [ownerDeletingDownloadId, setOwnerDeletingDownloadId] = useState<string | null>(null);
  const [ownerLoginError, setOwnerLoginError] = useState<string | null>(null);
  const [ownerLoginRefreshBusy, setOwnerLoginRefreshBusy] = useState(false);
  const [ownerLoginNotice, setOwnerLoginNotice] = useState<{ key: string; user: string; loginAt: number } | null>(null);
  const [ownerAccessProfiles, setOwnerAccessProfiles] = useState<AccessProfileRecord[]>([]);
  const knownOwnerLoginKeysRef = useRef<Set<string> | null>(null);
  const ownerAccessProfilesRef = useRef<AccessProfileRecord[]>([]);
  const ownerLoginNoticeTimerRef = useRef<number | null>(null);
  const ownerLoginAudioContextRef = useRef<AudioContext | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [backupSuccess, setBackupSuccess] = useState<string | null>(null);
  const [publicationState, setPublicationState] = useState<ClientPublicationState | null>(null);
  const [publicationLoading, setPublicationLoading] = useState(true);
  const [publicationBusy, setPublicationBusy] = useState(false);
  const [publishCheckOpen, setPublishCheckOpen] = useState(false);
  const [publishCheck, setPublishCheck] = useState<(PublicationCheck & { revision: string }) | null>(null);
  const [publishCheckError, setPublishCheckError] = useState<string | null>(null);
  const [publicationError, setPublicationError] = useState<string | null>(null);
  const initialOverviewSyncRef = useRef<string>('');

  const downloadCurrentAdminBackup = async () => {
    await waitForPendingPortfolioSave();
    const state = usePortfolioStore.getState();
    return createAndDownloadAdminBackup({
      contacts,
      guarantees,
      comisionesCobradas,
      comisionEstado,
      followUpByClient,
      portfolioState: {
        finalByDay: state.finalByDay,
        movementsByClient: state.movementsByClient,
        monthlyHistoryByClient: state.monthlyHistoryByClient
      }
    });
  };

  const handleRestoreAdminBackup = async (
    plan: AdminBackupRestorePlan,
    onProgress: (message: string) => void
  ) => {
    if (!isPrimaryAdmin) throw new Error('Solo el admin principal puede restaurar.');
    if (usePortfolioStore.getState().saveStatus === 'error') {
      throw new Error('Hay un error de guardado pendiente. Recarga la página antes de restaurar.');
    }

    // Copia de seguridad del estado actual antes de tocar nada.
    onProgress('Descargando copia de seguridad del estado actual...');
    let safetyBackup: Awaited<ReturnType<typeof createAndDownloadAdminBackup>>;
    try {
      safetyBackup = await downloadCurrentAdminBackup();
    } catch (error) {
      console.error('No se pudo crear la copia previa a la restauracion', error);
      throw new Error('No se pudo descargar la copia del estado actual. No se ha restaurado nada.');
    }

    // Bloquea el autoguardado para que los datos en memoria no pisen lo restaurado.
    usePortfolioStore.getState().setWriteAccess(false);
    const result = await restoreAdminBackup(plan, onProgress);
    return { ...result, safetyBackupFilename: safetyBackup.filename };
  };

  const handleDownloadAdminBackup = async () => {
    if (!isPrimaryAdmin || backupBusy) return;
    setBackupBusy(true);
    setBackupError(null);
    setBackupSuccess(null);
    try {
      const result = await downloadCurrentAdminBackup();
      setBackupSuccess(`Backup descargado: ${result.filename}`);
      window.dispatchEvent(new CustomEvent('show-toast', { detail: 'Backup completo descargado.' }));
    } catch (error) {
      console.error('No se pudo descargar el backup', error);
      setBackupError('No se pudo descargar el backup. No se ha modificado ningun dato.');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleAddClient = (name?: string) => {
    const created = addClientProfile(name);
    setContacts((prev) => {
      if (prev[created.id]) return prev;
      return { ...prev, [created.id]: { ...EMPTY_CONTACT } };
    });
    setGuarantees((prev) => {
      if (created.id in prev) return prev;
      return { ...prev, [created.id]: 0 };
    });
    setComisionesCobradas((prev) => {
      if (created.id in prev) return prev;
      return { ...prev, [created.id]: 0 };
    });
    setComisionEstado((prev) => {
      if (created.id in prev) return prev;
      return { ...prev, [created.id]: false };
    });
    setFollowUpByClient((prev) => ({ ...prev, [created.id]: prev[created.id] ?? [] }));
    return created;
  };
  const handleDeleteClient = async (clientId: string) => {
    const client = CLIENTS.find((item) => item.id === clientId);
    if (!client || isDemoClient(clientId)) return false;

    try {
      await archiveClientAndRevokeAccess({
        clientId,
        clientName: client.name,
        contact: contacts[clientId],
        guarantee: guarantees[clientId],
        commissionCharged: comisionesCobradas[clientId],
        commissionSettled: comisionEstado[clientId],
        followUp: followUpByClient[clientId],
        movements: movementsByClient[clientId],
        monthlyHistory: monthlyHistoryByClient[clientId]
      });
    } catch (error) {
      console.error('No se pudo archivar y revocar el acceso del cliente', error);
      return false;
    }

    const removed = removeClientProfile(clientId);
    if (!removed) return false;
    removeClientData(clientId);
    setContacts((prev) => {
      if (!(clientId in prev)) return prev;
      const next = { ...prev };
      delete next[clientId];
      return next;
    });
    setGuarantees((prev) => {
      if (!(clientId in prev)) return prev;
      const next = { ...prev };
      delete next[clientId];
      return next;
    });
    setComisionesCobradas((prev) => {
      if (!(clientId in prev)) return prev;
      const next = { ...prev };
      delete next[clientId];
      return next;
    });
    setComisionEstado((prev) => {
      if (!(clientId in prev)) return prev;
      const next = { ...prev };
      delete next[clientId];
      return next;
    });
    setFollowUpByClient((prev) => {
      if (!(clientId in prev)) return prev;
      const next = { ...prev };
      delete next[clientId];
      return next;
    });
    setOwnerAccessProfiles((prev) => prev.filter((profile) => profile.clientId !== clientId));
    if (activeView === clientId) setActiveView(GENERAL_OPTION);
    return true;
  };
  useEffect(() => {
    setFocusDate(derivedFocusDate);
  }, [derivedFocusDate]);

  const allHistoryMonths = useMemo(() => {
    const months: string[] = [];
    for (let year = START_YEAR; year <= END_YEAR; year += 1) {
      for (let month = 1; month <= 12; month += 1) {
        months.push(`${year}-${String(month).padStart(2, '0')}`);
      }
    }
    return months;
  }, []);

  const relevantClientIds = useMemo(() => {
    const portfolioClients = getPortfolioClients();
    const ids = portfolioClients
      .filter((client) => {
        const contact = normalizeContact(contacts[client.id]);
        return (
          hasClientMetadata(contact) ||
          !!movementsByClient[client.id] ||
          !!monthlyHistoryByClient[client.id] ||
          (guarantees[client.id] ?? 0) > 0
        );
      })
      .map((client) => client.id);
    return ids.length > 0 ? ids : portfolioClients.map((client) => client.id);
  }, [contacts, guarantees, movementsByClient, monthlyHistoryByClient]);

  const pendingEligibleClientIds = useMemo(
    () =>
      relevantClientIds.filter((clientId) => {
        const rows = snapshot.clientRowsById[clientId] ?? [];
        const lastRow = [...rows].reverse().find((row) => row.finalBalance !== undefined || row.baseBalance !== undefined);
        const balance = lastRow?.finalBalance ?? lastRow?.baseBalance ?? 0;
        return balance > 0;
      }),
    [relevantClientIds, snapshot.clientRowsById]
  );

  const firstActiveMonthByClient = useMemo(() => {
    const result: Record<string, string | undefined> = {};

    pendingEligibleClientIds.forEach((clientId) => {
      const movementMonths = Object.entries(movementsByClient[clientId] ?? {})
        .filter(([, movement]) =>
          movement.increment !== undefined ||
          movement.decrement !== undefined ||
          movement.manualProfit !== undefined
        )
        .map(([iso]) => iso.slice(0, 7));

      const historyMonths = Object.entries(monthlyHistoryByClient[clientId] ?? {})
        .filter(([, entry]) => hasMonthlyHistoryValue(entry))
        .map(([month]) => month);

      const months = [...movementMonths, ...historyMonths].sort();
      result[clientId] = months[0];
    });

    return result;
  }, [movementsByClient, monthlyHistoryByClient, pendingEligibleClientIds]);

  const monthlyCoverageGaps = useMemo(() => {
    const trackedMonths = allHistoryMonths.filter((month) =>
      pendingEligibleClientIds.some((clientId) => hasMonthlyHistoryValue(monthlyHistoryByClient[clientId]?.[month]))
    );

    return trackedMonths
      .map((month) => ({
        month,
        missingClientIds: pendingEligibleClientIds
          .filter((clientId) => {
            const firstActiveMonth = firstActiveMonthByClient[clientId];
            if (!firstActiveMonth) return false;
            if (month <= firstActiveMonth) return false;
            return !hasMonthlyHistoryValue(monthlyHistoryByClient[clientId]?.[month]);
          })
      }))
      .filter((entry) => entry.missingClientIds.length > 0);
  }, [allHistoryMonths, monthlyHistoryByClient, pendingEligibleClientIds, firstActiveMonthByClient]);

  const latestMonthlyCoverageGap = monthlyCoverageGaps[monthlyCoverageGaps.length - 1];
  const missingClientIdsForBulkMonth = useMemo(
    () =>
      pendingEligibleClientIds.filter((clientId) => {
        const firstActiveMonth = firstActiveMonthByClient[clientId];
        if (!firstActiveMonth) return false;
        if (bulkMonthlyMonth <= firstActiveMonth) return false;
        return !hasMonthlyHistoryValue(monthlyHistoryByClient[clientId]?.[bulkMonthlyMonth]);
      }),
    [bulkMonthlyMonth, monthlyHistoryByClient, pendingEligibleClientIds, firstActiveMonthByClient]
  );

  const bulkMonthEndIso = useMemo(() => dayjs(`${bulkMonthlyMonth}-01`).endOf('month').format('YYYY-MM-DD'), [bulkMonthlyMonth]);
  const bulkMonthGeneralFinal = finalByDay[bulkMonthEndIso];
  const bulkMonthlyReturnByClient = useMemo(
    () =>
      relevantClientIds.reduce<Record<string, number | undefined>>((acc, clientId) => {
        const value = monthlyHistoryByClient[clientId]?.[bulkMonthlyMonth]?.returnPct;
        acc[clientId] = value;
        return acc;
      }, {}),
    [bulkMonthlyMonth, monthlyHistoryByClient, relevantClientIds]
  );
  const getBulkMonthlyReturnText = (month: string) => {
    const values = relevantClientIds
      .map((clientId) => monthlyHistoryByClient[clientId]?.[month]?.returnPct)
      .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
    const dominant = getDominantMonthlyReturn(values);
    return dominant === undefined ? '-' : formatNumberEs(dominant * 100);
  };
  const changeBulkMonthlyMonth = (month: string) => {
    setBulkMonthlyMonth(month);
    setBulkMonthlyReturnText(getBulkMonthlyReturnText(month));
    setBulkMonthlyOverrideTextByClient({});
  };

  useEffect(() => {
    setBulkMonthlyMonth((prev) => (allHistoryMonths.includes(prev) ? prev : `${generalActiveYear}-01`));
  }, [allHistoryMonths, generalActiveYear]);

  const openBulkMonthlyReturnModal = () => {
    const defaultMonth = latestMonthlyCoverageGap?.month ?? `${generalActiveYear}-01`;
    const defaultSelection = latestMonthlyCoverageGap?.missingClientIds.length
      ? latestMonthlyCoverageGap.missingClientIds
      : relevantClientIds;
    setBulkMonthlyMonth(defaultMonth);
    setBulkMonthlyReturnText(getBulkMonthlyReturnText(defaultMonth));
    setBulkMonthlyClientIds(defaultSelection);
    setBulkMonthlyOverrideTextByClient({});
    setShowBulkMonthlyReturn(true);
  };

  const toggleBulkMonthlyClient = (clientId: string) => {
    setBulkMonthlyClientIds((prev) =>
      prev.includes(clientId) ? prev.filter((id) => id !== clientId) : [...prev, clientId]
    );
  };

  const changeBulkMonthlyOverride = (clientId: string, value: string) => {
    setBulkMonthlyOverrideTextByClient((prev) => {
      if (value.trim() === '') {
        const next = { ...prev };
        delete next[clientId];
        return next;
      }
      return { ...prev, [clientId]: value };
    });
  };

  const applyBulkMonthlyReturn = () => {
    if (bulkMonthlyClientIds.length === 0) {
      window.dispatchEvent(new CustomEvent('show-toast', { detail: 'Selecciona al menos un cliente.' }));
      return;
    }

    const generalReturn = parseNumberEs(bulkMonthlyReturnText);
    const valuesByClient: Record<string, number> = {};
    for (const clientId of bulkMonthlyClientIds) {
      const rawOverride = bulkMonthlyOverrideTextByClient[clientId]?.trim();
      const parsedOverride = rawOverride ? parseNumberEs(rawOverride) : undefined;
      const standaloneContributionReturn = getStandaloneContributionReturnForMonth(
        movementsByClient[clientId] ?? {},
        monthlyHistoryByClient[clientId] ?? {},
        bulkMonthlyMonth
      );
      const selectedReturn = parsedOverride !== undefined
        ? parsedOverride / 100
        : standaloneContributionReturn ?? (generalReturn !== undefined ? generalReturn / 100 : undefined);
      if (selectedReturn === undefined) {
        window.dispatchEvent(new CustomEvent('show-toast', { detail: `Falta rentabilidad para ${formatClientDisplayName(clientId, contacts)}.` }));
        return;
      }
      valuesByClient[clientId] = selectedReturn;
    }

    bulkMonthlyClientIds.forEach((clientId) => {
      setClientMonthlyHistory(clientId, bulkMonthlyMonth, 'finalBalance', undefined);
      setClientMonthlyHistory(clientId, bulkMonthlyMonth, 'returnPct', valuesByClient[clientId]);
    });

    setShowBulkMonthlyReturn(false);
    setBulkMonthlyOverrideTextByClient({});
    window.dispatchEvent(new CustomEvent('show-toast', { detail: 'Rentabilidad mensual aplicada.' }));
  };

  // Persist contacts changes
  useEffect(() => {
    const serialised = JSON.stringify(contacts);
    localStorage.setItem('portfolio-contacts', serialised);
    const publicationSerialised = serializeContactsForPublicationRevision(contacts);
    if (contactsSerialRef.current === publicationSerialised) return;
    contactsSerialRef.current = publicationSerialised;
    const nextRevision = createLocalRevision();
    localStorage.setItem(CONTACTS_REVISION_STORAGE_KEY, nextRevision);
    setContactsRevision(nextRevision);
  }, [contacts]);

  // Persist guarantees
  useEffect(() => {
    localStorage.setItem('portfolio-guarantees', JSON.stringify(guarantees));
  }, [guarantees]);

  // Persist comisiones cobradas
  useEffect(() => {
    localStorage.setItem('portfolio-comisiones-cobradas', JSON.stringify(comisionesCobradas));
  }, [comisionesCobradas]);

  // Persist estado cobrada/pending
  useEffect(() => {
    localStorage.setItem('portfolio-comision-estado', JSON.stringify(comisionEstado));
  }, [comisionEstado]);
  useEffect(() => {
    localStorage.setItem('portfolio-followup-by-client', JSON.stringify(followUpByClient));
  }, [followUpByClient]);
  useEffect(() => {
    const today = new Date().toISOString().slice(0, 10);
    const dueToday = Object.values(followUpByClient).flat().filter((t) => !t.done && t.dueDate === today).length;
    if (dueToday <= 0) return;
    const lastAlertDate = localStorage.getItem('portfolio-followup-last-alert-date');
    if (lastAlertDate === today) return;
    localStorage.setItem('portfolio-followup-last-alert-date', today);
    window.dispatchEvent(new CustomEvent('show-toast', { detail: `Tienes ${dueToday} seguimiento(s) para hoy` }));
  }, [followUpByClient]);


  // Persist fecha cobro
  // (fecha cobro ya no se persiste, se muestra la fecha del último decremento)

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      if (!detail) return;
      setToast(detail);
      setTimeout(() => setToast(null), 2000);
    };
    window.addEventListener('show-toast', handler as EventListener);
    return () => window.removeEventListener('show-toast', handler as EventListener);
  }, []);

  useEffect(() => {
    const handleConflict = () => setPortfolioSaveConflict(true);
    window.addEventListener('portfolio-save-conflict', handleConflict);
    return () => window.removeEventListener('portfolio-save-conflict', handleConflict);
  }, []);

  useEffect(() => {
    const handler = () => setActiveView(GENERAL_OPTION);
    window.addEventListener('goto-general', handler);
    return () => window.removeEventListener('goto-general', handler);
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeSupportThreads(
      (rows) => {
        const total = rows.reduce((sum, row) => sum + (row.adminUnreadCount || 0), 0);
        setSupportUnreadTotal(total);
      },
      () => {}
    );
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    const unsubscribe = auth.onAuthStateChanged((user) => {
      setCurrentUserEmail(user?.email?.trim().toLowerCase() ?? '');
    });
    return () => unsubscribe();
  }, []);

  const isPrimaryAdmin = currentUserEmail === 'jibiza90@gmail.com';
  // Retiradas fijas: lista del admin y cuantas hay pendientes (hoy, atrasadas u otra cantidad).
  const recurringWithdrawals = useRecurringWithdrawals(portfolioInitialized);
  // Inversiones especiales: lista del admin y su version (para saber si hay algo pendiente de publicar).
  const specialInvestments = useSpecialInvestments(portfolioInitialized);
  const specialRevision = useMemo(() => {
    if (!specialInvestments.state.investments.length) return '';
    const text = JSON.stringify(toFirestoreSpecialState(specialInvestments.state));
    let hash = 5381;
    for (let index = 0; index < text.length; index += 1) hash = ((hash * 33) ^ text.charCodeAt(index)) >>> 0;
    // "todos": desde el 27/11/2026 las ven todos los clientes (antes solo demo1); asi vuelve a salir pendiente de publicar.
    return `esp-${hash.toString(36)}-${text.length}-todos`;
  }, [specialInvestments.state]);
  const specialClients = useMemo(
    () => CLIENTS.filter((client) => client.id !== 'client-demo').map((client) => ({ id: client.id, label: getClientDisplayName(client.id, contacts) })),
    [contacts]
  );
  const realMovementsByClient = useMemo(
    () => Object.fromEntries(Object.entries(movementsByClient).filter(([clientId]) => !isDemoClient(clientId))),
    [movementsByClient]
  );
  const kpiClients = useMemo(
    () => CLIENTS.filter((client) => !isDemoClient(client.id)).map((client) => ({ id: client.id, label: getClientDisplayName(client.id, contacts) })),
    [contacts]
  );
  const recurringPendingCount = getPendingOccurrences(recurringWithdrawals.state, realMovementsByClient, toIso(new Date())).length;
  const specialPublicationPending = Boolean(
    publicationState && specialInvestments.loaded && (publicationState.specialRevision ?? '') !== specialRevision
  );
  const publicationPending = publicationState
    ? publicationState.revision !== portfolioRevision ||
      publicationState.contactsRevision !== contactsRevision ||
      specialPublicationPending ||
      (publicationState.payloadVersion ?? 0) < CLIENT_PUBLICATION_PAYLOAD_VERSION
    : false;

  useEffect(() => {
    if (!isPrimaryAdmin || !portfolioInitialized) {
      setPublicationLoading(true);
      setPublicationState(null);
      return;
    }

    let cancelled = false;
    setPublicationLoading(true);
    setPublicationError(null);
    void (async () => {
      try {
        const existing = await fetchClientPublicationState();
        const current = existing ?? await ensureClientPublicationBaseline(
          usePortfolioStore.getState().revision,
          contactsRevision
        );
        if (!cancelled) setPublicationState(current);
      } catch (error) {
        console.error('No se pudo cargar el estado de publicacion', error);
        if (!cancelled) setPublicationError('No se pudo comprobar el estado de publicación.');
      } finally {
        if (!cancelled) setPublicationLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isPrimaryAdmin, portfolioInitialized]);

  // Copia de las comisiones del navegador en Firebase (para la informacion fiscal del cliente).
  // Tambien cuando cambian los movimientos: el importe de cada comision depende de ellos.
  const portfolioMovementsForCommissions = usePortfolioStore((state) => state.movementsByClient);
  useEffect(() => {
    if (isPrimaryAdmin && portfolioInitialized) schedulePushCommissionsMirror(3000);
  }, [isPrimaryAdmin, portfolioInitialized, portfolioMovementsForCommissions]);

  useEffect(() => {
    if (
      !isPrimaryAdmin ||
      !portfolioInitialized ||
      portfolioSaveStatus !== 'success' ||
      publicationBusy
    ) return;

    const syncKey = `${portfolioRevision}:${contactsRevision}`;
    if (initialOverviewSyncRef.current === syncKey) return;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          await waitForPendingPortfolioSave();
          const state = usePortfolioStore.getState();
          await syncInitialClientOverviews(
            CLIENTS,
            state.movementsByClient,
            state.monthlyHistoryByClient,
            contacts
          );
          if (!cancelled) initialOverviewSyncRef.current = syncKey;
        } catch (error) {
          console.error('No se pudo sincronizar la posicion inicial provisional', error);
        }
      })();
    }, 350);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    contacts,
    contactsRevision,
    isPrimaryAdmin,
    portfolioInitialized,
    portfolioRevision,
    portfolioSaveStatus,
    publicationBusy
  ]);

  // Comprobacion antes de publicar: calcula lo que vera cada cliente con los datos ya guardados y solo enseña lo raro.
  const openPublishCheck = async () => {
    if (!isPrimaryAdmin || publicationBusy || publicationLoading || !publicationPending) return;
    setPublishCheck(null);
    setPublishCheckError(null);
    setPublishCheckOpen(true);
    try {
      await waitForPendingPortfolioSave();
      const state = usePortfolioStore.getState();
      if (state.saveStatus === 'error') throw new Error('El autoguardado tiene un error pendiente.');
      const published = await fetchPublishedReports();
      // Deja pintar el "Comprobando…" antes del calculo.
      await new Promise((resolve) => window.setTimeout(resolve, 30));
      const check = buildPublicationCheck({
        clientIds: CLIENTS.filter((client) => !isDemoClient(client.id)).map((client) => client.id),
        snapshot: state.snapshot,
        monthlyHistoryByClient: state.monthlyHistoryByClient,
        movementsByClient: state.movementsByClient,
        published: published as Record<string, PublishedReport | null>,
        excluded: PUBLICATION_CHECK_EXCLUDED_CLIENT_IDS
      });
      setPublishCheck({ ...check, revision: state.revision });
    } catch (error) {
      console.error('No se pudo hacer la comprobacion antes de publicar', error);
      setPublishCheckError('No se pudo hacer la comprobación. No se ha publicado nada.');
    }
  };

  const handlePublishClientUpdates = async () => {
    if (!isPrimaryAdmin || publicationBusy || publicationLoading || !publicationPending || !publishCheck) return;

    setPublicationBusy(true);
    setPublicationError(null);
    try {
      await waitForPendingPortfolioSave();
      const state = usePortfolioStore.getState();
      if (state.saveStatus === 'error') {
        throw new Error('El autoguardado tiene un error pendiente.');
      }
      // Si ha cambiado algo mientras miraba la comprobacion, se vuelve a comprobar antes de publicar.
      if (state.revision !== publishCheck.revision) {
        setPublicationBusy(false);
        void openPublishCheck();
        return;
      }
      const published = await publishClientOverviews(
        state.snapshot,
        CLIENTS,
        state.monthlyHistoryByClient,
        contacts,
        { revision: state.revision, contactsRevision, specialRevision },
        specialInvestments.state
      );
      setPublicationState(published);
      setPublishCheckOpen(false);
      window.dispatchEvent(new CustomEvent('show-toast', { detail: 'Actualización publicada para todos los clientes.' }));
    } catch (error) {
      console.error('No se pudieron publicar las actualizaciones', error);
      setPublishCheckOpen(false);
      setPublicationError('No se pudo publicar. Tus cambios siguen guardados y pendientes.');
    } finally {
      setPublicationBusy(false);
    }
  };

  // Boton de la pestaña "Inversiones especiales": publica solo eso, no los datos generales.
  const handlePublishSpecialOnly = async () => {
    if (!isPrimaryAdmin || publicationBusy || publicationLoading || !specialPublicationPending) return;
    setPublicationBusy(true);
    setPublicationError(null);
    try {
      const published = await publishSpecialInvestmentsOnly(CLIENTS, specialInvestments.state, specialRevision);
      if (published) setPublicationState(published);
      window.dispatchEvent(new CustomEvent('show-toast', { detail: 'Inversiones especiales publicadas. El resto no se ha tocado.' }));
    } catch (error) {
      console.error('No se pudieron publicar las inversiones especiales', error);
      setPublicationError('No se pudo publicar. Las inversiones especiales siguen guardadas y pendientes.');
    } finally {
      setPublicationBusy(false);
    }
  };
  const specialPublicationView = activeView === ESPECIALES_VIEW;

  // "Ver qué cambia": compara lo publicado con lo que verá cada cliente si se publica ahora. Solo lee.
  const loadPendingChanges = async () => {
    await waitForPendingPortfolioSave();
    const state = usePortfolioStore.getState();
    const published = await fetchPublishedOverviews();
    const realClients = CLIENTS.filter((client) => !isDemoClient(client.id));
    const next = buildPendingOverviews(state.snapshot, realClients, state.monthlyHistoryByClient, contacts, specialInvestments.state, published);
    return buildPublicationDiff({
      clientIds: realClients.map((client) => client.id),
      published,
      next,
      only: specialPublicationView ? 'special' : undefined
    });
  };

  useEffect(() => {
    if (!isPrimaryAdmin && (activeView === ACCESOS_VIEW || activeView === ACTIVIDAD_VIEW || activeView === BACKUP_VIEW || activeView === FISCAL_VIEW)) {
      setActiveView(GENERAL_OPTION);
    }
  }, [activeView, isPrimaryAdmin]);

  const handleRefreshOwnerLogins = async () => {
    if (!isPrimaryAdmin || ownerLoginRefreshBusy) return;
    setOwnerLoginRefreshBusy(true);
    setOwnerLoginError(null);
    try {
      const [events, profiles, presence, downloads] = await Promise.all([
        fetchLoginEvents(),
        listClientAccessProfiles(),
        fetchOnlinePresence(),
        fetchReportDownloadEvents()
      ]);
      setOwnerLoginEvents(events);
      setOwnerAccessProfiles(profiles);
      setOwnerOnlinePresence(presence);
      setOwnerReportDownloads(downloads);
      setOwnerPresenceNow(Date.now());
      window.dispatchEvent(new CustomEvent('show-toast', { detail: 'Registro de accesos actualizado' }));
    } catch (error) {
      console.error('No se pudo recargar el registro de accesos', error);
      setOwnerLoginError('No se pudo recargar la actividad de accesos.');
    } finally {
      setOwnerLoginRefreshBusy(false);
    }
  };

  const playOwnerLoginSound = () => {
    try {
      const AudioContextClass = window.AudioContext
        || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioContextClass) return;
      const context = ownerLoginAudioContextRef.current ?? new AudioContextClass();
      ownerLoginAudioContextRef.current = context;
      if (context.state === 'suspended') void context.resume();
      const startAt = context.currentTime + 0.02;
      [659.25, 783.99].forEach((frequency, index) => {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        const toneStart = startAt + (index * 0.11);
        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(frequency, toneStart);
        gain.gain.setValueAtTime(0.0001, toneStart);
        gain.gain.exponentialRampToValueAtTime(0.12, toneStart + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, toneStart + 0.2);
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start(toneStart);
        oscillator.stop(toneStart + 0.21);
      });
    } catch (error) {
      console.debug('El navegador ha bloqueado el sonido del aviso de acceso', error);
    }
  };

  useEffect(() => {
    if (!isPrimaryAdmin) return;
    const unlockAudio = () => {
      const AudioContextClass = window.AudioContext
        || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioContextClass) return;
      const context = ownerLoginAudioContextRef.current ?? new AudioContextClass();
      ownerLoginAudioContextRef.current = context;
      if (context.state === 'suspended') void context.resume();
    };
    window.addEventListener('pointerdown', unlockAudio, { once: true });
    window.addEventListener('keydown', unlockAudio, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('keydown', unlockAudio);
    };
  }, [isPrimaryAdmin]);

  useEffect(() => {
    if (!isPrimaryAdmin) {
      setOwnerReportDownloads([]);
      return;
    }
    return subscribeReportDownloadEvents(
      (events) => setOwnerReportDownloads(events),
      (error) => console.error('No se pudo cargar el registro de descargas', error)
    );
  }, [isPrimaryAdmin]);

  useEffect(() => {
    if (!isPrimaryAdmin) {
      setOwnerOnlinePresence([]);
      return;
    }
    const unsubscribe = subscribeOnlinePresence(
      (presence) => {
        setOwnerOnlinePresence(presence);
        setOwnerPresenceNow(Date.now());
      },
      (error) => {
        console.error('No se pudo cargar la presencia online', error);
      }
    );
    const timerId = window.setInterval(() => setOwnerPresenceNow(Date.now()), 15_000);
    return () => {
      unsubscribe();
      window.clearInterval(timerId);
    };
  }, [isPrimaryAdmin]);

  useEffect(() => {
    if (!isPrimaryAdmin) {
      setOwnerLoginEvents([]);
      setOwnerLoginError(null);
      setOwnerAccessProfiles([]);
      setOwnerLoginNotice(null);
      knownOwnerLoginKeysRef.current = null;
      return;
    }
    knownOwnerLoginKeysRef.current = null;
    const unsubscribe = subscribeLoginEvents(
      (events) => {
        const eventKey = (event: LoginEvent) => event.authEventKey || event.id;
        const nextKeys = new Set(events.map(eventKey));
        const knownKeys = knownOwnerLoginKeysRef.current;
        if (knownKeys && document.visibilityState === 'visible') {
          const newestLogin = events
            .filter((event) => !knownKeys.has(eventKey(event)) && event.uid !== auth.currentUser?.uid)
            .sort((left, right) => right.createdAt - left.createdAt)[0];
          if (newestLogin) {
            const profile = ownerAccessProfilesRef.current.find((item) => item.uid === newestLogin.uid);
            const user = profile?.loginId || (newestLogin.email.includes('@') ? newestLogin.email.split('@')[0] : newestLogin.email) || 'Usuario desconocido';
            setOwnerLoginNotice({ key: eventKey(newestLogin), user, loginAt: newestLogin.loginAt });
            playOwnerLoginSound();
            if (ownerLoginNoticeTimerRef.current !== null) {
              window.clearTimeout(ownerLoginNoticeTimerRef.current);
            }
            ownerLoginNoticeTimerRef.current = window.setTimeout(() => {
              setOwnerLoginNotice(null);
              ownerLoginNoticeTimerRef.current = null;
            }, 7000);
          }
        }
        knownOwnerLoginKeysRef.current = nextKeys;
        setOwnerLoginEvents(events);
        setOwnerLoginError(null);
      },
      () => {
        setOwnerLoginError('No se pudo cargar actividad de accesos.');
      }
    );
    return () => {
      unsubscribe();
      if (ownerLoginNoticeTimerRef.current !== null) {
        window.clearTimeout(ownerLoginNoticeTimerRef.current);
        ownerLoginNoticeTimerRef.current = null;
      }
    };
  }, [isPrimaryAdmin]);

  useEffect(() => {
    ownerAccessProfilesRef.current = ownerAccessProfiles;
  }, [ownerAccessProfiles]);

  useEffect(() => {
    if (!isPrimaryAdmin) return;
    let cancelled = false;
    void (async () => {
      try {
        const profiles = await listClientAccessProfiles();
        if (!cancelled) setOwnerAccessProfiles(profiles);
      } catch (error) {
        console.error('No se pudieron cargar los accesos activos', error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isPrimaryAdmin, ownerLoginEvents.length]);

  useEffect(() => {
    if (!ownerAccessProfiles.length) return;
    setContacts((prev) => {
      let changed = false;
      const next = { ...prev };

      ownerAccessProfiles.forEach((profile) => {
        if (!profile.clientId) return;
        const parsed = splitFullName(profile.displayName);
        if (!parsed.name && !parsed.surname) return;

        const current = normalizeContact(next[profile.clientId]);
        if (current.name || current.surname) return;

        next[profile.clientId] = { ...current, ...parsed };
        changed = true;
      });

      return changed ? next : prev;
    });
  }, [ownerAccessProfiles]);

  const handleRevokeClientAccess = async (profile: AccessProfileRecord) => {
    const confirmed = window.confirm(`Eliminar la asignacion del usuario ${profile.loginId || profile.uid}?`);
    if (!confirmed) return;

    try {
      await revokeClientAccess(profile.uid);
      setOwnerAccessProfiles((prev) => prev.filter((item) => item.uid !== profile.uid));
      window.dispatchEvent(new CustomEvent('show-toast', { detail: 'Asignacion eliminada' }));
    } catch (error) {
      console.error(error);
      window.dispatchEvent(new CustomEvent('show-toast', { detail: 'No se pudo eliminar la asignacion' }));
    }
  };

  const handleDeleteReportDownload = async (event: ReportDownloadEvent) => {
    if (!isPrimaryAdmin || ownerDeletingDownloadId) return;
    const userLabel = event.loginId || event.email.split('@')[0] || 'Usuario';
    const confirmed = window.confirm(
      `Eliminar del registro la descarga de ${userLabel} del ${new Date(event.downloadedAt).toLocaleString('es-ES')}?`
    );
    if (!confirmed) return;

    setOwnerDeletingDownloadId(event.id);
    try {
      await deleteReportDownloadEvent(event.id);
      setOwnerReportDownloads((prev) => prev.filter((item) => item.id !== event.id));
      window.dispatchEvent(new CustomEvent('show-toast', { detail: 'Descarga eliminada del registro' }));
    } catch (error) {
      console.error('No se pudo eliminar la descarga del registro', error);
      window.dispatchEvent(new CustomEvent('show-toast', { detail: 'No se pudo eliminar la descarga' }));
    } finally {
      setOwnerDeletingDownloadId(null);
    }
  };

  return (
    <div className="app-shell">
      {portfolioSaveConflict ? (
        <div className="modal-backdrop">
          <div className="modal-card" role="alertdialog" aria-modal="true" aria-labelledby="portfolio-conflict-title">
            <div className="modal-header">
              <strong id="portfolio-conflict-title">Guardado bloqueado</strong>
            </div>
            <div className="modal-body">
              <p>
                La cartera ha cambiado desde otra pestaña o dispositivo. Este guardado se ha detenido para no sobrescribir información más reciente.
              </p>
              <p><strong>Recarga ahora para continuar con la última versión guardada.</strong></p>
            </div>
            <div className="modal-actions">
              <button className="primary" onClick={() => window.location.reload()}>Recargar datos</button>
            </div>
          </div>
        </div>
      ) : null}
      {alertMessage && (
        <div className="modal-backdrop" onClick={() => setAlertMessage(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <strong>Saldo excedido</strong>
              <button onClick={() => setAlertMessage(null)}>×</button>
            </div>
            <div className="modal-body">
              <p>{alertMessage}</p>
            </div>
            <div className="modal-actions">
              <button className="primary" onClick={() => setAlertMessage(null)}>Entendido</button>
            </div>
          </div>
        </div>
      )}
      <div
        className="side-hover-zone"
        onMouseEnter={() => setMenuOpen(true)}
        onMouseLeave={() => setMenuOpen(false)}
      />
      {/* En el movil no hay raton: el menu se abre con este boton. */}
      <button
        type="button"
        className={clsx('side-rail-toggle', menuOpen && 'is-open')}
        aria-expanded={menuOpen}
        aria-controls="admin-side-menu"
        onClick={() => setMenuOpen((open) => !open)}
      >
        {menuOpen ? '✕ Cerrar' : '☰ Menú'}
      </button>
      {menuOpen ? <div className="side-rail-backdrop" aria-hidden="true" onClick={() => setMenuOpen(false)} /> : null}
      <div
        id="admin-side-menu"
        className={clsx('side-rail', menuOpen && 'open')}
        onMouseEnter={() => setMenuOpen(true)}
        onMouseLeave={() => setMenuOpen(false)}
      >
        <div className="side-rail-header">
          <span className="eyebrow">Menú</span>
          <h4>Accesos</h4>
        </div>
        <button
          className={clsx('side-link', activeView === GENERAL_OPTION && 'active')}
          onClick={() => { setActiveView(GENERAL_OPTION); setMenuOpen(false); }}
        >
          General
        </button>
        <button
          className={clsx('side-link', activeView === INFO_VIEW && 'active')}
          onClick={() => { setActiveView(INFO_VIEW); setMenuOpen(false); }}
        >
          Info Clientes
        </button>
        <button
          className={clsx('side-link', activeView === COMISIONES_VIEW && 'active')}
          onClick={() => { setActiveView(COMISIONES_VIEW); setMenuOpen(false); }}
        >
          Comisiones
        </button>
        <button
          className={clsx('side-link', activeView === RETIRADAS_VIEW && 'active')}
          onClick={() => { setActiveView(RETIRADAS_VIEW); setMenuOpen(false); }}
        >
          Ingresos y retiradas {recurringPendingCount > 0 ? `(${recurringPendingCount})` : ''}
        </button>
        <button
          className={clsx('side-link', activeView === ESPECIALES_VIEW && 'active')}
          onClick={() => { setActiveView(ESPECIALES_VIEW); setMenuOpen(false); }}
        >
          Inversiones especiales
        </button>
        <button
          className={clsx('side-link', activeView === KPIS_VIEW && 'active')}
          onClick={() => { setActiveView(KPIS_VIEW); setMenuOpen(false); }}
        >
          KPIs
        </button>
        <button
          className={clsx('side-link', activeView === AUDIT_VIEW && 'active')}
          onClick={() => { setActiveView(AUDIT_VIEW); setMenuOpen(false); }}
        >
          Auditoría
        </button>
        <button
          className={clsx('side-link', activeView === INFORMES_VIEW && 'active')}
          onClick={() => { setActiveView(INFORMES_VIEW); setMenuOpen(false); }}
        >
          Informes
        </button>
        <button
          className={clsx('side-link', activeView === STATS_VIEW && 'active')}
          onClick={() => { setActiveView(STATS_VIEW); setMenuOpen(false); }}
        >
          Estadísticas
        </button>
        <button
          className={clsx('side-link', activeView === SEGUIMIENTO_VIEW && 'active')}
          onClick={() => { setActiveView(SEGUIMIENTO_VIEW); setMenuOpen(false); }}
        >
          Seguimiento
        </button>
        {isPrimaryAdmin ? (
          <>
            <button
              className={clsx('side-link', activeView === ACCESOS_VIEW && 'active')}
              onClick={() => { setActiveView(ACCESOS_VIEW); setMenuOpen(false); }}
            >
              Accesos
            </button>
            <button
              className={clsx('side-link', activeView === ACTIVIDAD_VIEW && 'active')}
              onClick={() => { setActiveView(ACTIVIDAD_VIEW); setMenuOpen(false); }}
            >
              Actividad clientes
            </button>
            <button
              className={clsx('side-link', activeView === BACKUP_VIEW && 'active')}
              onClick={() => { setActiveView(BACKUP_VIEW); setMenuOpen(false); }}
            >
              Backup
            </button>
            <button
              className={clsx('side-link', activeView === FISCAL_VIEW && 'active')}
              onClick={() => { setActiveView(FISCAL_VIEW); setMenuOpen(false); }}
            >
              Información fiscal
            </button>
          </>
        ) : null}
        <button
          className={clsx('side-link', activeView === MENSAJES_VIEW && 'active')}
          onClick={() => { setActiveView(MENSAJES_VIEW); setMenuOpen(false); }}
        >
          Mensajes {supportUnreadTotal > 0 ? `(${supportUnreadTotal})` : ''}
        </button>
      </div>

      <div className="hero glass-card fade-in">
        <div>
          <div className="eyebrow">Gestión de cartera</div>
          <h1>Portfolio Manager</h1>
          <p className="hero-copy">Seguimiento diario de inversiones y rentabilidad por cliente.</p>
        </div>
        {!reportToken && (
          <div className="hero-side">
            <div className="hero-client-picker">
              <label htmlFor="hero-client-select">Seleccionar cliente</label>
              <div className="select-wrapper">
                <select
                  id="hero-client-select"
                  value={activeView === GENERAL_OPTION ? GENERAL_OPTION : CLIENTS.find((c) => c.id === activeView)?.id || ''}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (!v) return;
                    setActiveView(v);
                  }}
                >
                  <option value="">Elige un cliente…</option>
                  <option value={GENERAL_OPTION}>General (todos)</option>
                  {CLIENTS.map((c) => {
                    const label = getClientDisplayName(c.id, contacts);
                    return (
                      <option key={c.id} value={c.id}>{label}</option>
                    );
                  })}
                </select>
              </div>
              <p className="hero-helper">Visible en todas las vistas. Cambia rápido entre clientes.</p>
            </div>
          </div>
        )}
      </div>

      {isPrimaryAdmin && !reportToken ? (
        <section className={`client-publication-control glass-card ${(specialPublicationView ? specialPublicationPending : publicationPending) ? 'has-pending' : 'is-published'}`}>
          <div className="client-publication-copy">
            <div className="client-publication-heading">
              <span className="eyebrow">{specialPublicationView ? 'Publicación de inversiones especiales' : 'Publicación de clientes'}</span>
              <AutosaveIndicator status={portfolioSaveStatus} />
            </div>
            <strong>
              {publicationLoading
                ? 'Comprobando estado...'
                : specialPublicationView
                  ? specialPublicationPending
                    ? 'Inversiones especiales pendientes de publicar'
                    : 'Las inversiones especiales están publicadas'
                  : publicationPending
                    ? 'Cambios guardados pendientes de publicar'
                    : 'Los clientes están actualizados'}
            </strong>
            <p>
              {specialPublicationView
                ? 'Desde aquí solo se publican las inversiones especiales. El resto de cambios no se envía a los clientes.'
                : 'El autoguardado permanece activo. Los clientes solo reciben los cambios cuando confirmas la publicación.'}
            </p>
            <div className="client-publication-meta">
              <span>
                Último guardado: {portfolioLastSavedAt ? new Date(portfolioLastSavedAt).toLocaleString('es-ES') : '—'}
              </span>
              <span>
                Última publicación: {publicationState?.publishedAt ? new Date(publicationState.publishedAt).toLocaleString('es-ES') : '—'}
              </span>
            </div>
            {publicationError ? <span className="client-publication-error">{publicationError}</span> : null}
          </div>
          <button
            type="button"
            className="client-publication-button"
            onClick={() => { void (specialPublicationView ? handlePublishSpecialOnly() : openPublishCheck()); }}
            disabled={
              publicationLoading ||
              publicationBusy ||
              (specialPublicationView ? !specialPublicationPending : !publicationPending || portfolioSaveStatus === 'error')
            }
          >
            {publicationBusy
              ? 'Publicando...'
              : specialPublicationView
                ? specialPublicationPending
                  ? 'Publicar inversiones especiales'
                  : 'Inversiones especiales publicadas'
                : publicationPending
                  ? 'Publicar actualización'
                  : 'Clientes actualizados'}
          </button>
          {!publicationLoading && (specialPublicationView ? specialPublicationPending : publicationPending) ? (
            <PendingChangesPanel
              key={specialPublicationView ? 'special' : 'all'}
              load={loadPendingChanges}
              nameOf={(clientId) => getClientDisplayName(clientId, contacts)}
              emptyText={specialPublicationView
                ? 'Ningún cliente verá cambios en sus operaciones puntuales.'
                : 'Ningún cliente verá ningún número distinto: solo hay cambios internos (por ejemplo, una mejora de la web o datos que no salen en su informe).'}
            />
          ) : null}
        </section>
      ) : null}

      {publishCheckOpen && isPrimaryAdmin ? (
        <PublicationCheckDialog
          check={publishCheck}
          error={publishCheckError}
          busy={publicationBusy}
          nameOf={(clientId) => getClientDisplayName(clientId, contacts)}
          onConfirm={() => { void handlePublishClientUpdates(); }}
          onCancel={() => setPublishCheckOpen(false)}
        />
      ) : null}

      {reportToken ? (
        <ReportView token={reportToken} />
      ) : activeView === GENERAL_OPTION ? (
        <>
          <TotalsBanner />
          <DailyGrid
            focusDate={focusDate}
            setFocusDate={setFocusDate}
            contacts={contacts}
            onOpenMonthlyReturnTool={openBulkMonthlyReturnModal}
            latestMonthlyCoverageGap={latestMonthlyCoverageGap}
          />
        </>
      ) : activeView === INFO_VIEW ? (
        <InfoClientes
          contacts={contacts}
          setContacts={setContacts}
          guarantees={guarantees}
          setGuarantees={setGuarantees}
          onAddClient={handleAddClient}
          onDeleteClient={handleDeleteClient}
          isPrimaryAdmin={isPrimaryAdmin}
        />
      ) : activeView === COMISIONES_VIEW ? (
        <ComisionesView
          contacts={contacts}
          comisionesCobradas={comisionesCobradas}
          setComisionesCobradas={setComisionesCobradas}
          comisionEstado={comisionEstado}
          setComisionEstado={setComisionEstado}
        />
      ) : activeView === RETIRADAS_VIEW ? (
        <AdminWithdrawalsView
          clients={CLIENTS.filter((client) => !isDemoClient(client.id)).map((client) => ({ id: client.id, label: getClientDisplayName(client.id, contacts) }))}
          movementsByClient={realMovementsByClient}
          state={recurringWithdrawals.state}
          onUpdate={recurringWithdrawals.update}
          error={recurringWithdrawals.error}
        />
      ) : activeView === ESPECIALES_VIEW ? (
        <AdminSpecialInvestmentsView
          clients={specialClients}
          state={specialInvestments.state}
          onUpdate={specialInvestments.update}
          error={specialInvestments.error}
        />
      ) : activeView === AUDIT_VIEW ? (
        <AdminAuditView
          clients={kpiClients}
          snapshot={snapshot}
          movementsByClient={realMovementsByClient}
          monthlyHistoryByClient={monthlyHistoryByClient}
          contacts={contacts}
        />
      ) : activeView === KPIS_VIEW ? (
        <AdminKpisView
          clients={kpiClients}
          snapshot={snapshot}
          movementsByClient={realMovementsByClient}
          monthlyHistoryByClient={monthlyHistoryByClient}
          recurring={recurringWithdrawals.state}
          contacts={contacts}
          special={specialInvestments.state}
        />
      ) : activeView === INFORMES_VIEW ? (
        <InformesView contacts={contacts} />
      ) : activeView === STATS_VIEW ? (
        <StatsView contacts={contacts} />
      ) : activeView === SEGUIMIENTO_VIEW ? (
        <SeguimientoView contacts={contacts} followUpByClient={followUpByClient} setFollowUpByClient={setFollowUpByClient} />
      ) : activeView === ACCESOS_VIEW && isPrimaryAdmin ? (
        <LoginAccessView
          events={ownerLoginEvents}
          onlinePresence={ownerOnlinePresence}
          presenceNow={ownerPresenceNow}
          downloadEvents={ownerReportDownloads}
          deletingDownloadId={ownerDeletingDownloadId}
          error={ownerLoginError}
          accessProfiles={ownerAccessProfiles}
          contacts={contacts}
          onDeleteDownload={handleDeleteReportDownload}
          onRevokeAccess={handleRevokeClientAccess}
          onRefresh={() => { void handleRefreshOwnerLogins(); }}
          refreshing={ownerLoginRefreshBusy}
        />
      ) : activeView === ACTIVIDAD_VIEW && isPrimaryAdmin ? (
        <ClientActivityView
          clients={CLIENTS.map((client) => ({ id: client.id, label: getClientDisplayName(client.id, contacts) }))}
          accessProfiles={ownerAccessProfiles}
          downloadEvents={ownerReportDownloads}
          loginEvents={ownerLoginEvents}
        />
      ) : activeView === BACKUP_VIEW && isPrimaryAdmin ? (
        <AdminBackupView
          busy={backupBusy}
          error={backupError}
          success={backupSuccess}
          onDownload={handleDownloadAdminBackup}
          onRestore={handleRestoreAdminBackup}
        />
      ) : activeView === FISCAL_VIEW && isPrimaryAdmin ? (
        <AdminFiscalInfo clients={CLIENTS.filter((client) => client.id !== 'client-demo').map((client) => ({ id: client.id, label: getClientDisplayName(client.id, contacts) }))} />
      ) : activeView === MENSAJES_VIEW ? (
        <AdminMessagesView contacts={contacts} />
      ) : (
        <ClientPanel
          key={`client-panel-${activeView}`}
          clientId={activeView}
          focusDate={focusDate}
          contacts={contacts}
          setAlertMessage={setAlertMessage}
          canPreviewClientReport={isPrimaryAdmin}
        />
      )}
      <BulkMonthlyReturnModal
        open={activeView === GENERAL_OPTION && showBulkMonthlyReturn}
        onClose={() => setShowBulkMonthlyReturn(false)}
        month={bulkMonthlyMonth}
        onMonthChange={changeBulkMonthlyMonth}
        returnText={bulkMonthlyReturnText}
        onReturnTextChange={setBulkMonthlyReturnText}
        selectedClientIds={bulkMonthlyClientIds}
        onToggleClient={toggleBulkMonthlyClient}
        onSelectAll={() => setBulkMonthlyClientIds(relevantClientIds)}
        onSelectMissing={() => setBulkMonthlyClientIds(missingClientIdsForBulkMonth)}
        onClear={() => setBulkMonthlyClientIds([])}
        onApply={applyBulkMonthlyReturn}
        contacts={contacts}
        clientIds={relevantClientIds}
        months={allHistoryMonths}
        missingClientIdsForMonth={missingClientIdsForBulkMonth}
        monthlyReturnByClient={bulkMonthlyReturnByClient}
        overrideReturnTextByClient={bulkMonthlyOverrideTextByClient}
        onOverrideReturnTextChange={changeBulkMonthlyOverride}
        latestCoverageGap={latestMonthlyCoverageGap}
        generalMonthFinal={bulkMonthGeneralFinal}
      />
      {isPrimaryAdmin && ownerLoginNotice ? (
        <aside className="admin-login-notice" role="status" aria-live="polite">
          <span className="admin-login-notice-dot" aria-hidden="true" />
          <div>
            <strong>Nuevo acceso</strong>
            <span>
              Se ha conectado <b>{ownerLoginNotice.user}</b> a las{' '}
              {new Date(ownerLoginNotice.loginAt).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}
            </span>
          </div>
          <button type="button" aria-label="Cerrar aviso" onClick={() => setOwnerLoginNotice(null)}>×</button>
        </aside>
      ) : null}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

function InfoClientes({
  contacts,
  setContacts,
  guarantees,
  setGuarantees,
  onAddClient,
  onDeleteClient,
  isPrimaryAdmin
}: {
  contacts: Record<string, ContactInfo>;
  setContacts: React.Dispatch<React.SetStateAction<Record<string, ContactInfo>>>;
  guarantees: Record<string, number>;
  setGuarantees: React.Dispatch<React.SetStateAction<Record<string, number>>>;
  onAddClient: (name?: string) => { id: string; name: string };
  onDeleteClient: (clientId: string) => Promise<boolean>;
  isPrimaryAdmin: boolean;
}) {
  const { snapshot } = usePortfolioStore();
  const derivedFocusDate = useFocusDate();
  const activeYear = useMemo(() => getYearFromIso(derivedFocusDate), [derivedFocusDate]);
  const [selectedId, setSelectedId] = useState(CLIENTS[0]?.id || '');
  const [search, setSearch] = useState('');
  const [newClientName, setNewClientName] = useState('');
  const [monthPopupKey, setMonthPopupKey] = useState<'profit' | 'return' | null>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const [guaranteeTooltip, setGuaranteeTooltip] = useState<{ x: number; y: number } | null>(null);
  const [waitlistTooltip, setWaitlistTooltip] = useState<{ x: number; y: number } | null>(null);
  const [accessLoginId, setAccessLoginId] = useState('');
  const [accessPassword, setAccessPassword] = useState('');
  const [accessBusy, setAccessBusy] = useState(false);
  const [accessMessage, setAccessMessage] = useState<string | null>(null);
  const [clientAccessProfile, setClientAccessProfile] = useState<AccessProfileRecord | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [contributionJourneyBusy, setContributionJourneyBusy] = useState(false);
  const [contributionJourneyError, setContributionJourneyError] = useState<string | null>(null);

  const filteredClients = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return CLIENTS;
    return CLIENTS.filter((c) => {
      const ct = contacts[c.id];
      const full = `${c.name} ${ct?.name ?? ''} ${ct?.surname ?? ''}`.toLowerCase();
      return full.includes(q) || c.id.toLowerCase().includes(q);
    });
  }, [search, contacts]);
  const clientRows = useMemo(() => snapshot.clientRowsById[selectedId] || [], [snapshot, selectedId]);
  const selectedMonthlyHistory = usePortfolioStore((s) => s.monthlyHistoryByClient[selectedId] ?? {});
  const yearRows = useMemo(() => clientRows.filter((r) => r.iso.startsWith(`${activeYear}-`)), [activeYear, clientRows]);
  const summaryRows = clientRows;
  const summaryMonthKeys = useMemo(
    () =>
      Array.from(new Set([...summaryRows.map((r) => r.iso.slice(0, 7)), ...Object.keys(selectedMonthlyHistory)])).sort((a, b) =>
        a > b ? 1 : -1
      ),
    [summaryRows, selectedMonthlyHistory]
  );

  const monthlySummaryData = useMemo(() => {
    const { monthlyStats, lastMonth } = buildMonthlyStatsForMonths(summaryRows, selectedMonthlyHistory, summaryMonthKeys);
    const monthly = monthlyStats
      .filter((item) => item.hasData && (item.profit !== 0 || item.profitPct !== 0 || item.endBalance !== 0))
      .map((item) => ({
        month: item.monthKey,
        label: item.monthLabel,
        profit: item.profit,
        ret: item.profitPct / 100,
        endBalance: item.endBalance
      }));

    return {
      monthly,
      lastMonth: lastMonth
        ? {
            month: lastMonth.monthKey,
            label: lastMonth.monthLabel,
            profit: lastMonth.profit,
            ret: lastMonth.profitPct / 100,
            endBalance: lastMonth.endBalance
          }
        : null
    };
  }, [summaryRows, selectedMonthlyHistory, summaryMonthKeys]);

  const stats = useMemo(() => {
    const validRows = [...summaryRows].reverse();
    const last = validRows.find((r) => r.finalBalance !== undefined || r.baseBalance !== undefined || r.cumulativeProfit !== undefined);
    const estimatedBalance = last?.finalBalance ?? last?.baseBalance ?? 0;
    const totalProfit = last?.cumulativeProfit ?? 0;
    const dailyProfit = last?.profit ?? 0;
    const profitPct = last?.profitPct ?? 0;
    const participation = last?.sharePct ?? 0;
    const capitalInvertido = summaryRows.reduce((s, r) => s + (r.increment ?? 0), 0);
    const capitalRetirado = summaryRows.reduce((s, r) => s + (r.decrement ?? 0), 0);
    const latestMonth = monthlySummaryData.lastMonth;
    const proportion = snapshot.totals.assets ? estimatedBalance / snapshot.totals.assets : 0;

    return {
      estimatedBalance,
      totalProfit,
      dailyProfit,
      profitPct,
      participation,
      capitalInvertido,
      capitalRetirado,
      monthlyProfit: latestMonth?.profit ?? 0,
      monthlyReturn: latestMonth?.ret ?? 0,
      proportion,
      lastMonthIso: latestMonth?.month ?? ''
    };
  }, [summaryRows, monthlySummaryData, snapshot.totals.assets]);

  const monthlySummary = useMemo(() => monthlySummaryData.monthly, [monthlySummaryData]);

  useEffect(() => {
    if (!monthPopupKey) return;
    const handler = (e: Event) => {
      if (popupRef.current && popupRef.current.contains(e.target as Node)) return;
      setMonthPopupKey(null);
    };
    document.addEventListener('pointerdown', handler, true);
    return () => document.removeEventListener('pointerdown', handler, true);
  }, [monthPopupKey]);

  useEffect(() => {
    setAccessPassword('');
    setAccessMessage(null);
    setClientAccessProfile(null);
  }, [selectedId]);

  const currentClient = CLIENTS.find((c) => c.id === selectedId);
  const isGeneralView = selectedId === GENERAL_OPTION;
  const contact = normalizeContact(contacts[selectedId]);
  const displayName = isGeneralView
    ? 'Vista general de clientes'
    : getClientDisplayName(selectedId, contacts);
  const guaranteeInitial = guarantees[selectedId] ?? 0;
  const guaranteeActual = Math.max(0, guaranteeInitial - stats.capitalRetirado);
  const firstIncrementDate = useMemo(
    () => clientRows.find((r) => (r.increment ?? 0) > 0)?.iso ?? '',
    [clientRows]
  );
  const movementHistory = useMemo(
    () => [...summaryRows]
      .filter((r) => (r.increment ?? 0) !== 0 || (r.decrement ?? 0) !== 0)
      .slice(-12)
      .reverse()
      .map((r) => ({ iso: r.iso, label: r.label, increment: r.increment ?? 0, decrement: r.decrement ?? 0, net: (r.increment ?? 0) - (r.decrement ?? 0) })),
    [summaryRows]
  );
  const guaranteeCurrentTotal = useMemo(
    () => getPortfolioClients().reduce((sum, c) => {
      const rows = snapshot.clientRowsById[c.id] ?? [];
      const withdrawn = rows.reduce((acc, r) => acc + (r.decrement ?? 0), 0);
      const current = Math.max(0, (guarantees[c.id] ?? 0) - withdrawn);
      return sum + current;
    }, 0),
    [snapshot.clientRowsById, guarantees]
  );
  const waitlistClients = useMemo(
    () => getPortfolioClients().map((c) => {
      const ct = normalizeContact(contacts[c.id]);
      const amount = parseNumberEs(ct.waitlistAmount) ?? 0;
      if (amount <= 0) return null;
      const namePart = getContactFullName(ct);
      return {
        id: c.id,
        name: namePart || c.name,
        amount,
        note: ct.waitlistNote
      };
    }).filter((x): x is { id: string; name: string; amount: number; note: string } => !!x).sort((a, b) => b.amount - a.amount),
    [contacts]
  );
  const waitlistTotalAmount = useMemo(
    () => waitlistClients.reduce((sum, w) => sum + w.amount, 0),
    [waitlistClients]
  );
  const guaranteeInitialTotal = useMemo(
    () => getPortfolioClients().reduce((sum, c) => sum + (guarantees[c.id] ?? 0), 0),
    [guarantees]
  );
  const clientsWithEmail = useMemo(
    () => getPortfolioClients().filter((c) => !!normalizeContact(contacts[c.id]).email).length,
    [contacts]
  );
  const clientsWithPhone = useMemo(
    () => getPortfolioClients().filter((c) => !!normalizeContact(contacts[c.id]).phone).length,
    [contacts]
  );
  const topGuarantees = useMemo(
    () => getPortfolioClients().map((c) => {
      const ct = normalizeContact(contacts[c.id]);
      const namePart = getContactFullName(ct);
      const rows = snapshot.clientRowsById[c.id] ?? [];
      const withdrawn = rows.reduce((acc, r) => acc + (r.decrement ?? 0), 0);
      return {
        id: c.id,
        name: namePart || c.name,
        value: Math.max(0, (guarantees[c.id] ?? 0) - withdrawn)
      };
    }).sort((a, b) => b.value - a.value).slice(0, 12),
    [contacts, guarantees, snapshot.clientRowsById]
  );
  const generalMovementHistory = useMemo(
    () => [...snapshot.dailyRows]
      .filter((r) => (r.increments ?? 0) !== 0 || (r.decrements ?? 0) !== 0)
      .slice(-12)
      .reverse()
      .map((r) => ({
        iso: r.iso,
        label: r.label,
        increment: r.increments ?? 0,
        decrement: r.decrements ?? 0,
        net: (r.increments ?? 0) - (r.decrements ?? 0)
      })),
    [snapshot.dailyRows]
  );
  const checklist = useMemo(() => ([
    { label: 'Email informado', ok: !!contact.email && contact.email.includes('@') },
    { label: 'Telefono informado', ok: !!contact.phone },
    { label: 'Fecha de alta automatica', ok: !!firstIncrementDate },
    { label: 'Garantia inicial', ok: guaranteeInitial > 0 },
    { label: 'Movimientos registrados', ok: movementHistory.length > 0 },
    { label: 'Peticion extra registrada', ok: (parseNumberEs(contact.waitlistAmount) ?? 0) > 0 || !!contact.waitlistNote }
  ]), [contact.email, contact.phone, firstIncrementDate, guaranteeInitial, movementHistory.length, contact.waitlistAmount, contact.waitlistNote]);

  const updateField = (field: Exclude<keyof ContactInfo, 'showContributionJourney'>, value: string) => {
    setContacts((prev) => ({ ...prev, [selectedId]: { ...contact, [field]: value } }));
  };

  const updateContributionJourneyVisibility = async (enabled: boolean) => {
    if (!currentClient || contributionJourneyBusy) return;
    const previousValue = contact.showContributionJourney;
    setContacts((prev) => ({
      ...prev,
      [selectedId]: { ...contact, showContributionJourney: enabled }
    }));
    setContributionJourneyBusy(true);
    setContributionJourneyError(null);
    try {
      await setClientContributionJourneyVisibility(selectedId, enabled);
      window.dispatchEvent(new CustomEvent('show-toast', {
        detail: enabled
          ? 'Evolucion de aportaciones visible para este cliente.'
          : 'Evolucion de aportaciones ocultada para este cliente.'
      }));
    } catch (error) {
      console.error('No se pudo guardar la configuracion visual del cliente', error);
      setContacts((prev) => ({
        ...prev,
        [selectedId]: { ...normalizeContact(prev[selectedId]), showContributionJourney: previousValue }
      }));
      setContributionJourneyError('No se pudo aplicar el cambio. Intentalo de nuevo.');
    } finally {
      setContributionJourneyBusy(false);
    }
  };

  useEffect(() => {
    if (!isPrimaryAdmin || !currentClient || isGeneralView) return;
    let cancelled = false;
    setContributionJourneyBusy(true);
    setContributionJourneyError(null);

    void (async () => {
      try {
        const cloudValue = await fetchClientContributionJourneyVisibility(currentClient.id);
        if (cancelled) return;
        const localValue = normalizeContact(contacts[currentClient.id]).showContributionJourney;
        if (cloudValue === null) {
          if (localValue) await setClientContributionJourneyVisibility(currentClient.id, true);
          return;
        }
        if (cloudValue !== localValue) {
          setContacts((prev) => ({
            ...prev,
            [currentClient.id]: {
              ...normalizeContact(prev[currentClient.id]),
              showContributionJourney: cloudValue
            }
          }));
        }
      } catch (error) {
        console.error('No se pudo cargar la configuracion visual del cliente', error);
        if (!cancelled) setContributionJourneyError('No se pudo comprobar la configuracion visual.');
      } finally {
        if (!cancelled) setContributionJourneyBusy(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [currentClient?.id, isGeneralView, isPrimaryAdmin]);

  useEffect(() => {
    if (!currentClient || isGeneralView) return;

    let cancelled = false;
    void (async () => {
      try {
        const profile = await fetchClientAccessProfile(currentClient.id);
        if (!cancelled) {
          setClientAccessProfile(profile);
        }
      } catch (error) {
        console.error('No se pudo cargar el acceso del cliente', error);
        if (!cancelled) {
          setClientAccessProfile(null);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [currentClient, isGeneralView]);

  useEffect(() => {
    setAccessLoginId(clientAccessProfile?.loginId ?? '');
  }, [clientAccessProfile?.loginId]);

  const createClient = () => {
    const created = onAddClient(newClientName);
    setNewClientName('');
    setSearch('');
    setSelectedId(created.id);
    window.dispatchEvent(new CustomEvent('show-toast', { detail: `${created.name} creado` }));
  };
  const deleteSelectedClient = async () => {
    if (!currentClient || deleteBusy) return;
    const confirmed = window.confirm(`¿Eliminar ${displayName}? Se revocara su acceso y sus datos quedaran archivados.`);
    if (!confirmed) return;
    setDeleteBusy(true);
    try {
      const removed = await onDeleteClient(currentClient.id);
      if (!removed) {
        window.dispatchEvent(new CustomEvent('show-toast', { detail: 'No se pudo eliminar el cliente ni revocar su acceso' }));
        return;
      }
      setSelectedId(GENERAL_OPTION);
      setSearch('');
      setMonthPopupKey(null);
      window.dispatchEvent(new CustomEvent('show-toast', { detail: `${displayName} eliminado y archivado` }));
    } finally {
      setDeleteBusy(false);
    }
  };

  const createClientLogin = async () => {
    if (!currentClient) return;
    const loginId = accessLoginId.trim();
    if (!isValidLoginId(loginId)) {
      setAccessMessage('El usuario debe tener entre 4 y 20 caracteres y solo puede llevar letras y numeros.');
      window.dispatchEvent(new CustomEvent('show-toast', { detail: 'Usuario invalido' }));
      return;
    }
    if (!accessPassword || accessPassword.length < 6) {
      setAccessMessage('La password debe tener al menos 6 caracteres.');
      window.dispatchEvent(new CustomEvent('show-toast', { detail: 'Password demasiado corta' }));
      return;
    }
    if (clientAccessProfile?.loginId === loginId) {
      setAccessMessage('Ese usuario ya esta asignado. Si quieres dar un acceso nuevo, usa otro numero de usuario.');
      window.dispatchEvent(new CustomEvent('show-toast', { detail: 'Usuario ya asignado' }));
      return;
    }

    setAccessBusy(true);
    setAccessMessage(null);
    try {
      const previousUid = clientAccessProfile?.uid ?? null;
      const displayName = `${contact.name} ${contact.surname}`.trim() || currentClient.name;
      const result = await provisionClientAccess({
        loginId,
        password: accessPassword,
        clientId: currentClient.id,
        displayName
      });

      if (!result.ok) {
        const message =
          result.reason === 'login_exists_without_profile'
            ? 'Ese usuario ya se uso antes. Elige otro usuario.'
            : result.reason === 'login_id_invalid'
              ? 'El usuario debe tener entre 4 y 20 caracteres y solo puede llevar letras y numeros.'
            : result.reason === 'password_weak' || result.reason === 'password_short'
              ? 'La password no cumple requisitos (minimo 6 caracteres).'
              : 'No se pudo crear/vincular el acceso del cliente.';
        setAccessMessage(message);
        window.dispatchEvent(new CustomEvent('show-toast', { detail: 'Error creando acceso' }));
        return;
      }

      if (previousUid && previousUid !== result.uid) {
        await revokeClientAccess(previousUid);
      }

      const message = result.createdAuthUser
        ? `Acceso creado: usuario ${loginId}. Ya puede entrar con la password definida.`
        : `Perfil vinculado: usuario ${loginId}.`;
      setAccessMessage(message);
      setAccessPassword('');
      const updatedProfile = await fetchClientAccessProfile(currentClient.id);
      setClientAccessProfile(updatedProfile);
      window.dispatchEvent(new CustomEvent('show-toast', { detail: 'Acceso cliente listo' }));
    } catch (error) {
      console.error(error);
      setAccessMessage('Error inesperado creando el acceso del cliente.');
      window.dispatchEvent(new CustomEvent('show-toast', { detail: 'Error creando acceso' }));
    } finally {
      setAccessBusy(false);
    }
  };

  return (
    <div className="info-clients-container fade-in">
      {/* Panel izquierdo: buscador + lista */}
      <aside className="info-sidebar">
        <div className="info-sidebar-header">
          <h4>Clientes</h4>
          <input
            type="text"
            className="info-search"
            id="info-search-clientes"
            name="info-search-clientes"
            placeholder="Buscar cliente..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="info-add-row">
            <input
              type="text"
              className="info-add-input"
              placeholder="Nombre del cliente (opcional)"
              value={newClientName}
              onChange={(e) => setNewClientName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  createClient();
                }
              }}
            />
            <button type="button" className="info-add-btn" onClick={createClient}>
              + Añadir
            </button>
          </div>
        </div>
        <div className="info-list">
          <button
            className={clsx('info-item', selectedId === GENERAL_OPTION && 'active')}
            onClick={() => setSelectedId(GENERAL_OPTION)}
          >
            <span className="info-name">Vista general</span>
            <span className="info-id">Vista</span>
          </button>
          {filteredClients.map((c) => {
            const label = getClientDisplayName(c.id, contacts);
            return (
              <button
                key={c.id}
                className={clsx('info-item', selectedId === c.id && 'active')}
                onClick={() => setSelectedId(c.id)}
              >
                <span className="info-name">{label}</span>
              </button>
            );
          })}
          {filteredClients.length === 0 && <p className="muted" style={{ padding: 12 }}>Sin resultados</p>}
        </div>
      </aside>

        {/* Panel derecho: detalle */}
      <main className="info-detail">
        <header className="info-detail-header">
          <div>
            <div className="eyebrow">{isGeneralView ? 'Consolidado' : 'Ficha de cliente'}</div>
            <h2>{displayName || 'Selecciona un cliente'}</h2>
          </div>
          <div style={{ display: 'flex', gap: 10 }}>
            {currentClient && (
              <button type="button" className="info-delete-btn" onClick={() => { void deleteSelectedClient(); }} disabled={deleteBusy}>
                {deleteBusy ? 'Eliminando...' : 'Eliminar cliente'}
              </button>
            )}
          </div>
        </header>

        {!isGeneralView && (
        <>
        {/* KPIs */}
        <section className="info-kpis">
          <div className="kpi-card">
            <span className="kpi-label">Saldo actual</span>
            <span className="kpi-value">{formatCurrency(stats.estimatedBalance)}</span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">Capital invertido</span>
            <span className="kpi-value">{formatCurrency(stats.capitalInvertido)}</span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">Capital retirado</span>
            <span className="kpi-value">{formatCurrency(stats.capitalRetirado)}</span>
          </div>
          <div className="kpi-card" onClick={() => setMonthPopupKey('profit')} style={{ cursor: 'pointer' }}>
            <span className="kpi-label">Beneficio mensual</span>
            <span className="kpi-value">{formatCurrency(stats.monthlyProfit)}</span>
            {stats.lastMonthIso && <span className="kpi-meta">Mes: {monthLabel(stats.lastMonthIso)}</span>}
            {monthPopupKey === 'profit' && (
              <div className="mini-popup fixed-popup" ref={popupRef}>
                <div className="mini-popup-header">
                  <strong>Beneficios mensuales (año)</strong>
                  <button onClick={() => setMonthPopupKey(null)}>×</button>
                </div>
                <div className="mini-popup-body">
                  {monthlySummary.length === 0 && <p className="muted">Sin datos</p>}
                  {monthlySummary.map((m) => (
                    <div key={m.month} className="mini-row">
                      <span>{m.label}</span>
                      <span className={clsx(m.profit >= 0 ? 'positive' : 'negative')}>{formatCurrency(m.profit)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div className="kpi-card" onClick={() => setMonthPopupKey('return')} style={{ cursor: 'pointer' }}>
            <span className="kpi-label">Rentabilidad mensual</span>
            <span className="kpi-value">{formatPercent(stats.monthlyReturn)}</span>
            {stats.lastMonthIso && <span className="kpi-meta">Mes: {monthLabel(stats.lastMonthIso)}</span>}
            {monthPopupKey === 'return' && (
              <div className="mini-popup fixed-popup" ref={popupRef}>
                <div className="mini-popup-header">
                  <strong>Rentabilidades mensuales (año)</strong>
                  <button onClick={() => setMonthPopupKey(null)}>×</button>
                </div>
                <div className="mini-popup-body">
                  {monthlySummary.length === 0 && <p className="muted">Sin datos</p>}
                  {monthlySummary.map((m) => (
                    <div key={m.month} className="mini-row">
                      <span>{m.label}</span>
                      <span className={clsx(m.ret >= 0 ? 'positive' : 'negative')}>{formatPercent(m.ret)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div className="kpi-card">
            <span className="kpi-label">Proporción del total</span>
            <span className="kpi-value">{formatPercent(stats.proportion)}</span>
          </div>
        </section>

        {/* Datos de contacto */}
        <section className="info-section">
          <h4>Datos de contacto</h4>
          <div className="info-form">
            <label>
              <span>Nombre</span>
              <input
                id="contact-name"
                name="contact-name"
                autoComplete="name"
                value={contact.name}
                onChange={(e) => { updateField('name', e.target.value); window.dispatchEvent(new CustomEvent('show-toast', { detail: 'Guardado' })); }}
              />
            </label>
            <label>
              <span>Apellidos</span>
              <input
                id="contact-surname"
                name="contact-surname"
                autoComplete="family-name"
                value={contact.surname}
                onChange={(e) => { updateField('surname', e.target.value); window.dispatchEvent(new CustomEvent('show-toast', { detail: 'Guardado' })); }}
              />
            </label>
            <label>
              <span>Email</span>
              <input
                id="contact-email"
                name="contact-email"
                type="email"
                autoComplete="email"
                value={contact.email}
                onChange={(e) => { updateField('email', e.target.value); window.dispatchEvent(new CustomEvent('show-toast', { detail: 'Guardado' })); }}
              />
            </label>
            <label>
              <span>Usuario cliente</span>
              <input
                id="client-access-login-id"
                name="client-access-login-id"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="Ej: ma39ma18ya"
                value={accessLoginId}
                onChange={(e) => setAccessLoginId(e.target.value.replace(/[^a-zA-Z0-9]/g, '').slice(0, 20))}
              />
            </label>
            <label>
              <span>Teléfono</span>
              <input
                id="contact-phone"
                name="contact-phone"
                type="tel"
                autoComplete="tel"
                value={contact.phone}
                onChange={(e) => { updateField('phone', e.target.value); window.dispatchEvent(new CustomEvent('show-toast', { detail: 'Guardado' })); }}
              />
            </label>
            <label>
              <span>Contrasena del cliente</span>
              <input
                id="client-access-password"
                name="client-access-password"
                type="password"
                autoComplete="new-password"
                placeholder="Ej: 987298"
                value={accessPassword}
                onChange={(e) => setAccessPassword(e.target.value)}
              />
            </label>
            <label>
              <span>Asignacion de acceso</span>
              <button
                type="button"
                className="info-add-btn"
                onClick={() => { void createClientLogin(); }}
                disabled={accessBusy}
                style={{ width: '100%' }}
              >
                {accessBusy ? 'Guardando...' : clientAccessProfile?.uid ? 'Reasignar acceso cliente' : 'Crear acceso cliente'}
              </button>
            </label>
            <label style={{ gridColumn: '1 / -1' }}>
              <span>Usuario actual</span>
              <input
                value={clientAccessProfile?.loginId || 'Sin login creado'}
                disabled
              />
            </label>
            {accessMessage && (
              <label style={{ gridColumn: '1 / -1' }}>
                <span>Estado acceso</span>
                <input value={accessMessage} disabled />
              </label>
            )}
            <label style={{ gridColumn: '1 / -1' }}>
              <span>Nota acceso</span>
              <input value="Usuario sin email visible. Solo admite letras y numeros. Si el cliente olvida la contrasena, elimina la asignacion en Accesos y crea otra nueva." disabled />
            </label>
            <label>
              <span>UID interno del acceso</span>
              <input
                value={clientAccessProfile?.uid || 'Sin UID'}
                disabled
              />
            </label>
            <label>
              <span>Fecha de alta</span>
              <input
                id="contact-join-date"
                name="contact-join-date"
                type="date"
                value={firstIncrementDate}
                disabled
              />
            </label>
            <label>
              <span>Origen del cliente</span>
              <select
                id="contact-origin"
                name="contact-origin"
                value={contact.origin}
                onChange={(e) => { updateField('origin', e.target.value); window.dispatchEvent(new CustomEvent('show-toast', { detail: 'Guardado' })); }}
              >
                <option value="">Sin indicar</option>
                {CLIENT_ORIGINS.map((origin) => <option key={origin} value={origin}>{origin}</option>)}
              </select>
            </label>
            {hasLanguageChoice(selectedId) ? <ClientLanguageField clientId={selectedId} /> : null}
            <label>
              <span>Interes de ampliacion (€)</span>
              <input
                id="contact-waitlist-amount"
                name="contact-waitlist-amount"
                placeholder="Ej: 50000"
                value={contact.waitlistAmount}
                onChange={(e) => { updateField('waitlistAmount', e.target.value); window.dispatchEvent(new CustomEvent('show-toast', { detail: 'Guardado' })); }}
              />
            </label>
            <label style={{ gridColumn: '1 / -1' }}>
              <span>Detalle de ampliacion</span>
              <input
                id="contact-waitlist-note"
                name="contact-waitlist-note"
                placeholder="Ej: Disponible para entrar cuando se libere capacidad"
                value={contact.waitlistNote}
                onChange={(e) => { updateField('waitlistNote', e.target.value); window.dispatchEvent(new CustomEvent('show-toast', { detail: 'Guardado' })); }}
              />
            </label>
            <label style={{ gridColumn: '1 / -1' }}>
              <span>Notas internas</span>
              <textarea
                id="contact-notes"
                name="contact-notes"
                className="info-textarea"
                placeholder="Resumen de situacion del cliente, objetivos y recordatorios..."
                value={contact.notes}
                onChange={(e) => { updateField('notes', e.target.value); window.dispatchEvent(new CustomEvent('show-toast', { detail: 'Guardado' })); }}
              />
            </label>
            <label style={{ gridColumn: '1 / -1' }}>
              <span>Nota acceso</span>
              <input
                value="El cliente entra en modo solo lectura: no puede editar datos ni ver otros clientes."
                disabled
              />
            </label>
          </div>
        </section>

        {isPrimaryAdmin ? (
          <section className="info-section info-client-modules">
            <div className="info-client-modules-heading">
              <div>
                <span className="eyebrow">Área del cliente</span>
                <h4>Módulos visibles</h4>
              </div>
              <span className={clsx('info-module-status', contact.showContributionJourney && 'is-active')}>
                {contributionJourneyBusy ? 'Guardando' : contact.showContributionJourney ? 'Activado' : 'Oculto'}
              </span>
            </div>
            <div className="info-module-option">
              <div className="info-module-copy">
                <strong>Evolución individual de aportaciones</strong>
                <p>
                  Muestra al cliente el recorrido estimado de cada aportación: capital incorporado,
                  retiradas atribuidas, beneficio generado y valor actual atribuido.
                </p>
                <small>
                  El ajuste se aplica inmediatamente en el acceso de este cliente, sin publicar datos financieros pendientes.
                  No modifica saldos, rentabilidades, TWR ni el informe PDF.
                </small>
                {contributionJourneyError ? (
                  <small className="info-module-error" role="alert">{contributionJourneyError}</small>
                ) : null}
              </div>
              <label className="info-module-switch">
                <input
                  type="checkbox"
                  checked={contact.showContributionJourney}
                  disabled={contributionJourneyBusy}
                  onChange={(event) => { void updateContributionJourneyVisibility(event.target.checked); }}
                  aria-label="Mostrar evolución individual de aportaciones a este cliente"
                />
                <span className="info-module-switch-track" aria-hidden="true"><i /></span>
                <strong>{contact.showContributionJourney ? 'Visible para este cliente' : 'No visible para este cliente'}</strong>
              </label>
            </div>
          </section>
        ) : null}

        {/* Garantías */}
        <section className="info-section">
          <h4>Garantías</h4>
          <div className="info-form two-cols">
            <label>
              <span>Garantía inicial</span>
              <input
                id="guarantee-inicial"
                name="guarantee-inicial"
                type="number"
                value={Number.isNaN(guaranteeInitial) ? '' : guaranteeInitial}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  setGuarantees((prev) => ({ ...prev, [selectedId]: Number.isNaN(val) ? 0 : val }));
                  window.dispatchEvent(new CustomEvent('show-toast', { detail: 'Guardado' }));
                }}
              />
            </label>
            <label>
              <span>Garantía actual</span>
              <div
                onMouseEnter={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  setGuaranteeTooltip({ x: rect.left, y: rect.bottom + 6 });
                }}
                onMouseLeave={() => setGuaranteeTooltip(null)}
              >
                <input id="guarantee-actual" name="guarantee-actual" value={formatCurrency(guaranteeActual)} disabled />
              </div>
            </label>
          </div>
        </section>
        </>
        )}

        <section className="info-section">
          <h4>{isGeneralView ? 'Panel general de clientes' : 'Resumen global inmediato'}</h4>
          <div className="info-checklist">
            <div className="info-check ok">
              <span>Total</span>
              <strong>Garantias actuales: {formatCurrency(guaranteeCurrentTotal)}</strong>
            </div>
            <div className="info-check ok">
              <span>Total</span>
              <strong>Garantias iniciales: {formatCurrency(guaranteeInitialTotal)}</strong>
            </div>
            <div
              className={clsx('info-check', waitlistClients.length > 0 ? 'pending' : 'ok')}
              onMouseEnter={(e) => {
                if (!isGeneralView || waitlistClients.length <= 0) return;
                const rect = e.currentTarget.getBoundingClientRect();
                setWaitlistTooltip({ x: rect.left, y: rect.bottom + 6 });
              }}
              onMouseLeave={() => setWaitlistTooltip(null)}
              style={{ cursor: isGeneralView && waitlistClients.length > 0 ? 'help' : 'default' }}
            >
              <span>{waitlistClients.length > 0 ? 'Pendiente' : 'OK'}</span>
              <strong>Clientes en lista de ampliacion: {waitlistClients.length}</strong>
            </div>
            <div className={clsx('info-check', waitlistTotalAmount > 0 ? 'pending' : 'ok')}>
              <span>{waitlistTotalAmount > 0 ? 'Pendiente' : 'OK'}</span>
              <strong>Capital solicitado: {formatCurrency(waitlistTotalAmount)}</strong>
            </div>
            {isGeneralView && (
              <>
                <div className="info-check ok">
                  <span>Base</span>
                  <strong>Clientes totales: {getPortfolioClients().length}</strong>
                </div>
                <div className="info-check ok">
                  <span>Base</span>
                  <strong>Con email: {clientsWithEmail}</strong>
                </div>
                <div className="info-check ok">
                  <span>Base</span>
                  <strong>Con telefono: {clientsWithPhone}</strong>
                </div>
              </>
            )}
          </div>
          <div className="data-table compact" style={{ marginTop: 12 }}>
            <div className="table-header" style={{ gridTemplateColumns: '1fr 160px 1fr' }}>
              <div>Cliente</div>
              <div>Capital solicitado</div>
              <div>Detalle</div>
            </div>
            {waitlistClients.length === 0 && <div className="table-row"><div>No hay solicitudes de ampliacion</div></div>}
            {waitlistClients.map((w) => (
              <div key={w.id} className="table-row" style={{ gridTemplateColumns: '1fr 160px 1fr' }}>
                <div>{w.name}</div>
                <div>{formatCurrency(w.amount)}</div>
                <div>{w.note || '-'}</div>
              </div>
            ))}
          </div>
          {isGeneralView && (
            <>
              <div className="data-table compact" style={{ marginTop: 12 }}>
                <div className="table-header" style={{ gridTemplateColumns: '1fr 180px' }}>
                  <div>Top garantias actuales</div>
                  <div>Garantia actual</div>
                </div>
                {topGuarantees.length === 0 && <div className="table-row"><div>Sin datos</div></div>}
                {topGuarantees.map((g) => (
                  <div key={g.id} className="table-row" style={{ gridTemplateColumns: '1fr 180px' }}>
                    <div>{g.name}</div>
                    <div>{formatCurrency(g.value)}</div>
                  </div>
                ))}
              </div>
              <div className="data-table compact" style={{ marginTop: 12 }}>
                <div className="table-header" style={{ gridTemplateColumns: '1fr 1fr 1fr 1fr' }}>
                  <div>Fecha</div>
                  <div>Incrementos</div>
                  <div>Decrementos</div>
                  <div>Neto</div>
                </div>
                {generalMovementHistory.length === 0 && <div className="table-row"><div>Sin movimientos globales</div></div>}
                {generalMovementHistory.map((m) => (
                  <div key={m.iso} className="table-row" style={{ gridTemplateColumns: '1fr 1fr 1fr 1fr' }}>
                    <div>{m.label}</div>
                    <div>{formatCurrency(m.increment)}</div>
                    <div>{formatCurrency(m.decrement)}</div>
                    <div className={clsx(m.net >= 0 ? 'positive' : 'negative')}>{formatCurrency(m.net)}</div>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>

        {!isGeneralView && (
        <section className="info-section">
          <h4>Checklist operativo</h4>
          <div className="info-checklist">
            {checklist.map((item) => (
              <div key={item.label} className={clsx('info-check', item.ok ? 'ok' : 'pending')}>
                <span>{item.ok ? 'OK' : 'Pendiente'}</span>
                <strong>{item.label}</strong>
              </div>
            ))}
          </div>
        </section>
        )}

        {!isGeneralView && (
        <section className="info-section">
          <h4>Historial de movimientos (ultimos 12)</h4>
          <div className="data-table compact">
            <div className="table-header" style={{ gridTemplateColumns: '1fr 1fr 1fr 1fr' }}>
              <div>Fecha</div>
              <div>Incremento</div>
              <div>Decremento</div>
              <div>Neto</div>
            </div>
            {movementHistory.length === 0 && <div className="table-row"><div>Sin movimientos</div></div>}
            {movementHistory.map((m) => (
              <div key={m.iso} className="table-row" style={{ gridTemplateColumns: '1fr 1fr 1fr 1fr' }}>
                <div>{m.label}</div>
                <div>{formatCurrency(m.increment)}</div>
                <div>{formatCurrency(m.decrement)}</div>
                <div className={clsx(m.net >= 0 ? 'positive' : 'negative')}>{formatCurrency(m.net)}</div>
              </div>
            ))}
          </div>
        </section>
        )}
      </main>
      {!isGeneralView && guaranteeTooltip && createPortal(
        <div className="mini-popup info-guarantee-tip" style={{ position: 'fixed', top: guaranteeTooltip.y, left: guaranteeTooltip.x, zIndex: 2147483647 }}>
          <div className="mini-popup-header">
            <strong>Como se calcula garantia actual</strong>
          </div>
          <div className="mini-popup-body">
            <div className="mini-row"><span>Garantia inicial</span><span>{formatCurrency(guaranteeInitial)}</span></div>
            <div className="mini-row"><span>Capital retirado</span><span>{formatCurrency(stats.capitalRetirado)}</span></div>
            <div className="mini-row"><span>Formula</span><span>max(0, inicial - retirado)</span></div>
            <div className="mini-row"><strong>Resultado</strong><strong>{formatCurrency(guaranteeActual)}</strong></div>
          </div>
        </div>,
        document.body
      )}
      {isGeneralView && waitlistTooltip && waitlistClients.length > 0 && createPortal(
        <div className="mini-popup info-waitlist-tip" style={{ position: 'fixed', top: waitlistTooltip.y, left: waitlistTooltip.x, zIndex: 2147483647, pointerEvents: 'none' }}>
          <div className="mini-popup-header">
            <strong>Detalle de solicitudes de ampliación</strong>
          </div>
          <div className="mini-popup-body">
            {waitlistClients.map((w) => (
              <div key={w.id} className="mini-row">
                <span>{w.name}</span>
                <span>{formatCurrency(w.amount)}</span>
              </div>
            ))}
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}

function SeguimientoView({
  contacts,
  followUpByClient,
  setFollowUpByClient
}: {
  contacts: Record<string, ContactInfo>;
  followUpByClient: Record<string, FollowUpTask[]>;
  setFollowUpByClient: React.Dispatch<React.SetStateAction<Record<string, FollowUpTask[]>>>;
}) {
  const [selectedId, setSelectedId] = useState(CLIENTS[0]?.id || '');
  const [title, setTitle] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [notes, setNotes] = useState('');
  const today = new Date().toISOString().slice(0, 10);
  const tasks = followUpByClient[selectedId] ?? [];
  const sortedTasks = [...tasks].sort((a, b) => (a.dueDate > b.dueDate ? 1 : -1));
  const dueToday = sortedTasks.filter((t) => !t.done && t.dueDate === today).length;
  const overdue = sortedTasks.filter((t) => !t.done && t.dueDate < today).length;
  const label = getClientDisplayName(selectedId, contacts);

  const addTask = () => {
    const trimmed = title.trim();
    if (!selectedId || !trimmed || !dueDate) return;
    const task: FollowUpTask = {
      id: `${selectedId}-${Date.now()}`,
      title: trimmed,
      dueDate,
      done: false,
      notes: notes.trim()
    };
    setFollowUpByClient((prev) => ({ ...prev, [selectedId]: [...(prev[selectedId] ?? []), task] }));
    setTitle('');
    setNotes('');
    window.dispatchEvent(new CustomEvent('show-toast', { detail: 'Seguimiento creado' }));
  };
  const toggleDone = (taskId: string, done: boolean) => {
    setFollowUpByClient((prev) => ({
      ...prev,
      [selectedId]: (prev[selectedId] ?? []).map((t) => t.id === taskId ? { ...t, done } : t)
    }));
  };
  const removeTask = (taskId: string) => {
    setFollowUpByClient((prev) => ({
      ...prev,
      [selectedId]: (prev[selectedId] ?? []).filter((t) => t.id !== taskId)
    }));
  };

  return (
    <div className="glass-card fade-in seguimiento-container">
      <div className="seguimiento-header">
        <div>
          <div className="eyebrow">CRM interno</div>
          <h2>Seguimiento de clientes</h2>
          <p className="grid-copy">Recordatorios por fecha. Cuando llega el dia, salta aviso automatico.</p>
        </div>
        <div className="seguimiento-badges">
          <span className="badge">Hoy: {dueToday}</span>
          <span className={clsx('badge', overdue > 0 && 'status-error')}>Vencidas: {overdue}</span>
        </div>
      </div>
      <div className="seguimiento-grid">
        <section className="info-section">
          <h4>Nuevo seguimiento</h4>
          <div className="info-form">
            <label>
              <span>Cliente</span>
              <select value={selectedId} onChange={(e) => setSelectedId(e.target.value)}>
                {CLIENTS.map((c) => {
                  const lbl = getClientDisplayName(c.id, contacts);
                  return <option key={c.id} value={c.id}>{lbl}</option>;
                })}
              </select>
            </label>
            <label>
              <span>Fecha</span>
              <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </label>
            <label style={{ gridColumn: '1 / -1' }}>
              <span>Tarea</span>
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ej: llamada trimestral / revisar garantia..." />
            </label>
            <label style={{ gridColumn: '1 / -1' }}>
              <span>Notas</span>
              <textarea className="info-textarea" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Detalles opcionales..." />
            </label>
          </div>
          <button className="info-add-btn seguimiento-add-btn" type="button" onClick={addTask}>Guardar seguimiento</button>
        </section>
        <section className="info-section">
          <h4>Tareas de {label}</h4>
          <div className="data-table compact">
            <div className="table-header" style={{ gridTemplateColumns: '120px 1fr 120px 100px 80px' }}>
              <div>Fecha</div>
              <div>Tarea</div>
              <div>Estado</div>
              <div>Tipo</div>
              <div></div>
            </div>
            {sortedTasks.length === 0 && <div className="table-row"><div>Sin seguimientos para este cliente</div></div>}
            {sortedTasks.map((t) => {
              const tag = t.done ? 'Completada' : t.dueDate < today ? 'Vencida' : t.dueDate === today ? 'Hoy' : 'Proxima';
              return (
                <div key={t.id} className="table-row" style={{ gridTemplateColumns: '120px 1fr 120px 100px 80px' }}>
                  <div>{t.dueDate}</div>
                  <div>
                    <strong>{t.title}</strong>
                    {t.notes && <div className="muted" style={{ fontSize: 12 }}>{t.notes}</div>}
                  </div>
                  <div>
                    <input type="checkbox" checked={t.done} onChange={(e) => toggleDone(t.id, e.target.checked)} />
                  </div>
                  <div>{tag}</div>
                  <div><button className="ghost small" onClick={() => removeTask(t.id)}>Eliminar</button></div>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}

function ComisionesView({ contacts, comisionesCobradas, setComisionesCobradas, comisionEstado, setComisionEstado }: {
  contacts: Record<string, ContactInfo>;
  comisionesCobradas: Record<string, number>;
  setComisionesCobradas: React.Dispatch<React.SetStateAction<Record<string, number>>>;
  comisionEstado: Record<string, boolean>;
  setComisionEstado: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
}) {
  const { snapshot } = usePortfolioStore();
  const movementsByClient = usePortfolioStore((s) => s.movementsByClient);
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [commissionRates, setCommissionRates] = useState<Record<string, number | null>>(() => loadCommissionRates());
  const [customRateText, setCustomRateText] = useState<Record<string, string>>({});
  const [comisionEstadoRetiro, setComisionEstadoRetiro] = useState<Record<string, boolean>>(() => {
    const raw = localStorage.getItem('portfolio-comision-estado-retiro');
    if (raw) {
      try {
        return JSON.parse(raw) as Record<string, boolean>;
      } catch (e) {
        console.warn('Failed to parse comision estado retiro', e);
      }
    }
    return {};
  });

  useEffect(() => {
    localStorage.setItem('portfolio-comision-estado-retiro', JSON.stringify(comisionEstadoRetiro));
    schedulePushCommissionsMirror();
  }, [comisionEstadoRetiro]);

  const formatDate = (iso?: string) => {
    if (!iso) return '—';
    const [y, m, d] = iso.split('-');
    if (!y || !m || !d) return iso;
    return `${d}.${m}.${y}`;
  };

  const updateCommissionRate = (clientId: string, rate: number | null) => {
    setCommissionRates((prev) => {
      const next = { ...prev, [clientId]: rate };
      saveCommissionRates(next);
      schedulePushCommissionsMirror();
      return next;
    });
    window.dispatchEvent(new CustomEvent('show-toast', { detail: `Comisión: ${formatCommissionRate(rate)}` }));
  };

  // Todo el historico del cliente (no solo el año): la comision empieza cuando ha
  // retirado todo el capital que aporto desde el principio.
  const clientStats = useMemo(() => {
    return getPortfolioClients().map((c) => {
      const rows = snapshot.clientRowsById[c.id] || [];
      const incrementos = rows.reduce((s, r) => s + (r.increment ?? 0), 0);
      const decrementos = rows.reduce((s, r) => s + (r.decrement ?? 0), 0);
      const validRows = [...rows].reverse();
      const lastWithFinal = validRows.find((r) => r.finalBalance !== undefined && r.finalBalance > 0);
      const lastWithBase = validRows.find((r) => r.baseBalance !== undefined && r.baseBalance > 0);
      const saldo = lastWithFinal?.finalBalance ?? lastWithBase?.baseBalance ?? 0;

      const beneficioTotal = saldo + decrementos - incrementos;
      const rate = getCommissionRate(c.id, commissionRates);
      const capitalPendiente = getCapitalPendingToRecover(movementsByClient[c.id]);
      // Si lo retirara todo hoy: solo lo que supera el capital pendiente de recuperar.
      const comisionSiRetiraHoy = rate ? Math.max(0, saldo - capitalPendiente) * rate : 0;

      const estadoCobrada = comisionEstado[c.id] ?? false;

      const lastDecrement = validRows.find((r) => (r.decrement || 0) > 0);
      const fechaDecremento = lastDecrement?.iso ?? '';

      // Retiros individuales con estado (la clave por fecha se mantiene para no perder lo marcado)
      const retiros = getWithdrawalCommissions(movementsByClient[c.id], rate).map((withdrawal) => {
        const key = `${c.id}-${withdrawal.iso}`;
        return {
          key,
          iso: withdrawal.iso,
          retiro: withdrawal.amount,
          comision: withdrawal.commission,
          capitalPendienteAntes: withdrawal.capitalPendingBefore,
          estado: comisionEstadoRetiro[key] ?? false
        };
      });

      const comisionGenerada = retiros.reduce((s, r) => s + r.comision, 0);
      const comisionPendiente = retiros.reduce((s, r) => s + (r.estado ? 0 : r.comision), 0);

      const displayName = getClientDisplayName(c.id, contacts);

      return {
        id: c.id,
        name: displayName,
        rate,
        capitalPendiente,
        incrementos,
        decrementos,
        saldo,
        beneficioTotal,
        comisionGenerada,
        comisionSiRetiraHoy,
        comisionPendiente,
        estadoCobrada,
        fechaDecremento,
        retiros
      };
    });
  }, [snapshot, contacts, comisionEstado, comisionEstadoRetiro, commissionRates, movementsByClient]);

  const totals = useMemo(() => {
    const comisionAcumuladaTotal = clientStats.reduce((s, c) => s + c.comisionGenerada, 0);
    const comisionSiTodosRetiranHoy = clientStats.reduce((s, c) => s + c.comisionSiRetiraHoy, 0);
    const totalPendiente = clientStats.reduce((s, c) => s + c.comisionPendiente, 0);
    const totalBeneficio = clientStats.reduce((s, c) => s + c.beneficioTotal, 0);
    return { comisionAcumuladaTotal, comisionSiTodosRetiranHoy, totalPendiente, totalBeneficio };
  }, [clientStats]);

  const toggleEstado = (clientId: string, val: boolean) => {
    setComisionEstado((prev) => ({ ...prev, [clientId]: val }));
    window.dispatchEvent(new CustomEvent('show-toast', { detail: val ? 'Marcado como cobrada' : 'Marcado como pendiente' }));
  };

  const toggleEstadoRetiro = (key: string, val: boolean) => {
    setComisionEstadoRetiro((prev) => ({ ...prev, [key]: val }));
    window.dispatchEvent(new CustomEvent('show-toast', { detail: val ? 'Cobro marcado' : 'Pendiente' }));
  };

  return (
    <div className="comisiones-container fade-in">
      {/* Header premium */}
      <div className="comisiones-header glass-card">
        <div className="comisiones-header-content">
          <div className="eyebrow">Panel de Comisiones</div>
          <h1>Gestión de Comisiones</h1>
          <p className="hero-copy">Comisión sobre lo retirado una vez el cliente ha recuperado todo su capital aportado</p>
        </div>
      </div>

      {/* KPIs principales */}
      <div className="comisiones-kpis">
        <div className="kpi-card-large">
          <div className="kpi-icon">💰</div>
          <div className="kpi-content">
            <span className="kpi-label">Comisión total generada</span>
            <span className="kpi-value-large">{formatCurrency(totals.comisionAcumuladaTotal)}</span>
            <span className="kpi-subtitle">Sobre lo retirado tras recuperar el capital</span>
          </div>
        </div>
        <div className="kpi-card-large warning">
          <div className="kpi-icon">⏳</div>
          <div className="kpi-content">
            <span className="kpi-label">Comisión pendiente</span>
            <span className="kpi-value-large">{formatCurrency(totals.totalPendiente)}</span>
            <span className="kpi-subtitle">Por cobrar de retiros realizados</span>
          </div>
        </div>
      </div>

      {/* Tabla con expandible por cliente */}
      <div className="comisiones-table-card glass-card">
        <div className="comisiones-table-header">
          <h3>Detalle por cliente</h3>
          <span className="badge-soft">{clientStats.length} clientes</span>
        </div>
        <div className="table-scroll" style={{ maxHeight: 520 }}>
          <table className="data-table comisiones-table">
            <thead>
              <tr>
                <th>Cliente</th>
                <th className="text-center">Comisión</th>
                <th className="text-right">Invertido</th>
                <th className="text-right">Retirado</th>
                <th className="text-right">Saldo actual</th>
                <th className="text-right">Beneficio</th>
                <th className="text-right">Comisión cobrada</th>
                <th className="text-right">Si retira hoy</th>
                <th className="text-center">Estado</th>
              </tr>
            </thead>
            <tbody>
              {clientStats.map((c) => (
                <React.Fragment key={c.id}>
                  <tr
                    className={clsx(c.comisionPendiente > 0 ? 'row-pending' : '', openRow === c.id && 'row-open')}
                    onClick={() => setOpenRow((prev) => (prev === c.id ? null : c.id))}
                    style={{ cursor: 'pointer' }}
                  >
                    <td className="client-name">{c.name}</td>
                    <td className="text-center" onClick={(e) => e.stopPropagation()}>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center', justifyContent: 'center' }}>
                        <select
                          aria-label={`Comisión de ${c.name}`}
                          value={c.rate === null ? 'none' : COMMISSION_RATE_PRESETS.some((preset) => Math.abs(preset - (c.rate ?? 0)) < 1e-9) ? String(c.rate) : 'custom'}
                          onChange={(e) => {
                            const value = e.target.value;
                            if (value === 'none') updateCommissionRate(c.id, null);
                            else if (value === 'custom') setCustomRateText((prev) => ({ ...prev, [c.id]: c.rate !== null ? String((c.rate * 100).toLocaleString('es-ES')) : '' }));
                            else updateCommissionRate(c.id, Number(value));
                          }}
                        >
                          {COMMISSION_RATE_PRESETS.map((preset) => (
                            <option key={preset} value={String(preset)}>{formatCommissionRate(preset)}</option>
                          ))}
                          <option value="custom">Otro…</option>
                          <option value="none">Sin comisión</option>
                        </select>
                        {customRateText[c.id] !== undefined || (c.rate !== null && !COMMISSION_RATE_PRESETS.some((preset) => Math.abs(preset - (c.rate ?? 0)) < 1e-9)) ? (
                          <input
                            aria-label={`Porcentaje de comisión de ${c.name}`}
                            style={{ width: 56 }}
                            placeholder="%"
                            value={customRateText[c.id] ?? (c.rate !== null ? (c.rate * 100).toLocaleString('es-ES') : '')}
                            onChange={(e) => setCustomRateText((prev) => ({ ...prev, [c.id]: e.target.value }))}
                            onBlur={(e) => {
                              const parsed = parseNumberEs(e.target.value.replace('%', '').trim());
                              if (parsed !== undefined && parsed >= 0 && parsed <= 100) updateCommissionRate(c.id, parsed / 100);
                              setCustomRateText((prev) => {
                                const next = { ...prev };
                                delete next[c.id];
                                return next;
                              });
                            }}
                            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                          />
                        ) : null}
                      </div>
                    </td>
                    <td className="text-right">{formatCurrency(c.incrementos)}</td>
                    <td className="text-right">{formatCurrency(c.decrementos)}</td>
                    <td className="text-right font-semibold">{formatCurrency(c.saldo)}</td>
                    <td className={clsx('text-right font-semibold', c.beneficioTotal >= 0 ? 'positive' : 'negative')}>
                      {formatCurrency(c.beneficioTotal)}
                    </td>
                    <td className="text-right">{formatCurrency(c.comisionGenerada)}</td>
                    <td className="text-right">{formatCurrency(c.comisionSiRetiraHoy)}</td>
                    <td className="text-center">
                      {c.comisionPendiente > 0 ? (
                        <span className="status-badge pending">{formatCurrency(c.comisionPendiente)}</span>
                      ) : (
                        <span className="status-badge paid">✓ Cobrada</span>
                      )}
                    </td>
                  </tr>
                  {openRow === c.id && (
                    <tr className="detail-row" onClick={(e) => e.stopPropagation()}>
                      <td colSpan={9}>
                        <div className="detail-panel">
                          <div className="detail-info">
                            <div className="eyebrow">Detalle de comisión</div>
                            <div className="detail-summary">
                              <div className="summary-item">
                                <span className="label">Comisión generada</span>
                                <span className="value">{formatCurrency(c.comisionGenerada)}</span>
                              </div>
                              <div className="summary-item">
                                <span className="label">Si retira hoy</span>
                                <span className="value">{formatCurrency(c.comisionSiRetiraHoy)}</span>
                              </div>
                              <div className="summary-item">
                                <span className="label">Capital por recuperar</span>
                                <span className="value">{formatCurrency(c.capitalPendiente)}</span>
                              </div>
                              <div className="summary-item">
                                <span className="label">Comisión aplicada</span>
                                <span className="value">{formatCommissionRate(c.rate)}</span>
                              </div>
                            </div>
                            {c.retiros.length > 0 && (
                              <div className="retiros-list">
                                <table className="retiros-table">
                                  <thead>
                                    <tr>
                                      <th>Fecha</th>
                                      <th className="text-right">Retirado</th>
                                      <th className="text-right">Comisión ({formatCommissionRate(c.rate)})</th>
                                      <th className="text-center">Estado</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {c.retiros.map((r) => (
                                      <tr key={r.key}>
                                        <td>{formatDate(r.iso)}</td>
                                        <td className="text-right">{formatCurrency(r.retiro)}</td>
                                        <td className="text-right" title={r.comision > 0 ? undefined : `Sin comisión: faltaban ${formatCurrency(r.capitalPendienteAntes)} de capital por recuperar`}>{formatCurrency(r.comision)}</td>
                                        <td className="text-center">
                                          <button
                                            className={`btn-estado ${r.estado ? 'cobrada' : 'pendiente'}`}
                                            onClick={() => toggleEstadoRetiro(r.key, !r.estado)}
                                          >
                                            {r.estado ? '✓ Cobrada' : 'Pendiente'}
                                          </button>
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))}
            </tbody>
            <tfoot>
              <tr className="totals-row">
                <td className="font-semibold">TOTALES</td>
                <td />
                <td className="text-right font-semibold">{formatCurrency(clientStats.reduce((s, c) => s + c.incrementos, 0))}</td>
                <td className="text-right font-semibold">{formatCurrency(clientStats.reduce((s, c) => s + c.decrementos, 0))}</td>
                <td className="text-right font-semibold">{formatCurrency(clientStats.reduce((s, c) => s + c.saldo, 0))}</td>
                <td className="text-right font-semibold">{formatCurrency(totals.totalBeneficio)}</td>
                <td className="text-right font-semibold">{formatCurrency(totals.comisionAcumuladaTotal)}</td>
                <td className="text-right font-semibold">{formatCurrency(totals.comisionSiTodosRetiranHoy)}</td>
                <td className="text-center font-semibold">
                  {totals.totalPendiente > 0 ? (
                    <span className="status-badge pending">{formatCurrency(totals.totalPendiente)}</span>
                  ) : (
                    <span className="status-badge paid">✓</span>
                  )}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  );
}





