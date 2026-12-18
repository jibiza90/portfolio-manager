import React, { useCallback, useEffect, useLayoutEffect, useState, useRef } from 'react';
import { createPortal } from 'react-dom';
// reportLinks (Firebase) se carga solo al abrir un enlace con token, asi la demostracion /invitado no lo carga.
import type { ReportData } from '../services/reportLinks';
import { formatCurrency } from '../utils/format';
import { calculateTWR, calculateAllMonthsTWR } from '../utils/twr';
import type { GeneralReferenceMonth } from '../services/cloudPortfolio';
import { DEMO_CLIENT_ID, hasNewReportFeatures } from '../constants/clients';
import { formatChartMonth, formatDay, formatLongDate, formatMonth, formatMonthInSentence, formatMonthRange } from '../utils/dateLabels';
import { localeOf, toSpanish, useLang } from '../i18n';
import { SpecialInvestmentsPanel } from './SpecialInvestmentsPanel';
import type { ClientSpecialInvestment } from '../utils/specialInvestments';
import { getViewportTooltipPosition, ViewportTooltipPlacement } from '../utils/viewportTooltip';
import { ContributionJourneyModule } from './ContributionJourneyModule';
import { PdfDesignStudio, PdfDesignId, PdfStudioMonth } from './PdfDesignStudio';
import { PatrimonyTrendChart, type PatrimonyTrendPoint } from './PatrimonyTrendChart';
import { applyPdfWatermark } from '../utils/pdfWatermark';
import { getCapitalPendingToRecover } from '../utils/commissions';
import type { Movement } from '../types';
import './WideReportPage.css';
import { formatPercentValue, esNumberFormat, NUMBER_LOCALE, withGrouping } from '../utils/format';
import { usePortalDesign } from './demoDesigns/portalDesigns';
import type { PortalDesignModel } from './demoDesigns/portalModel';

const MovementReceiptDialog = React.lazy(() => import('./MovementReceipt').then((module) => ({ default: module.MovementReceiptDialog })));
// demo1: diseños nuevos del area de cliente y su selector (se cargan solo en demo1, con sus estilos y letras).
const DemoPortalDesign = React.lazy(() => import('./demoDesigns/DemoPortalDesign'));
const PortalDesignPicker = React.lazy(() => import('./demoDesigns/PortalDesignPicker'));


interface ReportViewProps {
  token?: string;
  reportData?: ReportData | null;
  downloadSignal?: number;
  generalReferenceMonthly?: GeneralReferenceMonth[];
  onDownloaded?: (details: {
    reportClientId: string;
    reportLabel: string;
    periodStart: string;
    periodEnd: string;
    filename: string;
    reportUpdatedAt: number;
  }) => void;
  analyticsEnabled?: boolean;
  pendingCashMovements?: PendingCashMovement[];
  // Comisiones ya conocidas (demostracion /invitado): los justificantes no las piden a la base de datos.
  knownCommissions?: import('../utils/commissions').PaidCommissions | null;
  // Inversiones especiales del cliente (pestaña aparte: no se mezclan con su cuenta).
  specialInvestments?: ClientSpecialInvestment[];
  onAnalyticsEvent?: (event: {
    type: string;
    label: string;
    durationMs?: number;
    metadata?: Record<string, string | number | boolean>;
  }) => void;
}

export interface PendingCashMovement {
  iso: string;
  type: 'increment' | 'decrement';
  amount: number;
}

interface PatrimonyTooltipState {
  month: string;
  value: number;
  x: number;
  y: number;
}

interface ViewportTooltipState {
  anchor: Element;
  content: React.ReactNode;
  tone: 'dark' | 'light' | 'warm';
  preferredPlacement: ViewportTooltipPlacement;
  maxWidth?: number;
}

interface ViewportTooltipProps {
  tooltip: ViewportTooltipState;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
}

const ViewportTooltip: React.FC<ViewportTooltipProps> = ({ tooltip, onMouseEnter, onMouseLeave }) => {
  const tooltipRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: 12, top: 12, ready: false });

  useLayoutEffect(() => {
    let frame = 0;

    const updatePosition = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        const element = tooltipRef.current;
        if (!element || !tooltip.anchor.isConnected) return;

        const anchorRect = tooltip.anchor.getBoundingClientRect();
        const tooltipRect = element.getBoundingClientRect();
        const next = getViewportTooltipPosition(
          anchorRect,
          tooltipRect,
          { width: window.innerWidth, height: window.innerHeight },
          tooltip.preferredPlacement
        );
        setPosition({ left: next.left, top: next.top, ready: true });
      });
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [tooltip]);

  return createPortal(
    <div
      ref={tooltipRef}
      role="tooltip"
      className={`report-pro-viewport-tooltip is-${tooltip.tone}`}
      style={{
        left: `${position.left}px`,
        top: `${position.top}px`,
        maxWidth: `min(${tooltip.maxWidth ?? 420}px, calc(100vw - 24px))`,
        visibility: position.ready ? 'visible' : 'hidden'
      }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      {tooltip.content}
    </div>,
    document.body
  );
};

const axisCurrencyFormatter = esNumberFormat({
  style: 'currency',
  currency: 'EUR',
  maximumFractionDigits: 0,
  minimumFractionDigits: 0
});

const formatAxisCurrency = (value: number) => axisCurrencyFormatter.format(value);
const formatCurrencyNoCents = (value: number) => axisCurrencyFormatter.format(Number.isFinite(value) ? value : 0);
const formatSignedCurrency = (value: number) => {
  const safeValue = Number.isFinite(value) ? value : 0;
  if (Math.abs(safeValue) < 0.005) return formatCurrency(0);
  return `${safeValue > 0 ? '+' : '-'}${formatCurrency(Math.abs(safeValue))}`;
};
const formatSignedPercent = (value: number) => {
  const safeValue = Number.isFinite(value) ? value : 0;
  if (Math.abs(safeValue) < 0.005) return formatPercentValue(0);
  return `${safeValue > 0 ? '+' : '-'}${formatPercentValue(Math.abs(safeValue))}`;
};

const getNiceStep = (rawStep: number) => {
  if (!Number.isFinite(rawStep) || rawStep <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(rawStep));
  const fraction = rawStep / power;
  if (fraction <= 1) return power;
  if (fraction <= 2) return 2 * power;
  if (fraction <= 5) return 5 * power;
  return 10 * power;
};

const buildAxisTicks = (minValue: number, maxValue: number, step: number) => {
  const ticks: number[] = [];
  for (let value = maxValue; value >= minValue; value -= step) {
    ticks.push(value);
  }
  if (ticks[ticks.length - 1] !== minValue) {
    ticks.push(minValue);
  }
  return ticks;
};

const buildNiceAxis = (values: number[], approxTickCount = 6) => {
  if (!values.length) {
    const fallbackTicks = [100000, 75000, 50000, 25000, 0];
    return { min: 0, max: 100000, ticks: fallbackTicks };
  }

  const minValue = Math.min(...values);
  const maxValue = Math.max(...values);

  if (minValue === maxValue) {
    const step = getNiceStep(Math.max(1, Math.abs(maxValue) / Math.max(1, approxTickCount - 1)));
    const min = Math.max(0, Math.floor((minValue - step) / step) * step);
    const max = Math.ceil((maxValue + step) / step) * step;
    return { min, max, ticks: buildAxisTicks(min, max, step) };
  }

  const step = getNiceStep((maxValue - minValue) / Math.max(1, approxTickCount - 1));
  const min = Math.max(0, Math.floor(minValue / step) * step);
  const max = Math.ceil(maxValue / step) * step;
  return { min, max, ticks: buildAxisTicks(min, max, step) };
};

const buildRefinedZeroAxis = (values: number[], approxTickCount = 6) => {
  const maxValue = Math.max(0, ...values.filter(Number.isFinite));
  if (maxValue <= 0) return { min: 0, max: 100000, ticks: [100000, 75000, 50000, 25000, 0] };

  const rawStep = maxValue / Math.max(1, approxTickCount - 1);
  const power = 10 ** Math.floor(Math.log10(rawStep));
  const fraction = rawStep / power;
  const niceFraction = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10;
  const step = niceFraction * power;
  const max = Math.ceil(maxValue / step) * step;
  return { min: 0, max, ticks: buildAxisTicks(0, max, step) };
};

const monthIndexByLabel: Record<string, number> = {
  ene: 0,
  enero: 0,
  jan: 0,
  january: 0,
  feb: 1,
  febrero: 1,
  february: 1,
  mar: 2,
  marzo: 2,
  march: 2,
  abr: 3,
  abril: 3,
  apr: 3,
  april: 3,
  may: 4,
  mayo: 4,
  jun: 5,
  junio: 5,
  june: 5,
  jul: 6,
  julio: 6,
  july: 6,
  ago: 7,
  agosto: 7,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  septiembre: 8,
  september: 8,
  oct: 9,
  octubre: 9,
  october: 9,
  nov: 10,
  noviembre: 10,
  november: 10,
  dic: 11,
  diciembre: 11,
  dec: 11,
  december: 11
};

const getMonthEndLabel = (monthLabel: string) => {
  const parts = monthLabel.trim().split(/\s+/);
  if (parts.length < 2) return monthLabel;
  const monthIndex = monthIndexByLabel[parts[0].toLowerCase()];
  const year = Number(parts[parts.length - 1]);
  if (monthIndex === undefined || !Number.isFinite(year)) return monthLabel;
  const monthEnd = new Date(year, monthIndex + 1, 0);
  return monthEnd.toLocaleDateString('es-ES', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  });
};

const getLongMonthLabel = (monthLabel: string) => {
  const parts = monthLabel.trim().split(/\s+/);
  if (parts.length < 2) return monthLabel;
  const monthIndex = monthIndexByLabel[parts[0].toLowerCase()];
  const year = Number(parts[parts.length - 1]);
  if (monthIndex === undefined || !Number.isFinite(year)) return monthLabel;
  const date = new Date(year, monthIndex, 1);
  return date.toLocaleDateString('es-ES', { month: 'long', year: 'numeric' });
};

const getCompactMonthLabel = (monthLabel: string, lang: 'es' | 'ca' = 'es') => {
  if (lang === 'ca') {
    const label = formatChartMonth(monthLabel, 'ca');
    return label === monthLabel ? monthLabel : label.replace(/(\d{2})(\d{2})$/, '$2');
  }
  const parts = monthLabel.trim().split(/\s+/);
  if (parts.length < 2) return monthLabel;
  const monthIndex = monthIndexByLabel[parts[0].toLowerCase()];
  const year = Number(parts[parts.length - 1]);
  if (monthIndex === undefined || !Number.isFinite(year)) return monthLabel;
  const date = new Date(year, monthIndex, 1);
  const month = date.toLocaleDateString('es-ES', { month: 'short' }).replace('.', '');
  return `${month.charAt(0).toUpperCase()}${month.slice(1)} ${String(year).slice(-2)}`;
};

const CONTRIBUTION_BREAKDOWN_START_MONTH = '2026-04';
const ANALYTICS_IDLE_AFTER_MS = 45_000;
const ANALYTICS_FLUSH_INTERVAL_MS = 30_000;
const ANALYTICS_TICK_MS = 1_000;

const reportMonthToKey = (monthValue: string) => {
  if (/^\d{4}-\d{2}$/.test(monthValue)) return monthValue;
  const parts = monthValue.trim().toLowerCase().split(/\s+/);
  if (parts.length < 2) return monthValue;
  const monthIndex = monthIndexByLabel[parts[0]];
  const year = Number(parts[parts.length - 1]);
  if (monthIndex === undefined || !Number.isFinite(year)) return monthValue;
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
};

const getShortDateLabel = (iso: string) => formatDay(iso);

export const ReportView: React.FC<ReportViewProps> = ({
  token,
  reportData,
  downloadSignal,
  generalReferenceMonthly = [],
  onDownloaded,
  analyticsEnabled = false,
  pendingCashMovements = [],
  knownCommissions,
  specialInvestments = [],
  onAnalyticsEvent
}) => {
  const { t, lang } = useLang();
  // Mi cuenta (lo de siempre) o la inversion especial.
  const [accountView, setAccountView] = useState<'normal' | 'special'>('normal');
  const chooseAccountView = (view: 'normal' | 'special') => {
    setAccountView(view);
    onAnalyticsEvent?.({ type: 'account_view', label: view === 'normal' ? 'Mi cuenta' : 'Operaciones puntuales' });
  };
  const [report, setReport] = useState<ReportData | null>(reportData ?? null);
  // demo1 en castellano: diseño elegido en "Páginas del portal" (para el resto de clientes y en catalan siempre 'actual').
  const portalDesign = usePortalDesign(report?.clientId === DEMO_CLIENT_ID && lang === 'es');
  // Cambia cada vez que un diseño de demo1 termina de cargarse, para volver a enganchar globos y estadisticas.
  const [portalDesignMount, setPortalDesignMount] = useState(0);
  const [loading, setLoading] = useState(!reportData);
  const [expired, setExpired] = useState(false);
  const [viewportTooltip, setViewportTooltip] = useState<ViewportTooltipState | null>(null);
  const [expandedContributionMonths, setExpandedContributionMonths] = useState<Record<string, boolean>>({});
  // demo1: año elegido en la tabla de cierres ('all' = todos).
  const [closingYear, setClosingYear] = useState<string>('all');
  // demo1: que meses ve la tabla de beneficios: 'all', un año ('2026') o 'range' (Desde / Hasta).
  const [benefitsSelection, setBenefitsSelection] = useState<string>('all');
  const [benefitsFrom, setBenefitsFrom] = useState('');
  const [benefitsTo, setBenefitsTo] = useState('');
  // demo1: tabla de capital aportado y retirado con selector de año/periodo y de tipo de movimiento.
  const [movementsSelection, setMovementsSelection] = useState<string>('all');
  const [movementsFrom, setMovementsFrom] = useState('');
  const [movementsTo, setMovementsTo] = useState('');
  const [movementsType, setMovementsType] = useState<'all' | 'increment' | 'decrement'>('all');
  const benefitsScrollRef = useRef<HTMLDivElement>(null);
  // demo1: aviso de que la rentabilidad total se calcula ahora sobre todo lo aportado.
  const [totalReturnNoticeOpen, setTotalReturnNoticeOpen] = useState(false);
  const [totalReturnNoticeSeen, setTotalReturnNoticeSeen] = useState(() => {
    try {
      return window.localStorage.getItem('jigsa-total-return-notice') === '1';
    } catch {
      return false;
    }
  });
  const movementsScrollRef = useRef<HTMLDivElement>(null);
  // Justificante del movimiento elegido (de momento solo demo1).
  const [receiptMovement, setReceiptMovement] = useState<{ iso: string; type: 'increment' | 'decrement'; amount: number } | null>(null);
  const [periodPreset, setPeriodPreset] = useState('all');
  const [periodStartMonth, setPeriodStartMonth] = useState('');
  const [periodEndMonth, setPeriodEndMonth] = useState('');
  const [chartView, setChartView] = useState<'return' | 'profit' | 'balance' | 'general'>('return');
  const [isPatrimonyExpanded, setIsPatrimonyExpanded] = useState(false);
  const [expandedStartMonth, setExpandedStartMonth] = useState('');
  const [expandedEndMonth, setExpandedEndMonth] = useState('');
  const [demoViewMode, setDemoViewMode] = useState<'pages' | 'pdfs'>('pages');
  const [demoPdfDesign, setDemoPdfDesign] = useState<PdfDesignId>('pdf3');
  const detailScrollAnimationRef = useRef<number | null>(null);
  const tooltipHideTimerRef = useRef<number | null>(null);
  const reportRef = useRef<HTMLDivElement>(null);
  const chartVisibilityRef = useRef<HTMLDivElement>(null);
  const patrimonyScrollRef = useRef<HTMLDivElement>(null);
  const closingTableScrollRef = useRef<HTMLDivElement>(null);
  const lastDownloadSignalRef = useRef(downloadSignal ?? 0);
  const lastInteractionAtRef = useRef(Date.now());
  const lastTrackedChartPointRef = useRef<{ key: string; at: number } | null>(null);
  const generatedPdfDownloaderRef = useRef<(() => Promise<void>) | null>(null);
  const registerGeneratedPdfDownloader = useCallback((download: (() => Promise<void>) | null) => {
    generatedPdfDownloaderRef.current = download;
  }, []);
  const syncImmersiveReportPeriod = useCallback((startMonth: string, endMonth: string, isAll: boolean) => {
    if (isAll) {
      setPeriodPreset('all');
      setPeriodStartMonth('');
      setPeriodEndMonth('');
      return;
    }
    setPeriodPreset('custom');
    setPeriodStartMonth(startMonth);
    setPeriodEndMonth(endMonth);
  }, []);
  const twrExplanation = 'Mide la evolución de la cartera aislando el efecto de las aportaciones y retiradas de dinero. Permite conocer cómo se han comportado las inversiones durante un periodo determinado, independientemente de cuándo el cliente haya ingresado o retirado capital.';
  const totalReturnExplanation = 'Mide el resultado acumulado de la inversión en relación con el capital neto aportado por el cliente. Por este motivo, puede variar cuando se realizan nuevas aportaciones o retiradas de dinero.';

  const clearTooltipHideTimer = () => {
    if (tooltipHideTimerRef.current !== null) {
      window.clearTimeout(tooltipHideTimerRef.current);
      tooltipHideTimerRef.current = null;
    }
  };

  const showViewportTooltip = (
    anchor: Element,
    content: React.ReactNode,
    options: Partial<Pick<ViewportTooltipState, 'tone' | 'preferredPlacement' | 'maxWidth'>> = {}
  ) => {
    clearTooltipHideTimer();
    setViewportTooltip({
      anchor,
      content,
      tone: options.tone ?? 'dark',
      preferredPlacement: options.preferredPlacement ?? 'top',
      maxWidth: options.maxWidth
    });
  };

  const hideViewportTooltip = (anchor?: Element, immediate = false) => {
    clearTooltipHideTimer();
    const close = () => {
      setViewportTooltip((current) => (!anchor || current?.anchor === anchor ? null : current));
      tooltipHideTimerRef.current = null;
    };
    if (immediate) {
      close();
      return;
    }
    tooltipHideTimerRef.current = window.setTimeout(close, 100);
  };

  useEffect(() => {
    if (reportData) {
      setReport(reportData);
      setLoading(false);
      setExpired(false);
      return;
    }
    if (!token) {
      setLoading(false);
      setExpired(true);
      return;
    }
    const loadReport = async () => {
      const { getReportByToken, isValidReportToken } = await import('../services/reportLinks');
      if (!isValidReportToken(token)) {
        setExpired(true);
        setLoading(false);
        return;
      }
      const data = await getReportByToken(token);
      if (data) {
        setReport(data);
      } else {
        setExpired(true);
      }
      setLoading(false);
    };
    loadReport();
  }, [reportData, token]);

  useEffect(() => {
    setExpandedContributionMonths({});
  }, [report?.clientId, report?.createdAt]);

  useEffect(() => () => {
    if (detailScrollAnimationRef.current !== null) {
      window.cancelAnimationFrame(detailScrollAnimationRef.current);
    }
    clearTooltipHideTimer();
  }, []);

  useEffect(() => {
    const root = reportRef.current;
    if (!root) return undefined;

    const getTooltipCard = (target: EventTarget | null) => {
      if (!(target instanceof Element)) return null;
      const card = target.closest<HTMLElement>('[data-tooltip]');
      return card && root.contains(card) && card.dataset.tooltip?.trim() ? card : null;
    };

    const showCardTooltip = (card: HTMLElement) => {
      showViewportTooltip(
        card,
        <span className="report-pro-tooltip-copy">{card.dataset.tooltip}</span>,
        { tone: 'dark', preferredPlacement: 'top', maxWidth: 360 }
      );
    };

    const onPointerOver = (event: PointerEvent) => {
      const card = getTooltipCard(event.target);
      if (card) showCardTooltip(card);
    };
    const onPointerOut = (event: PointerEvent) => {
      const card = getTooltipCard(event.target);
      if (!card) return;
      if (event.relatedTarget instanceof Node && card.contains(event.relatedTarget)) return;
      hideViewportTooltip(card);
    };
    const onFocusIn = (event: FocusEvent) => {
      const card = getTooltipCard(event.target);
      if (card) showCardTooltip(card);
    };
    const onFocusOut = (event: FocusEvent) => {
      const card = getTooltipCard(event.target);
      if (!card) return;
      if (event.relatedTarget instanceof Node && card.contains(event.relatedTarget)) return;
      hideViewportTooltip(card);
    };
    const onPointerDown = (event: PointerEvent) => {
      const card = getTooltipCard(event.target);
      if (card) showCardTooltip(card);
    };
    const onDocumentPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return;
      setViewportTooltip((current) => {
        if (!current) return null;
        if (current.anchor.contains(event.target as Node)) return current;
        if (event.target instanceof Element && event.target.closest('.report-pro-viewport-tooltip')) return current;
        return null;
      });
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') hideViewportTooltip(undefined, true);
    };

    root.addEventListener('pointerover', onPointerOver);
    root.addEventListener('pointerout', onPointerOut);
    root.addEventListener('focusin', onFocusIn);
    root.addEventListener('focusout', onFocusOut);
    root.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('pointerdown', onDocumentPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      root.removeEventListener('pointerover', onPointerOver);
      root.removeEventListener('pointerout', onPointerOut);
      root.removeEventListener('focusin', onFocusIn);
      root.removeEventListener('focusout', onFocusOut);
      root.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('pointerdown', onDocumentPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [report?.clientId, report?.createdAt, portalDesign, portalDesignMount]);

  useEffect(() => {
    if (chartView === 'general' && generalReferenceMonthly.length === 0) {
      setChartView('return');
    }
  }, [chartView, generalReferenceMonthly.length]);

  useEffect(() => {
    if (!report) return;
    setPeriodPreset('all');
    setDemoViewMode('pages');
    setDemoPdfDesign('pdf3');
  }, [report?.clientId]);

  useLayoutEffect(() => {
    if (!report) return undefined;
    let settledFrame = 0;
    let settledTimer = 0;
    const scrollToLatestMonth = () => {
      const scroller = patrimonyScrollRef.current;
      if (!scroller) return;
      scroller.scrollLeft = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
    };
    const frame = window.requestAnimationFrame(() => {
      scrollToLatestMonth();
      settledFrame = window.requestAnimationFrame(scrollToLatestMonth);
      settledTimer = window.setTimeout(scrollToLatestMonth, 120);
    });
    return () => {
      window.cancelAnimationFrame(frame);
      window.cancelAnimationFrame(settledFrame);
      window.clearTimeout(settledTimer);
    };
  }, [report?.clientId, report?.createdAt, report?.patrimonioEvolution.length, periodPreset, periodStartMonth, periodEndMonth]);

  useLayoutEffect(() => {
    if (!report) return undefined;
    let settledFrame = 0;
    let settledTimer = 0;
    const scrollMonthlyChartToLatest = () => {
      const scroller = chartVisibilityRef.current;
      if (!scroller) return;
      scroller.scrollLeft = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
    };
    const frame = window.requestAnimationFrame(() => {
      scrollMonthlyChartToLatest();
      settledFrame = window.requestAnimationFrame(scrollMonthlyChartToLatest);
      settledTimer = window.setTimeout(scrollMonthlyChartToLatest, 120);
    });
    return () => {
      window.cancelAnimationFrame(frame);
      window.cancelAnimationFrame(settledFrame);
      window.clearTimeout(settledTimer);
    };
  }, [report?.clientId, report?.createdAt, report?.monthlyStats.length, chartView, periodPreset, periodStartMonth, periodEndMonth]);

  useLayoutEffect(() => {
    if (!report) return undefined;
    let settledFrame = 0;
    let settledTimer = 0;
    const scrollClosingTableToLatest = () => {
      const scroller = closingTableScrollRef.current;
      if (!scroller) return;
      scroller.scrollTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    };
    const frame = window.requestAnimationFrame(() => {
      scrollClosingTableToLatest();
      settledFrame = window.requestAnimationFrame(scrollClosingTableToLatest);
      settledTimer = window.setTimeout(scrollClosingTableToLatest, 120);
    });
    return () => {
      window.cancelAnimationFrame(frame);
      window.cancelAnimationFrame(settledFrame);
      window.clearTimeout(settledTimer);
    };
  }, [report?.clientId, report?.createdAt, report?.monthlyStats.length, periodPreset, periodStartMonth, periodEndMonth, closingYear]);

  // demo1: los graficos marcados con data-reveal se dibujan solos cada vez que entran en pantalla.
  useEffect(() => {
    if (!report || !hasNewReportFeatures(report.clientId) || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting && entry.intersectionRatio >= 0.15) entry.target.classList.add('is-revealed');
        else if (!entry.isIntersecting) entry.target.classList.remove('is-revealed');
      });
    }, { threshold: [0, 0.15] });
    document.querySelectorAll('[data-reveal]').forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, [report?.clientId, report?.createdAt, chartView, periodPreset, periodStartMonth, periodEndMonth]);

  // demo1: beneficios y movimientos se abren mostrando lo mas reciente (abajo del todo).
  useEffect(() => {
    const scrollToEnd = () => {
      [benefitsScrollRef.current, movementsScrollRef.current].forEach((element) => {
        if (element) element.scrollTop = element.scrollHeight;
      });
    };
    const frame = window.requestAnimationFrame(scrollToEnd);
    const timer = window.setTimeout(scrollToEnd, 120);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [report?.clientId, report?.createdAt, benefitsSelection, benefitsFrom, benefitsTo, movementsSelection, movementsFrom, movementsTo, movementsType]);

  useEffect(() => {
    if (!analyticsEnabled) return undefined;
    let lastPointerMoveAt = 0;
    const markActivity = () => {
      lastInteractionAtRef.current = Date.now();
    };
    const markVisibleActivity = () => {
      if (document.visibilityState === 'visible') markActivity();
    };
    const markPointerActivity = () => {
      const now = Date.now();
      if (now - lastPointerMoveAt < 1_000) return;
      lastPointerMoveAt = now;
      lastInteractionAtRef.current = now;
    };
    const root = reportRef.current;
    const passive = { passive: true } as AddEventListenerOptions;
    window.addEventListener('focus', markActivity);
    window.addEventListener('keydown', markActivity);
    window.addEventListener('pointerdown', markActivity, passive);
    window.addEventListener('pointermove', markPointerActivity, passive);
    window.addEventListener('touchstart', markActivity, passive);
    window.addEventListener('wheel', markActivity, passive);
    window.addEventListener('scroll', markActivity, passive);
    root?.addEventListener('scroll', markActivity, { passive: true, capture: true });
    document.addEventListener('visibilitychange', markVisibleActivity);
    return () => {
      window.removeEventListener('focus', markActivity);
      window.removeEventListener('keydown', markActivity);
      window.removeEventListener('pointerdown', markActivity);
      window.removeEventListener('pointermove', markPointerActivity);
      window.removeEventListener('touchstart', markActivity);
      window.removeEventListener('wheel', markActivity);
      window.removeEventListener('scroll', markActivity);
      root?.removeEventListener('scroll', markActivity, true);
      document.removeEventListener('visibilitychange', markVisibleActivity);
    };
  }, [analyticsEnabled, report?.clientId]);

  useEffect(() => {
    if (!analyticsEnabled || !onAnalyticsEvent || !reportRef.current) return undefined;
    const root = reportRef.current;
    const sections = Array.from(root.querySelectorAll<HTMLElement>(
      '.report-pro-executive, .report-pro-kpis, .report-pro-note, .report-pro-capital-panel, .report-pro-demo-control-panel, .report-pro-panel, .report-pro-waterfall-panel, [data-analytics-section]'
    ));
    const visibleSections = new Map<HTMLElement, {
      ratio: number;
      visibleArea: number;
      visibleHeight: number;
      sectionHeight: number;
    }>();

    const getSectionLabel = (section: HTMLElement) => {
      if (section.dataset.analyticsSection) return section.dataset.analyticsSection;
      if (section.classList.contains('report-pro-executive')) return 'Resumen principal';
      if (section.classList.contains('report-pro-kpis')) return 'Indicadores acumulados';
      if (section.classList.contains('report-pro-note')) return 'Explicación de rentabilidad';
      if (section.classList.contains('report-pro-capital-panel')) return 'Capital y beneficio acumulado';
      if (section.classList.contains('report-pro-demo-control-panel')) return 'Análisis por periodo';
      if (section.classList.contains('report-pro-waterfall-panel')) return 'Resumen financiero';
      return toSpanish(section.querySelector('h4, h3, h2')?.textContent?.trim() ?? '') || 'Sección del informe';
    };

    let currentSection: { label: string; durationMs: number; maxVisibilityPct: number } | null = null;
    let lastTickAt = Date.now();

    const flushCurrentSection = () => {
      if (!currentSection) return;
      if (currentSection.durationMs >= 1_000) {
        onAnalyticsEvent({
          type: 'section_duration',
          label: currentSection.label,
          durationMs: currentSection.durationMs,
          metadata: {
            measurementVersion: 'active-v2',
            maxVisibilityPct: Math.round(currentSection.maxVisibilityPct)
          }
        });
      }
      currentSection = null;
    };

    const getMostVisibleSection = () => {
      const best = [...visibleSections.entries()]
        .filter(([, metrics]) => (
          metrics.visibleHeight >= Math.min(120, metrics.sectionHeight * 0.45) &&
          metrics.visibleArea > 0
        ))
        .sort((left, right) => (
          right[1].visibleArea - left[1].visibleArea || right[1].ratio - left[1].ratio
        ))[0];
      if (!best) return null;
      return {
        label: getSectionLabel(best[0]),
        visibilityPct: best[1].ratio * 100
      };
    };

    const tick = () => {
      const now = Date.now();
      const elapsedMs = Math.min(ANALYTICS_TICK_MS * 2, Math.max(0, now - lastTickAt));
      lastTickAt = now;
      const visibleSection = getMostVisibleSection();
      const canCount = Boolean(
        visibleSection &&
        !isPatrimonyExpanded &&
        document.visibilityState === 'visible' &&
        document.hasFocus() &&
        now - lastInteractionAtRef.current <= ANALYTICS_IDLE_AFTER_MS
      );

      if (!canCount || !visibleSection) {
        flushCurrentSection();
        return;
      }
      if (!currentSection || currentSection.label !== visibleSection.label) {
        flushCurrentSection();
        currentSection = {
          label: visibleSection.label,
          durationMs: 0,
          maxVisibilityPct: visibleSection.visibilityPct
        };
      }
      currentSection.durationMs += elapsedMs;
      currentSection.maxVisibilityPct = Math.max(currentSection.maxVisibilityPct, visibleSection.visibilityPct);
      if (currentSection.durationMs >= ANALYTICS_FLUSH_INTERVAL_MS) {
        const label = currentSection.label;
        const visibilityPct = currentSection.maxVisibilityPct;
        flushCurrentSection();
        currentSection = { label, durationMs: 0, maxVisibilityPct: visibilityPct };
      }
    };

    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        const target = entry.target as HTMLElement;
        visibleSections.set(target, {
          ratio: entry.isIntersecting ? entry.intersectionRatio : 0,
          visibleArea: entry.isIntersecting ? entry.intersectionRect.width * entry.intersectionRect.height : 0,
          visibleHeight: entry.isIntersecting ? entry.intersectionRect.height : 0,
          sectionHeight: entry.boundingClientRect.height
        });
      });
    }, { threshold: [0, 0.15, 0.3, 0.5, 0.75, 1] });

    sections.forEach((section) => observer.observe(section));
    const timer = window.setInterval(tick, ANALYTICS_TICK_MS);
    return () => {
      observer.disconnect();
      window.clearInterval(timer);
      tick();
      flushCurrentSection();
    };
  }, [analyticsEnabled, isPatrimonyExpanded, onAnalyticsEvent, report?.clientId, portalDesign, portalDesignMount]);

  useEffect(() => {
    if (!analyticsEnabled || !onAnalyticsEvent || !chartVisibilityRef.current || isPatrimonyExpanded) return undefined;
    const chartElement = chartVisibilityRef.current;
    let visible = false;
    let accumulatedMs = 0;
    let lastTickAt = Date.now();
    const flush = () => {
      if (accumulatedMs >= 1_000) {
        onAnalyticsEvent({
          type: 'chart_duration',
          label: chartView,
          durationMs: accumulatedMs,
          metadata: { measurementVersion: 'active-v2' }
        });
      }
      accumulatedMs = 0;
    };
    const tick = () => {
      const now = Date.now();
      const elapsedMs = Math.min(ANALYTICS_TICK_MS * 2, Math.max(0, now - lastTickAt));
      lastTickAt = now;
      const canCount = (
        visible &&
        document.visibilityState === 'visible' &&
        document.hasFocus() &&
        now - lastInteractionAtRef.current <= ANALYTICS_IDLE_AFTER_MS
      );
      if (!canCount) {
        flush();
        return;
      }
      accumulatedMs += elapsedMs;
      if (accumulatedMs >= ANALYTICS_FLUSH_INTERVAL_MS) flush();
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting && entry.intersectionRect.height >= 120;
    }, { threshold: [0, 0.2, 0.5, 0.75] });
    observer.observe(chartElement);
    const timer = window.setInterval(tick, ANALYTICS_TICK_MS);
    return () => {
      observer.disconnect();
      window.clearInterval(timer);
      tick();
      flush();
    };
  }, [analyticsEnabled, chartView, isPatrimonyExpanded, onAnalyticsEvent, portalDesign, portalDesignMount]);

  useEffect(() => {
    if (!analyticsEnabled || !onAnalyticsEvent || !isPatrimonyExpanded) return undefined;
    let accumulatedMs = 0;
    let lastTickAt = Date.now();
    const flush = () => {
      if (accumulatedMs >= 1_000) {
        onAnalyticsEvent({
          type: 'chart_expanded_duration',
          label: 'Evolución patrimonio',
          durationMs: accumulatedMs,
          metadata: { measurementVersion: 'active-v2' }
        });
      }
      accumulatedMs = 0;
    };
    const tick = () => {
      const now = Date.now();
      const elapsedMs = Math.min(ANALYTICS_TICK_MS * 2, Math.max(0, now - lastTickAt));
      lastTickAt = now;
      const canCount = (
        document.visibilityState === 'visible' &&
        document.hasFocus() &&
        now - lastInteractionAtRef.current <= ANALYTICS_IDLE_AFTER_MS
      );
      if (!canCount) {
        flush();
        return;
      }
      accumulatedMs += elapsedMs;
      if (accumulatedMs >= ANALYTICS_FLUSH_INTERVAL_MS) flush();
    };
    onAnalyticsEvent({ type: 'chart_expand', label: 'Evolución patrimonio' });
    const timer = window.setInterval(tick, ANALYTICS_TICK_MS);
    return () => {
      window.clearInterval(timer);
      tick();
      flush();
    };
  }, [analyticsEnabled, isPatrimonyExpanded, onAnalyticsEvent]);

  const trackChartPoint = (chart: string, month: string, value: number) => {
    if (!analyticsEnabled || !onAnalyticsEvent) return;
    const now = Date.now();
    const key = `${chart}:${month}`;
    const previous = lastTrackedChartPointRef.current;
    if (previous?.key === key && now - previous.at < 5_000) return;
    lastTrackedChartPointRef.current = { key, at: now };
    onAnalyticsEvent({
      type: 'chart_point_view',
      label: month,
      metadata: { chart, value }
    });
  };

  useEffect(() => {
    if (!isPatrimonyExpanded) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsPatrimonyExpanded(false);
      }
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [isPatrimonyExpanded]);

  const handleDownload = async () => {
    if (!report) return;
    if (report.clientId === DEMO_CLIENT_ID && demoViewMode === 'pdfs' && demoPdfDesign !== 'pdf1' && generatedPdfDownloaderRef.current) {
      await generatedPdfDownloaderRef.current();
      return;
    }
    await handleDownloadModernReport();
  };

  useEffect(() => {
    if (downloadSignal === undefined) return;
    if (downloadSignal === lastDownloadSignalRef.current) return;
    lastDownloadSignalRef.current = downloadSignal;
    void handleDownload();
  }, [downloadSignal]);

  const handlePrint = () => {
    window.print();
  };

  if (loading) {
    return (
      <div className="informes-container informes-pro-page fade-in" style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '50vh' }}>
        <div className="glass-card report-pro-panel" style={{ padding: 40, textAlign: 'center' }}>
          <p>{t('Cargando informe...')}</p>
        </div>
      </div>
    );
  }

  if (expired) {
    return (
      <div className="informes-container informes-pro-page fade-in" style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '50vh' }}>
        <div className="glass-card report-pro-panel" style={{ padding: 40, textAlign: 'center' }}>
          <h2>{t('Enlace caducado')}</h2>
          <p>{t('Este enlace de informe ha caducado o no es válido.')}</p>
          <p className="muted">{t('Los enlaces de informe tienen una validez de 24 horas.')}</p>
        </div>
      </div>
    );
  }

  if (!report) return null;
  // Solo queda el informe estandar (el que ven los clientes).
  const isWideReportPage = true;

  const visiblePendingCashMovements = [...pendingCashMovements]
    .filter((movement) => Number.isFinite(movement.amount) && movement.amount > 0)
    .sort((left, right) => left.iso.localeCompare(right.iso));
  const pendingIncrements = visiblePendingCashMovements
    .filter((movement) => movement.type === 'increment')
    .reduce((sum, movement) => sum + movement.amount, 0);
  const pendingDecrements = visiblePendingCashMovements
    .filter((movement) => movement.type === 'decrement')
    .reduce((sum, movement) => sum + movement.amount, 0);
  const visibleBalance = report.saldo + pendingIncrements - pendingDecrements;
  const visibleIncrements = report.incrementos + pendingIncrements;
  const visibleDecrements = report.decrementos + pendingDecrements;
  let pendingRunningBalance = report.saldo;
  const pendingMovementRows = visiblePendingCashMovements.map((movement) => {
    pendingRunningBalance += movement.type === 'increment' ? movement.amount : -movement.amount;
    return { ...movement, balance: pendingRunningBalance };
  });

  const monthlyWithData = report.monthlyStats.filter(
    (m) =>
      m.hasData &&
      m.profit !== null &&
      m.profitPct !== null &&
      m.endBalance !== null &&
      ((m.profit ?? 0) !== 0 || (m.profitPct ?? 0) !== 0 || (m.endBalance ?? 0) !== 0)
  );
  const contributionBreakdowns = (report.contributionBreakdowns ?? []).filter(
    (item) => reportMonthToKey(item.month) >= CONTRIBUTION_BREAKDOWN_START_MONTH
  );
  const tableContributionBreakdowns = (report.contributionBreakdowns ?? []).filter(
    (item) =>
      reportMonthToKey(item.month) >= CONTRIBUTION_BREAKDOWN_START_MONTH &&
      (item.contributions.length > 0 || (item.withdrawals?.length ?? 0) > 0)
  );
  const tableContributionByMonth = new Map(
    tableContributionBreakdowns.map((item) => [reportMonthToKey(item.month), item])
  );
  const latestVisibleMonthKey = monthlyWithData.length > 0
    ? reportMonthToKey(monthlyWithData[monthlyWithData.length - 1].month)
    : '';
  const getVisibleMonthReturnPct = (monthKey: string, fallbackPct: number) => {
    if (monthKey === latestVisibleMonthKey && Number.isFinite(report.rentabilidadUltimoMes)) {
      return report.rentabilidadUltimoMes;
    }
    const month = monthlyWithData.find((item) => reportMonthToKey(item.month) === monthKey);
    return Number.isFinite(month?.profitPct) ? month?.profitPct ?? fallbackPct : fallbackPct;
  };
  const getDisplayedMonthReturnPct = (month: (typeof monthlyWithData)[number]) => {
    return getVisibleMonthReturnPct(reportMonthToKey(month.month), month.profitPct);
  };
  const visibleContributionBreakdowns: typeof contributionBreakdowns = [];
  const periodOptions = monthlyWithData.map((m) => ({
    key: reportMonthToKey(m.month),
    label: formatMonth(m.month, lang)
  }));
  const firstPeriodKey = periodOptions[0]?.key ?? '';
  const lastPeriodKey = periodOptions[periodOptions.length - 1]?.key ?? '';
  const periodKeys = periodOptions.map((option) => option.key);
  const presetRange = (() => {
    if (periodPreset === '2025') return { start: '2025-01', end: '2025-12' };
    if (periodPreset === '2026') return { start: '2026-01', end: '2026-12' };
    if (periodPreset === 'last3') {
      const start = periodKeys[Math.max(0, periodKeys.length - 3)] ?? firstPeriodKey;
      return { start, end: lastPeriodKey };
    }
    if (periodPreset === 'last6') {
      const start = periodKeys[Math.max(0, periodKeys.length - 6)] ?? firstPeriodKey;
      return { start, end: lastPeriodKey };
    }
    if (periodPreset === 'last12') {
      const start = periodKeys[Math.max(0, periodKeys.length - 12)] ?? firstPeriodKey;
      return { start, end: lastPeriodKey };
    }
    if (periodPreset === 'custom') {
      return {
        start: periodStartMonth || firstPeriodKey,
        end: periodEndMonth || lastPeriodKey
      };
    }
    return { start: firstPeriodKey, end: lastPeriodKey };
  })();
  const selectedStart = presetRange.start || firstPeriodKey;
  const selectedEnd = presetRange.end || lastPeriodKey;
  const rangeStart = selectedStart <= selectedEnd ? selectedStart : selectedEnd;
  const rangeEnd = selectedStart <= selectedEnd ? selectedEnd : selectedStart;
  const filteredMonthlyWithData = rangeStart && rangeEnd
    ? monthlyWithData.filter((m) => {
      const key = reportMonthToKey(m.month);
      return key >= rangeStart && key <= rangeEnd;
    })
    : monthlyWithData;
  const effectiveMonthlyWithData = filteredMonthlyWithData.length > 0 ? filteredMonthlyWithData : monthlyWithData;
  const generalReturnByMonth = new Map(
    generalReferenceMonthly.map((item) => [item.month, item.returnPct * 100])
  );
  const hasGeneralReference = monthlyWithData.some((month) => generalReturnByMonth.has(reportMonthToKey(month.month)));
  const chartMonthlyData = chartView === 'general'
    ? effectiveMonthlyWithData.filter((month) => generalReturnByMonth.has(reportMonthToKey(month.month)))
    : effectiveMonthlyWithData;
  const getChartValue = (month: (typeof monthlyWithData)[number]) => {
    if (chartView === 'profit') return month.profit ?? 0;
    if (chartView === 'balance') return month.endBalance ?? 0;
    if (chartView === 'general') return generalReturnByMonth.get(reportMonthToKey(month.month)) ?? 0;
    return getDisplayedMonthReturnPct(month);
  };
  const isPercentageChart = chartView === 'return' || chartView === 'general';
  const formatChartValue = (value: number) =>
    isPercentageChart ? `${formatPercentValue(value)}` : formatCurrencyNoCents(value);
  const formatChartTooltipValue = (value: number) =>
    isPercentageChart ? `${formatPercentValue(value)}` : formatCurrency(value);
  const showMonthlyChartTooltip = (anchor: Element, month: string, value: number) => {
    showViewportTooltip(
      anchor,
      <div className="report-pro-chart-tooltip-content">
        <strong>{formatChartMonth(month, lang)}</strong>
        <span>{formatChartTooltipValue(value)}</span>
      </div>,
      { tone: 'dark', preferredPlacement: 'top', maxWidth: 220 }
    );
  };
  const chartTitle = chartView === 'profit'
    ? 'Beneficio mensual'
    : chartView === 'balance'
      ? 'Saldo mensual'
      : chartView === 'general'
        ? 'Rentabilidad general de la estrategia'
        : 'Rentabilidad mensual';
  const chartSubtitle = chartView === 'general'
    ? 'Referencia informativa de la rentabilidad mensual general'
    : 'Comparativa mensual según el periodo seleccionado';
  const monthlyChartMinWidth = chartMonthlyData.length > 12 ? `${chartMonthlyData.length * 86}px` : '100%';
  const hasNegativeMonth = chartMonthlyData.some((m) => getChartValue(m) < 0);
  const maxMonthPct = Math.max(1, ...chartMonthlyData.map((m) => Math.abs(getChartValue(m))));
  const patrimonioWithData = report.patrimonioEvolution.filter((p) => p.hasData && p.balance !== undefined && (p.balance ?? 0) !== 0);
  const patrimonioChartData = rangeStart && rangeEnd
    ? patrimonioWithData.filter((p) => {
      const key = reportMonthToKey(p.month);
      return key >= rangeStart && key <= rangeEnd;
    })
    : patrimonioWithData;
  const effectivePatrimonioData = patrimonioChartData.length > 0 ? patrimonioChartData : patrimonioWithData;
  // Grafico de patrimonio del informe estandar: todos los clientes y, en demo1, las paginas 1 y 20.
  const usePatrimonyTrendPreview = isWideReportPage && demoViewMode === 'pages';
  const patrimonyTrendPoints: PatrimonyTrendPoint[] = usePatrimonyTrendPreview
    ? effectivePatrimonioData.map((point) => {
      const key = reportMonthToKey(point.month);
      const stat = monthlyWithData.find((month) => reportMonthToKey(month.month) === key);
      const monthMovements = (report.movements ?? []).filter((movement) => movement.iso.slice(0, 7) === key);
      return {
        key,
        label: point.month,
        balance: point.balance ?? 0,
        profit: stat?.profit,
        returnPct: stat ? getDisplayedMonthReturnPct(stat) : undefined,
        inflow: monthMovements.filter((movement) => movement.type === 'increment').reduce((sum, movement) => sum + movement.amount, 0),
        outflow: monthMovements.filter((movement) => movement.type === 'decrement').reduce((sum, movement) => sum + movement.amount, 0)
      };
    })
    : [];
  const buildPatrimonyGeometry = (
    data: typeof patrimonioWithData,
    width: number,
    height: number,
    pads: { left: number; right: number; top: number; bottom: number },
    useRefinedAxis = false
  ) => {
    const plotW = width - pads.left - pads.right;
    const plotH = height - pads.top - pads.bottom;
    const plotBottom = pads.top + plotH;
    const values = data.map((p) => p.balance as number);
    const axis = useRefinedAxis ? buildRefinedZeroAxis(values) : buildNiceAxis([0, ...values]);
    const min = 0;
    const max = axis.max;
    const ticks = axis.ticks.includes(0) ? axis.ticks : [...axis.ticks, 0];
    const axisSpan = Math.max(1, max - min);
    const points = data.map((p, idx) => {
      const value = p.balance as number;
      const x = data.length <= 1
        ? pads.left + plotW / 2
        : pads.left + ((idx + 0.5) / data.length) * plotW;
      const y = pads.top + (1 - (value - min) / axisSpan) * plotH;
      return { x, y, value, month: p.month };
    });
    const linePoints = points.map((pt) => `${pt.x},${pt.y}`).join(' ');
    const areaPath = points.length > 1
      ? `M ${points[0].x},${plotBottom} L ${linePoints} L ${points[points.length - 1].x},${plotBottom} Z`
      : '';
    const yTicks = ticks.map((value) => ({
      value,
      y: pads.top + (1 - (value - min) / axisSpan) * plotH
    }));

    return { width, height, ...pads, plotBottom, points, linePoints, areaPath, yTicks };
  };
  const chartW = 1000;
  const chartH = isWideReportPage ? 500 : 360;
  const patrimonyGeometry = buildPatrimonyGeometry(effectivePatrimonioData, chartW, chartH, {
    left: isWideReportPage ? 0 : 78,
    right: isWideReportPage ? 0 : 24,
    top: isWideReportPage ? 54 : 20,
    bottom: isWideReportPage ? 34 : 18
  }, isWideReportPage);
  const expandedSelectedStart = expandedStartMonth || rangeStart || firstPeriodKey;
  const expandedSelectedEnd = expandedEndMonth || rangeEnd || lastPeriodKey;
  const expandedRangeStart = expandedSelectedStart <= expandedSelectedEnd ? expandedSelectedStart : expandedSelectedEnd;
  const expandedRangeEnd = expandedSelectedStart <= expandedSelectedEnd ? expandedSelectedEnd : expandedSelectedStart;
  const expandedPatrimonioData = expandedRangeStart && expandedRangeEnd
    ? patrimonioWithData.filter((p) => {
      const key = reportMonthToKey(p.month);
      return key >= expandedRangeStart && key <= expandedRangeEnd;
    })
    : patrimonioWithData;
  const effectiveExpandedPatrimonioData = expandedPatrimonioData.length > 0 ? expandedPatrimonioData : patrimonioWithData;
  const expandedChartW = 1600;
  const expandedChartH = 760;
  const expandedPatrimonyGeometry = buildPatrimonyGeometry(effectiveExpandedPatrimonioData, expandedChartW, expandedChartH, {
    left: 118,
    right: 60,
    top: 42,
    bottom: 28
  }, isWideReportPage);
  const movementCapitalSeries = (report.movements ?? []).reduce<Array<{ iso: string; type: string; amount: number; netCapital: number }>>((acc, mov) => {
    const previousNet = acc.length ? acc[acc.length - 1].netCapital : 0;
    acc.push({
      iso: mov.iso,
      type: mov.type,
      amount: mov.amount,
      netCapital: previousNet + (mov.type === 'increment' ? mov.amount : -mov.amount)
    });
    return acc;
  }, []);
  const periodMovements = (report.movements ?? []).filter((movement) => {
    const monthKey = movement.iso.slice(0, 7);
    return !rangeStart || !rangeEnd || (monthKey >= rangeStart && monthKey <= rangeEnd);
  });
  const visibleMovementCapitalSeries = periodMovements.reduce<Array<{ iso: string; type: string; amount: number; netCapital: number }>>((acc, mov) => {
    const previousNet = acc.length ? acc[acc.length - 1].netCapital : 0;
    acc.push({
      iso: mov.iso,
      type: mov.type,
      amount: mov.amount,
      netCapital: previousNet + (mov.type === 'increment' ? mov.amount : -mov.amount)
    });
    return acc;
  }, []);
  let pendingNetCapital = visibleMovementCapitalSeries[visibleMovementCapitalSeries.length - 1]?.netCapital ?? 0;
  const screenMovementCapitalSeries = [
    ...visibleMovementCapitalSeries,
    ...pendingMovementRows.map((movement) => {
      pendingNetCapital += movement.type === 'increment' ? movement.amount : -movement.amount;
      return {
        iso: movement.iso,
        type: movement.type,
        amount: movement.amount,
        netCapital: pendingNetCapital
      };
    })
  ];
  const allVisibleCapitalMovements = [
    ...(report.movements ?? []).map((movement) => ({
      iso: movement.iso,
      type: movement.type,
      amount: movement.amount
    })),
    ...pendingMovementRows.map((movement) => ({
      iso: movement.iso,
      type: movement.type,
      amount: movement.amount
    }))
  ].sort((left, right) => left.iso.localeCompare(right.iso));
  const visibleContributionMovements = allVisibleCapitalMovements.filter((movement) => movement.type === 'increment');
  const visibleWithdrawalMovements = allVisibleCapitalMovements.filter((movement) => movement.type === 'decrement');
  const periodIncrements = periodMovements
    .filter((movement) => movement.type === 'increment')
    .reduce((sum, movement) => sum + (movement.amount ?? 0), 0);
  const periodDecrements = periodMovements
    .filter((movement) => movement.type === 'decrement')
    .reduce((sum, movement) => sum + (movement.amount ?? 0), 0);
  // Capital neto del periodo (lo usan la pantalla actual y los diseños de demo1).
  const periodNetCapital = periodIncrements - periodDecrements;
  const periodProfit = effectiveMonthlyWithData.reduce((sum, month) => sum + (month.profit ?? 0), 0);
  const firstMonth = effectiveMonthlyWithData[0];
  const lastMonth = effectiveMonthlyWithData[effectiveMonthlyWithData.length - 1];
  const firstMonthKey = firstMonth ? reportMonthToKey(firstMonth.month) : '';
  const firstMonthMovements = (report.movements ?? []).filter((movement) => movement.iso.slice(0, 7) === firstMonthKey);
  const firstMonthNetFlow = firstMonthMovements.reduce((sum, movement) => (
    sum + (movement.type === 'increment' ? movement.amount : -movement.amount)
  ), 0);
  const previousMonth = firstMonth
    ? [...monthlyWithData].reverse().find((month) => reportMonthToKey(month.month) < firstMonthKey)
    : undefined;
  const periodStartBalance = previousMonth?.endBalance ?? (
    firstMonth ? (firstMonth.endBalance ?? 0) - (firstMonth.profit ?? 0) - firstMonthNetFlow : 0
  );
  const periodEndBalance = lastMonth?.endBalance ?? 0;
  const periodReturnPct = effectiveMonthlyWithData.reduce(
    (factor, month) => factor * (1 + getDisplayedMonthReturnPct(month) / 100),
    1
  ) - 1;
  const selectedPeriodLabel = firstMonth && lastMonth
    ? formatMonthRange(firstMonth.month, lastMonth.month, lang)
    : t('Todo el periodo');
  const accumulatedNetCapital = visibleIncrements - visibleDecrements;
  const firstMovementIso = (report.movements ?? [])
    .map((movement) => movement.iso)
    .filter(Boolean)
    .sort()[0];
  const firstRegisteredDateLabel = firstMovementIso
    ? getShortDateLabel(firstMovementIso)
    : monthlyWithData[0]
      ? getMonthEndLabel(monthlyWithData[0].month)
      : t('el inicio');
  const latestMonth = monthlyWithData[monthlyWithData.length - 1];
  const latestMonthLabel = latestMonth
    ? (lang === 'ca' ? formatMonthInSentence(latestMonth.month, 'ca') : getLongMonthLabel(latestMonth.month))
    : t('último mes');
  const latestPublishedCloseLabel = latestMonth ? getMonthEndLabel(latestMonth.month) : t('sin cierre publicado');
  const waterfallValues = [visibleIncrements, visibleDecrements, report.beneficioTotal, visibleBalance];
  const waterfallScaleMax = Math.max(...waterfallValues.map((value) => Math.abs(value)), 1);
  const waterfallHeight = (value: number, min = 16) => `${Math.max(min, Math.min(100, (Math.abs(value) / waterfallScaleMax) * 100))}%`;
  const waterfallFormulaOk = Math.abs((visibleIncrements - visibleDecrements + report.beneficioTotal) - visibleBalance) < 1;
  const monthlyMovementType = (monthKey: string) => {
    const movements = (report.movements ?? []).filter((movement) => movement.iso.slice(0, 7) === monthKey);
    const hasIncrement = movements.some((movement) => movement.type === 'increment');
    const hasDecrement = movements.some((movement) => movement.type === 'decrement');
    if (hasIncrement && hasDecrement) return 'Movimientos';
    if (hasIncrement) return 'Aportación';
    if (hasDecrement) return 'Retirada';
    return '';
  };
  // demo1: la tabla de cierres va justo debajo de "Capital y beneficio acumulado", encima del filtro de
  // periodo, asi que muestra siempre todos los cierres publicados.
  const isDemoClosingLayout = hasNewReportFeatures(report.clientId);
  // Años con cierres publicados (el mas reciente primero); un año nuevo aparece solo con su primer cierre.
  const closingYears = [...new Set(monthlyWithData.map((month) => reportMonthToKey(month.month).slice(0, 4)))]
    .filter((year) => /^\d{4}$/.test(year))
    .sort((a, b) => b.localeCompare(a));
  const selectedClosingYear = closingYears.includes(closingYear) ? closingYear : 'all';
  const closingSourceMonths = isDemoClosingLayout
    ? monthlyWithData.filter((month) => selectedClosingYear === 'all' || reportMonthToKey(month.month).startsWith(`${selectedClosingYear}-`))
    : effectiveMonthlyWithData;
  // demo1: la tabla de beneficios tiene su propio selector (Todo, un año o un periodo) y no depende del filtro.
  const benefitMonthKeys = monthlyWithData.map((month) => reportMonthToKey(month.month));
  const benefitsYear = closingYears.includes(benefitsSelection) ? benefitsSelection : null;
  const benefitsIsRange = benefitsSelection === 'range';
  const benefitsFromKey = benefitMonthKeys.includes(benefitsFrom) ? benefitsFrom : benefitMonthKeys[0] ?? '';
  const benefitsToKey = benefitMonthKeys.includes(benefitsTo) ? benefitsTo : benefitMonthKeys[benefitMonthKeys.length - 1] ?? '';
  const [benefitsRangeStart, benefitsRangeEnd] = benefitsFromKey <= benefitsToKey
    ? [benefitsFromKey, benefitsToKey]
    : [benefitsToKey, benefitsFromKey];
  const benefitsMonths = isDemoClosingLayout
    ? monthlyWithData.filter((month) => {
      const key = reportMonthToKey(month.month);
      if (benefitsIsRange) return key >= benefitsRangeStart && key <= benefitsRangeEnd;
      if (benefitsYear) return key.startsWith(`${benefitsYear}-`);
      return true;
    })
    : effectiveMonthlyWithData;
  const sumProfits = (months: typeof monthlyWithData) => months.reduce((sum, month) => sum + (month.profit ?? 0), 0);
  const compoundReturn = (months: typeof monthlyWithData) =>
    (months.reduce((factor, month) => factor * (1 + getDisplayedMonthReturnPct(month) / 100), 1) - 1) * 100;
  const benefitsMaxProfit = Math.max(1, ...benefitsMonths.map((month) => Math.abs(month.profit ?? 0)));
  let benefitsRunning = 0;
  const benefitRows = benefitsMonths.map((month, index) => {
    const monthKey = reportMonthToKey(month.month);
    const year = monthKey.slice(0, 4);
    const previous = benefitsMonths[index - 1];
    // Acumulado: desde el inicio (Todo), dentro de cada año, o dentro del periodo elegido.
    if (!benefitsIsRange && previous && reportMonthToKey(previous.month).slice(0, 4) !== year) benefitsRunning = 0;
    benefitsRunning += month.profit ?? 0;
    const next = benefitsMonths[index + 1];
    const closesYear = !benefitsIsRange && (!next || reportMonthToKey(next.month).slice(0, 4) !== year);
    const yearMonths = closesYear ? benefitsMonths.filter((item) => reportMonthToKey(item.month).startsWith(`${year}-`)) : [];
    return { month, monthKey, year, profit: month.profit ?? 0, running: benefitsRunning, closesYear, yearMonths, isLast: !next };
  });
  // Movimientos de capital (demo1): todo el historico + los posteriores al ultimo cierre, con su capital neto.
  let demoNetCapital = movementCapitalSeries[movementCapitalSeries.length - 1]?.netCapital ?? 0;
  const allMovementRows = [
    ...movementCapitalSeries,
    ...pendingMovementRows.map((movement) => {
      demoNetCapital += movement.type === 'increment' ? movement.amount : -movement.amount;
      return { iso: movement.iso, type: movement.type, amount: movement.amount, netCapital: demoNetCapital };
    })
  ];
  const movementMonthKeys = [...new Set(allMovementRows.map((row) => row.iso.slice(0, 7)))].sort();
  const movementYears = [...new Set(allMovementRows.map((row) => row.iso.slice(0, 4)))].sort((a, b) => b.localeCompare(a));
  const movementsYear = movementYears.includes(movementsSelection) ? movementsSelection : null;
  const movementsIsRange = movementsSelection === 'range';
  const movementsFromKey = movementMonthKeys.includes(movementsFrom) ? movementsFrom : movementMonthKeys[0] ?? '';
  const movementsToKey = movementMonthKeys.includes(movementsTo) ? movementsTo : movementMonthKeys[movementMonthKeys.length - 1] ?? '';
  const [movementsRangeStart, movementsRangeEnd] = movementsFromKey <= movementsToKey
    ? [movementsFromKey, movementsToKey]
    : [movementsToKey, movementsFromKey];
  const demoMovementRows = allMovementRows.filter((row) => {
    const key = row.iso.slice(0, 7);
    if (movementsIsRange && (key < movementsRangeStart || key > movementsRangeEnd)) return false;
    if (movementsYear && !row.iso.startsWith(`${movementsYear}-`)) return false;
    return movementsType === 'all' || row.type === movementsType;
  });
  const tableMovementRows = isDemoClosingLayout ? demoMovementRows : screenMovementCapitalSeries;
  const SHORT_MONTHS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
  const monthKeyLabel = (key: string) => formatMonth(key, lang);
  // demo1: explicacion final "de cada 100 €" (recuperado y ganado sobre lo aportado).
  const explainMovements: Record<string, Movement> = {};
  [...(report.movements ?? []), ...pendingMovementRows].forEach((movement) => {
    const entry = explainMovements[movement.iso] ?? {};
    if (movement.type === 'increment') entry.increment = (entry.increment ?? 0) + movement.amount;
    else entry.decrement = (entry.decrement ?? 0) + movement.amount;
    explainMovements[movement.iso] = entry;
  });
  const explainInvested = getCapitalPendingToRecover(explainMovements);
  // De cada 100 € aportados, cuantos siguen invertidos (en positivo: el dinero que sigue trabajando).
  const explainInvestedPer100 = visibleIncrements > 0 ? Math.min(100, Math.max(0, Math.round((explainInvested / visibleIncrements) * 100))) : 0;
  // demo1: rentabilidad total = beneficio / todo lo aportado (hasta el ultimo cierre publicado). Antes era
  // beneficio / (aportado - retirado), que se disparaba al retirar mucho.
  const demoTotalReturn = report.incrementos > 0 ? (report.beneficioTotal / report.incrementos) * 100 : null;
  const previousTotalReturn = report.rentabilidadDisponible !== false ? report.rentabilidad : null;
  const totalReturnChanged = isDemoClosingLayout && demoTotalReturn !== null
    && (previousTotalReturn === null || Math.abs(previousTotalReturn - demoTotalReturn) >= 0.01);
  const explainGainPer100 = demoTotalReturn !== null ? Math.round(demoTotalReturn) : 0;
  const formatWholeEuro = (value: number) => `${Math.round(value).toLocaleString(NUMBER_LOCALE, withGrouping())} €`;
  const monthlyClosingRows = closingSourceMonths.map((month) => {
    const monthKey = reportMonthToKey(month.month);
    const historyIndex = monthlyWithData.findIndex((item) => reportMonthToKey(item.month) === monthKey);
    const previousBalance = historyIndex > 0 ? monthlyWithData[historyIndex - 1].endBalance : undefined;
    const movements = (report.movements ?? []).filter((movement) => movement.iso.slice(0, 7) === monthKey);
    const increments = movements
      .filter((movement) => movement.type === 'increment')
      .reduce((sum, movement) => sum + (movement.amount ?? 0), 0);
    const decrements = movements
      .filter((movement) => movement.type === 'decrement')
      .reduce((sum, movement) => sum + (movement.amount ?? 0), 0);
    const profit = month.profit ?? 0;
    const balance = month.endBalance ?? 0;
    const opening = previousBalance ?? balance - profit - increments + decrements;

    return {
      month,
      monthKey,
      year: monthKey.slice(0, 4),
      opening,
      increments,
      decrements,
      profit,
      returnPct: getDisplayedMonthReturnPct(month),
      balance,
      breakdown: tableContributionByMonth.get(monthKey)
    };
  });
  const visibleYearCounts = monthlyClosingRows.reduce<Map<string, number>>((counts, row) => {
    counts.set(row.year, (counts.get(row.year) ?? 0) + 1);
    return counts;
  }, new Map());
  const publishedYearCounts = monthlyWithData.reduce<Map<string, number>>((counts, month) => {
    const year = reportMonthToKey(month.month).slice(0, 4);
    counts.set(year, (counts.get(year) ?? 0) + 1);
    return counts;
  }, new Map());
  const closingYearSummary = (year: string) => {
    const rows = monthlyClosingRows.filter((row) => row.year === year);
    const first = rows[0];
    const last = rows[rows.length - 1];
    return {
      isComplete: (visibleYearCounts.get(year) ?? 0) === (publishedYearCounts.get(year) ?? 0),
      opening: first?.opening ?? 0,
      increments: rows.reduce((sum, row) => sum + row.increments, 0),
      decrements: rows.reduce((sum, row) => sum + row.decrements, 0),
      profit: rows.reduce((sum, row) => sum + row.profit, 0),
      returnPct: (rows.reduce((factor, row) => factor * (1 + row.returnPct / 100), 1) - 1) * 100,
      balance: last?.balance ?? 0
    };
  };
  const hasVisibleMonthlyBreakdowns = effectiveMonthlyWithData.some((month) =>
    tableContributionByMonth.has(reportMonthToKey(month.month))
  );
  const renderCapitalHistoryCard = (
    label: string,
    total: number,
    type: 'increment' | 'decrement',
    fallbackTooltip: string,
    extraClassName = ''
  ) => {
    const isDemoClient = hasNewReportFeatures(report.clientId);
    const movements = type === 'increment' ? visibleContributionMovements : visibleWithdrawalMovements;
    const tooltipContent = (
      <div className="report-pro-capital-history-tooltip-content">
        <h5>{type === 'increment' ? t('Aportaciones registradas') : t('Retiradas registradas')}</h5>
        {movements.length > 0 ? (
          <div className="report-pro-capital-history-list">
            {movements.map((movement, index) => (
              <div key={`${type}-${movement.iso}-${movement.amount}-${index}`}>
                <time dateTime={movement.iso}>{getShortDateLabel(movement.iso)}</time>
                <b className={type === 'increment' ? 'positive' : 'negative'}>
                  {type === 'increment' ? '+' : '-'}{formatCurrency(movement.amount)}
                </b>
              </div>
            ))}
          </div>
        ) : (
          <p>{type === 'increment' ? t('No hay aportaciones registradas.') : t('No hay retiradas registradas.')}</p>
        )}
        <div className="report-pro-capital-history-total">
          <span>{t('Total')}</span>
          <b>{formatCurrency(total)}</b>
        </div>
      </div>
    );

    return (
      <div
        className={`report-pro-info-card ${extraClassName} ${isDemoClient ? `report-pro-capital-history-card is-${type}` : ''}`.trim()}
        tabIndex={0}
        data-tooltip={isDemoClient ? undefined : fallbackTooltip}
        aria-label={isDemoClient ? t('{etiqueta}: {importe}. Ver desglose de movimientos.', { etiqueta: label, importe: formatCurrency(total) }) : undefined}
        onMouseEnter={isDemoClient ? (event) => showViewportTooltip(event.currentTarget, tooltipContent, { tone: 'light', preferredPlacement: 'top', maxWidth: 360 }) : undefined}
        onMouseLeave={isDemoClient ? (event) => hideViewportTooltip(event.currentTarget) : undefined}
        onFocus={isDemoClient ? (event) => showViewportTooltip(event.currentTarget, tooltipContent, { tone: 'light', preferredPlacement: 'top', maxWidth: 360 }) : undefined}
        onBlur={isDemoClient ? (event) => hideViewportTooltip(event.currentTarget) : undefined}
        onPointerDown={isDemoClient ? (event) => showViewportTooltip(event.currentTarget, tooltipContent, { tone: 'light', preferredPlacement: 'bottom', maxWidth: 360 }) : undefined}
      >
        <span>{label}</span>
        <strong>{formatCurrency(total)}</strong>
      </div>
    );
  };
  const pendingBalanceTooltipContent = pendingMovementRows.length > 0 ? (
    <div className="report-pro-pending-balance-tooltip-content">
      <div><span>{t('Saldo del cierre publicado (')}{latestPublishedCloseLabel})</span><b>{formatCurrency(report.saldo)}</b></div>
      {pendingMovementRows.map((movement) => (
        <div key={`balance-${movement.iso}-${movement.type}-${movement.amount}`}>
          <span>{movement.type === 'increment' ? t('Aportación') : t('Retirada')} {getShortDateLabel(movement.iso)}</span>
          <b className={movement.type === 'increment' ? 'positive' : 'negative'}>
            {movement.type === 'increment' ? '+' : '-'}{formatCurrency(movement.amount)}
          </b>
        </div>
      ))}
      <div className="is-total"><span>{t('Saldo visible')}</span><b>{formatCurrency(visibleBalance)}</b></div>
      <p>{t('La rentabilidad se actualizará con la próxima publicación.')}</p>
    </div>
  ) : null;
  const returnExampleTooltipContent = isDemoClosingLayout ? (
    <div className="report-pro-note-tooltip-content">
      <strong>{t('TWR · ¿Lo ha hecho bien la gestión?')}</strong>
      <p>{t('Ejemplo: si la cartera gana un 10 % en un año, el TWR es +10 %, tanto si tenías 10.000 € como si añadiste 20.000 € a mitad de año.')}</p>
      <strong>{t('Rentabilidad total · ¿Cuánto has ganado tú?')}</strong>
      <p>{t('Ejemplo: has aportado 30.000 € en total y has ganado 1.000 €: +3,33 %. Si después retiras dinero, se sigue calculando sobre los 30.000 € que aportaste.')}</p>
    </div>
  ) : (
    <div className="report-pro-note-tooltip-content">
      <strong>{t('TWR:')}</strong>
      <p>{t('Mide la rentabilidad de la inversión sin contar aportaciones ni retiradas.')}</p>
      <p>{t('Ejemplo: inviertes 10.000 EUR y sube a 11.000 EUR. El TWR es +10 %. Si después añades 20.000 EUR más, el TWR sigue siendo +10 %.')}</p>
      <strong>{t('Rentabilidad total:')}</strong>
      <p>{t('Mide cuánto has ganado sobre todo el dinero aportado.')}</p>
      <p>{t('En ese ejemplo, si has aportado 30.000 EUR y ahora tienes 31.000 EUR, la rentabilidad total es +3,33 %.')}</p>
    </div>
  );
  const detailExpansionKey = (source: 'benefits' | 'monthly', monthKey: string) => `${source}:${monthKey}`;
  const gentlyRevealDetail = (element: HTMLElement) => {
    if (detailScrollAnimationRef.current !== null) {
      window.cancelAnimationFrame(detailScrollAnimationRef.current);
    }
    detailScrollAnimationRef.current = null;

    const animateScroll = (start: number, target: number, update: (value: number) => void) => {
      if (Math.abs(target - start) < 2) return;
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        update(target);
        return;
      }
      const startedAt = performance.now();
      const duration = 700;
      const animate = (now: number) => {
        const progress = Math.min(1, (now - startedAt) / duration);
        const eased = progress < 0.5
          ? 4 * progress * progress * progress
          : 1 - Math.pow(-2 * progress + 2, 3) / 2;
        update(start + (target - start) * eased);
        if (progress < 1) {
          detailScrollAnimationRef.current = window.requestAnimationFrame(animate);
        } else {
          detailScrollAnimationRef.current = null;
        }
      };
      detailScrollAnimationRef.current = window.requestAnimationFrame(animate);
    };

    const scrollContainer = element.closest<HTMLElement>('.table-scroll');
    if (scrollContainer && scrollContainer.scrollHeight > scrollContainer.clientHeight + 1) {
      const margin = 12;
      const containerRect = scrollContainer.getBoundingClientRect();
      const headerHeight = scrollContainer.querySelector('thead')?.getBoundingClientRect().height ?? 0;
      const visibleTop = containerRect.top + headerHeight + margin;
      const visibleBottom = containerRect.bottom - margin;
      const detailRect = element.getBoundingClientRect();
      const availableHeight = Math.max(0, visibleBottom - visibleTop);
      const delta = detailRect.height > availableHeight
        ? detailRect.top - visibleTop
        : detailRect.bottom > visibleBottom
          ? detailRect.bottom - visibleBottom
          : detailRect.top < visibleTop
            ? detailRect.top - visibleTop
            : 0;
      // Con el tamaño de letra ampliado (zoom) las medidas en pantalla son mayores que las de desplazamiento.
      const scale = scrollContainer.offsetHeight > 0 ? containerRect.height / scrollContainer.offsetHeight : 1;
      const maxScrollTop = Math.max(0, scrollContainer.scrollHeight - scrollContainer.clientHeight);
      const targetScrollTop = Math.max(0, Math.min(maxScrollTop, scrollContainer.scrollTop + delta / (scale || 1)));
      animateScroll(scrollContainer.scrollTop, targetScrollTop, (value) => {
        scrollContainer.scrollTop = value;
      });
      return;
    }

    const margin = 20;
    const detailRect = element.getBoundingClientRect();
    const viewportBottom = window.innerHeight - margin;
    const delta = detailRect.bottom > viewportBottom
      ? detailRect.bottom - viewportBottom
      : detailRect.top < margin
        ? detailRect.top - margin
        : 0;
    animateScroll(window.scrollY, Math.max(0, window.scrollY + delta), (value) => {
      window.scrollTo(0, value);
    });
  };
  const toggleMonthlyBreakdown = (monthKey: string, source: 'benefits' | 'monthly') => {
    if (detailScrollAnimationRef.current !== null) {
      window.cancelAnimationFrame(detailScrollAnimationRef.current);
      detailScrollAnimationRef.current = null;
    }
    const expansionKey = detailExpansionKey(source, monthKey);
    const willExpand = !expandedContributionMonths[expansionKey];
    setExpandedContributionMonths((prev) => ({ ...prev, [expansionKey]: willExpand }));
    if (analyticsEnabled && onAnalyticsEvent) {
      onAnalyticsEvent({
        type: willExpand ? 'detail_expand' : 'detail_collapse',
        label: monthKey,
        metadata: { source }
      });
    }
    if (!willExpand) return;

    window.setTimeout(() => {
      const detail = document.getElementById(`report-month-detail-${source}-${monthKey}`);
      if (detail) gentlyRevealDetail(detail);
    }, 120);
  };
  const renderMonthlyDetailButton = (
    monthKey: string,
    monthLabel: string,
    source: 'benefits' | 'monthly'
  ) => {
    const expanded = !!expandedContributionMonths[detailExpansionKey(source, monthKey)];
    return (
      <button
        type="button"
        className="report-pro-detail-button"
        aria-expanded={expanded}
        aria-label={expanded ? t('Ocultar detalle de {mes}', { mes: formatMonth(monthLabel, lang) }) : t('Ver detalle de {mes}', { mes: formatMonth(monthLabel, lang) })}
        title={expanded ? t('Ocultar el desglose de rentabilidad y beneficio') : t('Ver el desglose de rentabilidad y beneficio')}
        onClick={() => toggleMonthlyBreakdown(monthKey, source)}
      >
        <span className="report-pro-detail-button-icon" aria-hidden="true">{expanded ? '-' : '+'}</span>
        <span>{expanded ? t('Ocultar detalle') : t('Ver detalle')}</span>
      </button>
    );
  };
  const renderWithdrawalDistribution = (
    openingCapital: number,
    retainedCapital: number,
    retainedProfit: number,
    retainedReturnPct: number,
    contributions: NonNullable<ReportData['contributionBreakdowns']>[number]['contributions'],
    withdrawals: NonNullable<NonNullable<ReportData['contributionBreakdowns']>[number]['withdrawals']>,
    totalProfit: number
  ) => (
    <div className="report-pro-withdrawal-story">
      <strong className="report-pro-withdrawal-story-opening">
        {t('Saldo al inicio del mes:')} {formatCurrency(openingCapital)}
      </strong>
      <p>{t('Este saldo se distribuye de la siguiente manera:')}</p>
      <ul>
        <li>
          <strong>{formatCurrency(retainedCapital)}</strong> {t('continuaron invertidos hasta final de mes, obtuvieron un')} <strong>{formatSignedPercent(retainedReturnPct)}</strong> {t('y generaron')} <strong>{formatCurrency(retainedProfit)}</strong>.
        </li>
        {withdrawals.map((withdrawal) => (
          <li key={`story-withdrawal-${withdrawal.iso}-${withdrawal.amount}`}>
            <strong>{formatCurrency(withdrawal.amount)}</strong> {t('estuvieron invertidos hasta su retirada el')} <strong>{getShortDateLabel(withdrawal.iso)}</strong>{t(', obtuvieron un')} <strong>{formatSignedPercent((withdrawal.returnPct ?? 0) * 100)}</strong> {t('y generaron')} <strong>{formatCurrency(withdrawal.profit)}</strong>.
          </li>
        ))}
        {contributions.map((contribution) => (
          <li key={`story-contribution-${contribution.iso}-${contribution.amount}`}>
            {t('La aportación de')} <strong>{formatCurrency(contribution.amount)}</strong> {t('del')} <strong>{getShortDateLabel(contribution.iso)}</strong> {t('obtuvo un')} <strong>{formatSignedPercent(contribution.returnPct * 100)}</strong> {t('y generó')} <strong>{formatCurrency(contribution.profit)}</strong>.
          </li>
        ))}
      </ul>
      <div className="report-pro-withdrawal-story-total">
        <span>{t('Beneficio total del mes')}</span>
        <strong>{formatCurrency(totalProfit)}</strong>
      </div>
    </div>
  );
  // Cifras del detalle de un mes. Es la unica cuenta del detalle: la usan la pantalla actual y los diseños de demo1.
  const getMonthBreakdownDetail = (
    month: (typeof monthlyWithData)[number],
    breakdown: NonNullable<ReportData['contributionBreakdowns']>[number]
  ) => {
    const monthKey = reportMonthToKey(month.month);
    const visibleInitialPct = getVisibleMonthReturnPct(monthKey, breakdown.initialReturnPct * 100);
    const visibleInitialProfit = breakdown.initialCapital * (visibleInitialPct / 100);
    const withdrawals = breakdown.withdrawals ?? [];
    const openingCapital = breakdown.openingCapital ?? breakdown.initialCapital;
    const totalContributions = breakdown.contributions.reduce((sum, contribution) => sum + contribution.amount, 0);
    const totalWithdrawals = withdrawals.reduce((sum, withdrawal) => sum + withdrawal.amount, 0);
    const explainedTotalProfit =
      visibleInitialProfit +
      breakdown.contributions.reduce((sum, contribution) => sum + contribution.profit, 0) +
      withdrawals.reduce((sum, withdrawal) => sum + withdrawal.profit, 0);
    return { visibleInitialPct, visibleInitialProfit, withdrawals, openingCapital, totalContributions, totalWithdrawals, explainedTotalProfit };
  };
  const renderMonthlyBreakdownRow = (
    month: (typeof monthlyWithData)[number],
    breakdown: NonNullable<ReportData['contributionBreakdowns']>[number],
    colSpan: number,
    source: 'benefits' | 'monthly'
  ) => {
    const monthKey = reportMonthToKey(month.month);
    if (!expandedContributionMonths[detailExpansionKey(source, monthKey)]) return null;

    const {
      visibleInitialPct,
      visibleInitialProfit,
      withdrawals,
      openingCapital,
      totalContributions,
      totalWithdrawals,
      explainedTotalProfit
    } = getMonthBreakdownDetail(month, breakdown);

    return (
      <tr id={`report-month-detail-${source}-${monthKey}`} className="report-pro-expanded-row">
        <td colSpan={colSpan}>
          <div className="report-pro-inline-breakdown">
            <div className="report-pro-inline-title">
              <strong>{t('Detalle de rentabilidad del mes -')} {formatMonth(month.month, lang)}</strong>
            </div>
            {totalWithdrawals > 0
              ? renderWithdrawalDistribution(
                  openingCapital,
                  breakdown.initialCapital,
                  visibleInitialProfit,
                  visibleInitialPct,
                  breakdown.contributions,
                  withdrawals,
                  explainedTotalProfit
                )
              : (
                <div className="report-pro-flow-summary">
                  <div><span>{t('Saldo al inicio del mes')}</span><strong>{formatCurrency(openingCapital)}</strong></div>
                  {totalContributions > 0 ? <div><span>{t('Aportaciones del mes')}</span><strong>+{formatCurrency(totalContributions)}</strong></div> : null}
                  <div className="is-final"><span>{t('Saldo al cierre del mes')}</span><strong>{formatCurrency(month.endBalance ?? 0)}</strong></div>
                </div>
              )}
            <table>
              <thead>
                <tr>
                  <th>{t('Concepto')}</th>
                  <th className="text-right">{t('Importe')}</th>
                  <th className="text-right">{t('Rentabilidad aplicada')}</th>
                  <th className="text-right">{t('Beneficio generado')}</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>{withdrawals.length > 0 ? t('Capital mantenido hasta final de mes') : t('Posición inicial del mes')}</td>
                  <td className="text-right">{formatCurrency(breakdown.initialCapital)}</td>
                  <td className={`text-right ${visibleInitialPct >= 0 ? 'positive' : 'negative'}`}>
                    {formatPercentValue(visibleInitialPct)}
                  </td>
                  <td className={`text-right ${visibleInitialProfit >= 0 ? 'positive' : 'negative'}`}>
                    {formatCurrency(visibleInitialProfit)}
                  </td>
                </tr>
                {breakdown.contributions.map((contribution) => (
                  <tr key={`${monthKey}-${contribution.iso}-${contribution.amount}`}>
                    <td>{t('Aportación incorporada el')} {getShortDateLabel(contribution.iso)}</td>
                    <td className="text-right">{formatCurrency(contribution.amount)}</td>
                    <td className={`text-right ${contribution.returnPct >= 0 ? 'positive' : 'negative'}`}>
                      {formatPercentValue((contribution.returnPct * 100))}
                    </td>
                    <td className={`text-right ${contribution.profit >= 0 ? 'positive' : 'negative'}`}>
                      {formatCurrency(contribution.profit)}
                    </td>
                  </tr>
                ))}
                {withdrawals.map((withdrawal) => (
                  <tr key={`${monthKey}-${withdrawal.iso}-${withdrawal.amount}-withdrawal`}>
                    <td>{t('Capital retirado el')} {getShortDateLabel(withdrawal.iso)}</td>
                    <td className="text-right">{formatCurrency(withdrawal.amount)}</td>
                    <td className={`text-right ${(withdrawal.returnPct ?? 0) >= 0 ? 'positive' : 'negative'}`}>
                      {withdrawal.returnPct === undefined ? '—' : `${formatPercentValue((withdrawal.returnPct * 100))}`}
                    </td>
                    <td className={`text-right ${withdrawal.profit >= 0 ? 'positive' : 'negative'}`}>
                      {formatCurrency(withdrawal.profit)}
                    </td>
                  </tr>
                ))}
                <tr className="report-pro-breakdown-total">
                  <td>{t('Beneficio total del mes')}</td>
                  <td className="text-right">—</td>
                  <td className="text-right">—</td>
                  <td className={`text-right ${explainedTotalProfit >= 0 ? 'positive' : 'negative'}`}>
                    {formatCurrency(explainedTotalProfit)}
                  </td>
                </tr>
              </tbody>
            </table>
            <div className="report-pro-balance-formula">
              <span>{t('Comprobación del saldo final')}</span>
              <strong>
                {formatCurrency(openingCapital)}
                {totalContributions > 0 ? ` + ${formatCurrency(totalContributions)}` : ''}
                {totalWithdrawals > 0 ? ` - ${formatCurrency(totalWithdrawals)}` : ''}
                {` ${formatSignedCurrency(explainedTotalProfit)} = ${formatCurrency(month.endBalance ?? 0)}`}
              </strong>
            </div>
          </div>
        </td>
      </tr>
    );
  };

  async function buildModernReportPdf() {
    const currentReport = report;
    if (!currentReport) throw new Error(t('No hay un informe disponible para generar el PDF.'));
    const isDemoPdf = currentReport.clientId === DEMO_CLIENT_ID;
    const { jsPDF } = await import('jspdf');
    const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = isDemoPdf ? 40 : 34;
    const contentWidth = pageWidth - margin * 2;
    let y = margin;

    const colors = {
      ink: [7, 27, 43] as const,
      muted: [83, 102, 124] as const,
      teal: [15, 109, 122] as const,
      blue: [14, 165, 233] as const,
      soft: [244, 249, 252] as const,
      border: [213, 226, 235] as const,
      green: [15, 109, 122] as const,
      red: [220, 38, 38] as const,
      white: [255, 255, 255] as const
    };

    const setText = (color: readonly [number, number, number]) => doc.setTextColor(color[0], color[1], color[2]);
    const setFill = (color: readonly [number, number, number]) => doc.setFillColor(color[0], color[1], color[2]);
    const setDraw = (color: readonly [number, number, number]) => doc.setDrawColor(color[0], color[1], color[2]);
    const money = (value: number) => formatCurrency(Number.isFinite(value) ? value : 0);
    const money0 = (value: number) => `${Math.round(Number.isFinite(value) ? value : 0).toLocaleString(NUMBER_LOCALE, withGrouping())} \u20ac`;
    const pct = (value: number) => `${formatPercentValue((Number.isFinite(value) ? value : 0))}`;
    const selectedMonthLabel = selectedPeriodLabel;

    const addPage = () => {
      doc.addPage();
      y = margin;
      if (isDemoPdf) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8);
        setText(colors.muted);
        doc.text('PORTFOLIO MANAGER', margin, y);
        doc.setFont('helvetica', 'normal');
        doc.text(`${currentReport.clientCode} · ${selectedMonthLabel}`, pageWidth - margin, y, { align: 'right' });
        setDraw(colors.border);
        doc.setLineWidth(0.6);
        doc.line(margin, y + 9, pageWidth - margin, y + 9);
        y += 30;
      }
    };

    const ensure = (needed: number) => {
      if (y + needed > pageHeight - margin) {
        addPage();
        return true;
      }
      return false;
    };

    const sectionTitle = (title: string, subtitle?: string, keepWith = 0) => {
      const titleHeight = isDemoPdf ? (subtitle ? 54 : 36) : (subtitle ? 44 : 28);
      ensure(titleHeight + keepWith + (isDemoPdf ? 12 : 0));
      if (isDemoPdf && y > margin + 32) {
        y += 10;
        setDraw(colors.border);
        doc.setLineWidth(0.7);
        doc.line(margin, y, pageWidth - margin, y);
        y += 20;
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(isDemoPdf ? 17 : 15);
      setText(colors.ink);
      doc.text(title, margin, y);
      if (subtitle) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(isDemoPdf ? 10 : 9);
        setText(colors.muted);
        doc.text(subtitle, margin, y + (isDemoPdf ? 19 : 16));
        y += isDemoPdf ? 46 : 36;
      } else {
        y += isDemoPdf ? 31 : 24;
      }
    };

    const card = (x: number, cy: number, w: number, h: number, label: string, value: string, positive?: boolean) => {
      setFill(colors.white);
      setDraw(colors.border);
      doc.roundedRect(x, cy, w, h, 12, 12, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      setText(colors.muted);
      doc.text(label.toUpperCase(), x + 14, cy + 18);
      doc.setFontSize(17);
      setText(positive === undefined ? colors.ink : positive ? colors.green : colors.red);
      doc.text(value, x + 14, cy + 44);
    };

    const drawLineChart = (data: typeof effectivePatrimonioData, x: number, cy: number, w: number, h: number) => {
      setFill(colors.soft);
      setDraw(colors.border);
      doc.roundedRect(x, cy, w, h, 12, 12, 'FD');
      const values = data.map((item) => item.balance ?? 0).filter((value) => value > 0);
      if (values.length === 0) return;
      const maxValue = Math.max(...values);
      const maxAxis = buildNiceAxis([0, maxValue]).max;
      const minAxis = 0;
      const axisSpan = Math.max(1, maxAxis - minAxis);
      const left = x + 70;
      const right = x + w - 22;
      const top = cy + 22;
      const bottom = cy + h - 46;
      const plotW = right - left;
      const plotH = bottom - top;
      const chartPoints = data.map((item, idx) => {
        const value = item.balance ?? 0;
        return {
          x: data.length <= 1 ? left + plotW / 2 : left + (idx / (data.length - 1)) * plotW,
          y: top + (1 - (value - minAxis) / axisSpan) * plotH,
          value,
          label: item.month
        };
      });

      setDraw([221, 231, 238]);
      doc.setLineWidth(0.5);
      for (let i = 0; i <= 4; i += 1) {
        const gy = top + (i / 4) * plotH;
        doc.line(left, gy, right, gy);
        const tick = maxAxis - (i / 4) * axisSpan;
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7);
        setText(colors.muted);
        doc.text(money0(tick), x + 10, gy + 2);
      }

      setDraw(colors.teal);
      doc.setLineWidth(2);
      for (let i = 0; i < chartPoints.length - 1; i += 1) {
        doc.line(chartPoints[i].x, chartPoints[i].y, chartPoints[i + 1].x, chartPoints[i + 1].y);
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      const compactMonthLabels = chartPoints.map((point) => getCompactMonthLabel(point.label, lang));
      const widestMonthLabel = Math.max(...compactMonthLabels.map((label) => doc.getTextWidth(label)), 1);
      const maxVisibleMonthLabels = Math.max(2, Math.floor(plotW / (widestMonthLabel + 8)));
      const visibleMonthLabelCount = Math.min(chartPoints.length, maxVisibleMonthLabels);
      const visibleMonthLabelIndexes = new Set<number>();
      if (visibleMonthLabelCount === 1) {
        visibleMonthLabelIndexes.add(0);
      } else {
        for (let labelIndex = 0; labelIndex < visibleMonthLabelCount; labelIndex += 1) {
          visibleMonthLabelIndexes.add(
            Math.round((labelIndex * (chartPoints.length - 1)) / (visibleMonthLabelCount - 1))
          );
        }
      }
      chartPoints.forEach((point, idx) => {
        setFill(colors.ink);
        doc.circle(point.x, point.y, 3, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.4);
        setText(colors.ink);
        const valueLabelY = idx % 2 === 0 ? point.y - 7 : point.y + 12;
        doc.text(money0(point.value), point.x, valueLabelY, { align: 'center' });
        if (visibleMonthLabelIndexes.has(idx)) {
          doc.setFontSize(7);
          setText(colors.ink);
          doc.text(compactMonthLabels[idx], point.x, bottom + 20, { align: 'center' });
        }
      });
    };

    const drawReturnBars = (data: typeof effectiveMonthlyWithData, x: number, cy: number, w: number, h: number) => {
      setFill(colors.soft);
      setDraw(colors.border);
      doc.roundedRect(x, cy, w, h, 12, 12, 'FD');
      if (data.length === 0) return;
      const left = x + 42;
      const right = x + w - 16;
      const top = cy + 20;
      const bottom = cy + h - 34;
      const plotW = right - left;
      const plotH = bottom - top;
      const maxAbs = Math.max(1, ...data.map((month) => Math.abs(getDisplayedMonthReturnPct(month))));
      setDraw([221, 231, 238]);
      doc.line(left, bottom, right, bottom);
      const gap = 5;
      const barW = Math.max(8, (plotW - gap * (data.length - 1)) / Math.max(1, data.length));
      data.forEach((month, idx) => {
        const value = getDisplayedMonthReturnPct(month);
        const barH = Math.max(3, (Math.abs(value) / maxAbs) * (plotH - 8));
        const bx = left + idx * (barW + gap);
        const by = value >= 0 ? bottom - barH : bottom;
        setFill(value >= 0 ? colors.teal : colors.red);
        doc.roundedRect(bx, by, barW, barH, 3, 3, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7);
        setText(value >= 0 ? colors.green : colors.red);
        const pctY = value >= 0 ? Math.max(top + 8, by - 5) : Math.min(bottom + 13, by + barH + 10);
        doc.text(pct(value), bx + barW / 2, pctY, { align: 'center' });
        if (data.length <= 10 || idx % Math.ceil(data.length / 10) === 0 || idx === data.length - 1) {
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(7);
          setText(colors.ink);
          doc.text(month.month, bx + barW / 2, bottom + 15, { align: 'center' });
        }
      });
    };

    const tableRow = (columns: string[], widths: number[], rowY: number, opts: { header?: boolean; positiveIndex?: number; positiveValue?: number } = {}) => {
      const tableInset = isDemoPdf ? 12 : 10;
      const availableWidth = contentWidth - tableInset * 2;
      const suppliedWidth = widths.reduce((sum, width) => sum + width, 0) || 1;
      const fittedWidths = widths.map((width) => (width / suppliedWidth) * availableWidth);
      if (opts.header) {
        setFill(colors.teal);
        doc.roundedRect(margin, rowY - 13, contentWidth, 22, 5, 5, 'F');
        setText(colors.white);
        doc.setFont('helvetica', 'bold');
      } else {
        setText(colors.ink);
        doc.setFont('helvetica', 'normal');
      }
      doc.setFontSize(opts.header ? (isDemoPdf ? 8.5 : 8) : (isDemoPdf ? 9 : 8.5));
      let tx = margin + tableInset;
      columns.forEach((column, idx) => {
        if (!opts.header && opts.positiveIndex === idx && opts.positiveValue !== undefined) {
          setText(opts.positiveValue >= 0 ? colors.green : colors.red);
        } else {
          setText(opts.header ? colors.white : colors.ink);
        }
        const align = idx === 0 ? 'left' : 'right';
        const cellWidth = fittedWidths[idx] ?? 0;
        doc.text(column, align === 'left' ? tx : tx + cellWidth, rowY, { align });
        tx += cellWidth;
      });
    };

    // Cover / header
    const coverHeight = isDemoPdf ? 66 : 88;
    setFill(colors.ink);
    doc.roundedRect(margin, y, contentWidth, coverHeight, 16, 16, 'F');
    setFill(colors.blue);
    doc.roundedRect(margin, y, 8, coverHeight, 4, 4, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(isDemoPdf ? 20 : 23);
    setText(colors.white);
    doc.text('Investment Report', margin + 26, y + (isDemoPdf ? 27 : 34));
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(isDemoPdf ? 9 : 10);
    doc.text(`${currentReport.clientCode} - ${selectedMonthLabel}`, margin + 28, y + (isDemoPdf ? 47 : 57));
    doc.text(t('Emitido: {fecha}', { fecha: new Date().toLocaleDateString('es-ES') }), pageWidth - margin - 145, y + (isDemoPdf ? 27 : 34));
    y += isDemoPdf ? 82 : 110;

    const cardW = (contentWidth - 30) / 3;
    const primaryCardHeight = isDemoPdf ? 56 : 68;
    const secondaryCardHeight = isDemoPdf ? 54 : 62;
    card(margin, y, cardW, primaryCardHeight, t('Valor final del periodo'), money(periodEndBalance), periodEndBalance >= 0);
    card(margin + cardW + 15, y, cardW, primaryCardHeight, t('Beneficio del periodo'), money(periodProfit), periodProfit >= 0);
    card(margin + (cardW + 15) * 2, y, cardW, primaryCardHeight, t('Rentabilidad periodo'), pct(periodReturnPct * 100), periodReturnPct >= 0);
    y += isDemoPdf ? 66 : 82;
    card(margin, y, cardW, secondaryCardHeight, t('Capital aportado del periodo'), money(periodIncrements), true);
    card(margin + cardW + 15, y, cardW, secondaryCardHeight, t('Capital retirado del periodo'), money(periodDecrements), periodDecrements <= 0);
    card(margin + (cardW + 15) * 2, y, cardW, secondaryCardHeight, t('Capital neto del periodo'), money(periodIncrements - periodDecrements), periodIncrements - periodDecrements >= 0);
    y += isDemoPdf ? 72 : 86;

    sectionTitle(t('Evolución patrimonio'), t('Saldo al cierre de cada mes del periodo seleccionado.'), isDemoPdf ? 210 : 205);
    drawLineChart(effectivePatrimonioData, margin, y, contentWidth, isDemoPdf ? 205 : 190);
    y += isDemoPdf ? 226 : 216;

    sectionTitle(t('Rentabilidad mensual'), t('TWR mensual según los meses visibles en pantalla.'), 165);
    drawReturnBars(effectiveMonthlyWithData, margin, y, contentWidth, 150);
    y += isDemoPdf ? 192 : 178;

    sectionTitle(t('Tabla mensual'), t('Beneficio, rentabilidad y saldo por mes.'), 48);
    const widths = [24, 25, 22, 29];
    tableRow([t('Fecha'), t('Beneficio'), t('Rentabilidad'), t('Saldo')], widths, y, { header: true });
    const monthlyRowHeight = isDemoPdf ? 24 : 20;
    y += isDemoPdf ? 28 : 24;
    effectiveMonthlyWithData.forEach((month, idx) => {
      const addedPage = ensure(monthlyRowHeight + 2);
      if (addedPage && isDemoPdf) {
        tableRow([t('Fecha'), t('Beneficio'), t('Rentabilidad'), t('Saldo')], widths, y, { header: true });
        y += 28;
      }
      if (idx % 2 === 0) {
        setFill([248, 251, 253]);
        doc.rect(margin, y - 13, contentWidth, monthlyRowHeight, 'F');
      }
      tableRow(
        [formatMonth(month.month, lang), money(month.profit ?? 0), pct(getDisplayedMonthReturnPct(month)), money(month.endBalance ?? 0)],
        widths,
        y,
        { positiveIndex: 1, positiveValue: month.profit ?? 0 }
      );
      y += monthlyRowHeight;
    });

    const selectedBreakdowns = tableContributionBreakdowns.filter((item) => {
      const key = reportMonthToKey(item.month);
      return key >= rangeStart && key <= rangeEnd;
    });
    if (selectedBreakdowns.length > 0) {
      y += isDemoPdf ? 24 : 12;
      sectionTitle(t('Detalle de meses con movimientos'), t('Rentabilidad aplicada a cada tramo de capital dentro del periodo.'), 80);
      selectedBreakdowns.forEach((breakdown) => {
        const withdrawals = breakdown.withdrawals ?? [];
        ensure(74 + (breakdown.contributions.length + withdrawals.length) * 18);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10);
        setText(colors.ink);
        doc.text(formatChartMonth(breakdown.month, lang), margin, y);
        y += 18;
        tableRow([t('Concepto'), t('Importe'), t('Rentabilidad'), t('Beneficio')], widths, y, { header: true });
        y += 22;
        const visiblePct = getVisibleMonthReturnPct(reportMonthToKey(breakdown.month), breakdown.initialReturnPct * 100);
        const initialProfit = breakdown.initialCapital * (visiblePct / 100);
        tableRow([withdrawals.length > 0 ? t('Posición mantenida todo el mes') : t('Posición inicial del mes'), money(breakdown.initialCapital), pct(visiblePct), money(initialProfit)], widths, y, {
          positiveIndex: 3,
          positiveValue: initialProfit
        });
        y += 18;
        breakdown.contributions.forEach((contribution) => {
          tableRow(
            [t('Aportación {fecha}', { fecha: getShortDateLabel(contribution.iso) }), money(contribution.amount), pct(contribution.returnPct * 100), money(contribution.profit)],
            widths,
            y,
            { positiveIndex: 3, positiveValue: contribution.profit }
          );
          y += 18;
        });
        withdrawals.forEach((withdrawal) => {
          tableRow(
            [t('Posición retirada {fecha}', { fecha: getShortDateLabel(withdrawal.iso) }), money(withdrawal.amount), withdrawal.returnPct === undefined ? '-' : pct(withdrawal.returnPct * 100), money(withdrawal.profit)],
            widths,
            y,
            { positiveIndex: 3, positiveValue: withdrawal.profit }
          );
          y += 18;
        });
        const total = initialProfit +
          breakdown.contributions.reduce((sum, contribution) => sum + contribution.profit, 0) +
          withdrawals.reduce((sum, withdrawal) => sum + withdrawal.profit, 0);
        tableRow([t('Beneficio explicado'), '-', '-', money(total)], widths, y, { positiveIndex: 3, positiveValue: total });
        y += isDemoPdf ? 34 : 24;
      });
    }

    if (periodMovements.length > 0) {
      sectionTitle(t('Capital aportado y retirado'), t('Capital aportado y capital retirado dentro del periodo seleccionado.'), 54);
      const movementWidths = [18, 22, 22, 38];
      tableRow([t('Fecha'), t('Aportación'), t('Retirada'), t('Capital neto del periodo')], movementWidths, y, { header: true });
      const movementRowHeight = isDemoPdf ? 24 : 20;
      y += isDemoPdf ? 28 : 24;
      let runningNet = 0;
      periodMovements.forEach((movement, idx) => {
        const addedPage = ensure(movementRowHeight + 2);
        if (addedPage && isDemoPdf) {
          tableRow([t('Fecha'), t('Aportación'), t('Retirada'), t('Capital neto del periodo')], movementWidths, y, { header: true });
          y += 28;
        }
        runningNet += movement.type === 'increment' ? movement.amount : -movement.amount;
        if (idx % 2 === 0) {
          setFill([248, 251, 253]);
          doc.rect(margin, y - 13, contentWidth, movementRowHeight, 'F');
        }
        tableRow(
          [
            getShortDateLabel(movement.iso),
            movement.type === 'increment' ? money(movement.amount) : '-',
            movement.type === 'decrement' ? money(movement.amount) : '-',
            money(runningNet)
          ],
          movementWidths,
          y,
          { positiveIndex: 3, positiveValue: runningNet }
        );
        y += movementRowHeight;
      });
    }

    if (isDemoPdf) {
      sectionTitle(t('Resumen del periodo'), t('Principales cifras del periodo seleccionado.'), 78);
      const summaryCardW = (contentWidth - 30) / 3;
      card(margin, y, summaryCardW, 68, t('Valor final'), money(periodEndBalance), periodEndBalance >= 0);
      card(margin + summaryCardW + 15, y, summaryCardW, 68, t('Beneficio'), money(periodProfit), periodProfit >= 0);
      card(margin + (summaryCardW + 15) * 2, y, summaryCardW, 68, t('Rentabilidad'), pct(periodReturnPct * 100), periodReturnPct >= 0);
      y += 82;

      const totalPages = doc.getNumberOfPages();
      for (let pageNumber = 1; pageNumber <= totalPages; pageNumber += 1) {
        doc.setPage(pageNumber);
        setDraw(colors.border);
        doc.setLineWidth(0.5);
        doc.line(margin, pageHeight - 25, pageWidth - margin, pageHeight - 25);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        setText(colors.muted);
        doc.text(t('Periodo: {periodo}', { periodo: selectedMonthLabel }), margin, pageHeight - 12);
        doc.text(t('Página {actual} de {total}', { actual: pageNumber, total: totalPages }), pageWidth - margin, pageHeight - 12, { align: 'right' });
      }
    }

    const filename = `informe-${currentReport.clientCode}-${rangeStart || 'todo'}-${rangeEnd || 'todo'}.pdf`;
    applyPdfWatermark(doc);
    return { blob: doc.output('blob'), filename };
  }

  async function handleDownloadModernReport() {
    const currentReport = report;
    if (!currentReport) return;
    const { blob, filename } = await buildModernReportPdf();
    const pdfUrl = URL.createObjectURL(blob);
    const downloadLink = document.createElement('a');
    downloadLink.href = pdfUrl;
    downloadLink.download = filename;
    downloadLink.style.display = 'none';
    document.body.appendChild(downloadLink);
    downloadLink.click();
    downloadLink.remove();
    window.setTimeout(() => URL.revokeObjectURL(pdfUrl), 30_000);
    onDownloaded?.({
      reportClientId: currentReport.clientId,
      reportLabel: currentReport.clientCode,
      periodStart: rangeStart || 'todo',
      periodEnd: rangeEnd || 'todo',
      filename,
      reportUpdatedAt: currentReport.createdAt
    });
  }

  const renderPatrimonyChart = (expanded: boolean) => {
    const chartData = expanded ? effectiveExpandedPatrimonioData : effectivePatrimonioData;
    const geometry = expanded ? expandedPatrimonyGeometry : patrimonyGeometry;
    const isScrollable = !expanded && chartData.length > 10;
    const plotWidth = geometry.width - geometry.left - geometry.right;
    const chartWidth = isScrollable
      ? isWideReportPage
        ? `calc(${(chartData.length / 10) * 100}% + 28px)`
        : `calc(${(chartData.length / 10) * (geometry.width / plotWidth) * 100}% + 22px)`
      : '100%';
    const showPointTooltip = (anchor: Element, point: PatrimonyTooltipState) => {
      showViewportTooltip(
        anchor,
        <div className="report-pro-chart-tooltip-content">
          <strong>{formatChartMonth(point.month, lang)}</strong>
          <span>{formatCurrency(point.value)}</span>
        </div>,
        { tone: 'dark', preferredPlacement: 'top', maxWidth: 220 }
      );
    };
    const getPointLabelLayout = (point: PatrimonyTooltipState & { x: number; y: number }, index: number) => {
      const label = formatCurrencyNoCents(point.value);
      const approxWidth = expanded
        ? Math.min(154, Math.max(86, label.length * 7.1))
        : isWideReportPage
          ? Math.min(98, Math.max(66, label.length * 5.8))
          : Math.min(110, Math.max(56, label.length * 5.4));
      const labelX = Math.max(geometry.left + approxWidth / 2, Math.min(point.x, geometry.width - geometry.right - approxWidth / 2));
      const isAbove = index % 2 === 0;
      const preferredY = point.y + (isAbove ? (expanded ? -24 : -22) : (expanded ? 30 : 26));
      const labelY = Math.max(geometry.top + (expanded ? 14 : 12), Math.min(preferredY, geometry.plotBottom - (expanded ? 14 : 12)));
      return { label, approxWidth, labelX, labelY, isAbove };
    };
    const gradientSuffix = expanded ? 'Expanded' : 'Shared';
    const chart = (
      <div
        ref={expanded ? undefined : patrimonyScrollRef}
        className={`report-pro-patrimony-scroll ${expanded ? 'is-expanded' : ''} ${isScrollable ? 'is-scrollable' : ''}${isWideReportPage ? ' is-wide-patrimony' : ''}`}
      >
        <div className="report-pro-patrimony-scroll-inner" style={{ width: chartWidth, minWidth: chartWidth }}>
          <div className={`report-pro-line-wrap ${expanded ? 'report-pro-line-wrap-expanded' : ''}`}>
          <div className="report-pro-plot-stage">
          <svg viewBox={`0 0 ${geometry.width} ${geometry.height}`} preserveAspectRatio="none" className={`report-pro-line-chart ${expanded ? 'report-pro-line-chart-expanded' : ''}${isWideReportPage ? ' report-pro-line-chart-wide' : ''}`}>
            <defs>
              <linearGradient id={`patrimonyArea${gradientSuffix}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={isWideReportPage ? 'rgba(11, 139, 143, 0.34)' : 'rgba(14,165,233,0.30)'} />
                <stop offset="100%" stopColor={isWideReportPage ? 'rgba(31, 179, 166, 0.025)' : 'rgba(14,165,233,0.03)'} />
              </linearGradient>
              {isWideReportPage ? (
                <linearGradient id={`patrimonyLine${gradientSuffix}`} x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor="#185b76" />
                  <stop offset="58%" stopColor="#087f86" />
                  <stop offset="100%" stopColor="#12a68f" />
                </linearGradient>
              ) : null}
            </defs>
            {isWideReportPage ? geometry.points.map((point, idx) => (
              <line
                key={`${point.month}-${idx}-vertical-guide`}
                className="report-pro-month-guide"
                x1={point.x}
                y1={geometry.top}
                x2={point.x}
                y2={geometry.plotBottom}
              />
            )) : null}
            {geometry.yTicks.map((tick, idx) => (
              <g key={`tick-${idx}`}>
                <line className="report-pro-grid-line" x1={geometry.left} y1={tick.y} x2={geometry.width - geometry.right} y2={tick.y} />
                {expanded ? (
                  <text className="report-pro-y-label report-pro-y-label-expanded" x={geometry.left - 10} y={tick.y + 4} textAnchor="end">
                    {formatAxisCurrency(tick.value)}
                  </text>
                ) : null}
              </g>
            ))}
            {geometry.areaPath && <path d={geometry.areaPath} className="report-pro-area" fill={`url(#patrimonyArea${gradientSuffix})`} />}
            {geometry.points.length > 1 && (
              <polyline
                className={`report-pro-line ${expanded ? 'report-pro-line-expanded' : ''}${isWideReportPage ? ' report-pro-line-wide' : ''}`}
                points={geometry.linePoints}
                style={isWideReportPage ? { stroke: `url(#patrimonyLine${gradientSuffix})` } : undefined}
              />
            )}
            {isWideReportPage ? geometry.points.map((point, idx) => {
              const layout = getPointLabelLayout(point, idx);
              return (
                <line
                  key={`${point.month}-${idx}-label-guide`}
                  className={`report-pro-label-guide ${idx % 2 === 0 ? 'is-even' : 'is-odd'}`}
                  x1={point.x}
                  y1={point.y + (layout.isAbove ? -7 : 7)}
                  x2={layout.labelX}
                  y2={layout.labelY + (layout.isAbove ? 11 : -14)}
                />
              );
            }) : null}
            {geometry.points.map((pt, idx) => (
                <g key={`${pt.month}-${idx}`} className={idx % 2 === 0 ? 'is-even' : 'is-odd'}>
                {isWideReportPage && idx === geometry.points.length - 1 ? (
                  <circle cx={pt.x} cy={pt.y} r={expanded ? '13' : '10'} className="report-pro-dot-halo" pointerEvents="none" />
                ) : null}
                <circle cx={pt.x} cy={pt.y} r={expanded ? '6.2' : isWideReportPage ? '5.2' : '4.2'} className={`report-pro-dot ${expanded ? 'report-pro-dot-expanded' : ''}`} pointerEvents="none" />
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={expanded ? '28' : '18'}
                  className="report-pro-dot-hit"
                  fill="transparent"
                  pointerEvents="all"
                  tabIndex={0}
                  role="img"
                  aria-label={`${formatChartMonth(pt.month, lang)}: ${formatCurrency(pt.value)}`}
                  onMouseEnter={(event) => {
                    showPointTooltip(event.currentTarget, pt);
                    trackChartPoint('balance', pt.month, pt.value);
                  }}
                  onMouseLeave={(event) => {
                    hideViewportTooltip(event.currentTarget);
                  }}
                  onFocus={(event) => {
                    showPointTooltip(event.currentTarget, pt);
                    trackChartPoint('balance', pt.month, pt.value);
                  }}
                  onBlur={(event) => {
                    hideViewportTooltip(event.currentTarget);
                  }}
                  onPointerDown={(event) => {
                    showPointTooltip(event.currentTarget, pt);
                    trackChartPoint('balance', pt.month, pt.value);
                  }}
                />
              </g>
            ))}
            {geometry.points.map((pt, idx) => {
              const { label, approxWidth, labelX, labelY } = getPointLabelLayout(pt, idx);
              const isLatest = isWideReportPage && idx === geometry.points.length - 1;
              return (
                <g key={`${pt.month}-${idx}-label`} className={`report-pro-point-label ${expanded ? 'report-pro-point-label-expanded' : ''} ${idx % 2 === 0 ? 'is-even' : 'is-odd'}${isLatest ? ' is-latest' : ''}`} pointerEvents="none">
                  <rect x={labelX - approxWidth / 2} y={labelY - (expanded ? 18 : 14)} width={approxWidth} height={expanded ? '26' : '20'} rx={expanded ? '9' : '7'} />
                  <text x={labelX} y={labelY} textAnchor="middle">{label}</text>
                </g>
              );
            })}
          </svg>
          </div>
          <div
            className={`report-pro-month-row ${expanded ? 'report-pro-month-row-expanded' : ''}`}
            style={{
              marginLeft: `${(geometry.left / geometry.width) * 100}%`,
              width: `${((geometry.width - geometry.left - geometry.right) / geometry.width) * 100}%`,
              gridTemplateColumns: `repeat(${Math.max(1, geometry.points.length)}, minmax(0, 1fr))`
            }}
          >
            {geometry.points.map((pt) => (
              <span key={pt.month}>{getCompactMonthLabel(pt.month, lang)}</span>
            ))}
          </div>
        </div>
        </div>
      </div>
    );
    if (expanded) return chart;
    return (
      <div className={`report-pro-patrimony-chart-shell${isWideReportPage ? ' is-wide' : ''}`}>
        <div className="report-pro-patrimony-frame">
          <div className="report-pro-fixed-y-axis" aria-hidden="true">
            {isWideReportPage ? (
              <div className="report-pro-wide-axis-scale">
                {geometry.yTicks.map((tick, idx) => (
                  <span key={`fixed-tick-${idx}`} style={{ top: `${(tick.y / geometry.height) * 100}%` }}>
                    {formatAxisCurrency(tick.value)}
                  </span>
                ))}
              </div>
            ) : (
              <svg viewBox={`0 0 88 ${geometry.height}`} preserveAspectRatio="none" className="report-pro-fixed-y-axis-chart">
                {geometry.yTicks.map((tick, idx) => (
                  <text key={`fixed-tick-${idx}`} className="report-pro-y-label" x="80" y={tick.y + 4} textAnchor="end">
                    {formatAxisCurrency(tick.value)}
                  </text>
                ))}
              </svg>
            )}
          </div>
          {chart}
        </div>
        {isWideReportPage && isScrollable ? (
          <div className="report-pro-patrimony-scroll-hint" aria-hidden="true">
            <span>{t('Vista inicial: meses recientes')}</span>
            <span>{t('Desliza para consultar meses anteriores')}</span>
          </div>
        ) : null}
      </div>
    );
  };

  const expandedPatrimonyOverlay = isPatrimonyExpanded && typeof document !== 'undefined'
    ? createPortal(
      <div className="report-pro-chart-overlay" role="dialog" aria-modal="true" aria-label={t('Gráfico de evolución de patrimonio ampliado')}>
        <section className="report-pro-panel report-pro-panel-xl report-pro-patrimony-section is-expanded">
          <div className="report-pro-panel-head">
            <div>
              <h4>{t('Evolución patrimonio')}</h4>
              <p>{t('Saldo al cierre de cada mes')}</p>
            </div>
            <button
              type="button"
              className="report-pro-expand-chart-button"
              onClick={() => {
                setIsPatrimonyExpanded(false);
              }}
            >
              {t('Cerrar ampliado')}
            </button>
          </div>
          <div className="report-pro-expanded-period-toolbar">
            <label>
              {t('Desde')}
              <select
                value={expandedStartMonth}
                onChange={(event) => {
                  onAnalyticsEvent?.({
                    type: 'expanded_period_change',
                    label: 'Desde',
                    metadata: { value: event.target.value }
                  });
                  setExpandedStartMonth(event.target.value);
                }}
              >
                {periodOptions.map((option) => (
                  <option key={`expanded-from-${option.key}`} value={option.key}>{option.label}</option>
                ))}
              </select>
            </label>
            <label>
              {t('Hasta')}
              <select
                value={expandedEndMonth}
                onChange={(event) => {
                  onAnalyticsEvent?.({
                    type: 'expanded_period_change',
                    label: 'Hasta',
                    metadata: { value: event.target.value }
                  });
                  setExpandedEndMonth(event.target.value);
                }}
              >
                {periodOptions.map((option) => (
                  <option key={`expanded-to-${option.key}`} value={option.key}>{option.label}</option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="report-pro-expanded-reset"
              onClick={() => {
                onAnalyticsEvent?.({ type: 'expanded_period_reset', label: 'Ver todo' });
                setExpandedStartMonth(firstPeriodKey);
                setExpandedEndMonth(lastPeriodKey);
              }}
            >
              {t('Ver todo')}
            </button>
            <span>{t('Pulsa ESC para salir')}</span>
          </div>
          {renderPatrimonyChart(true)}
        </section>
      </div>,
      document.body
    )
    : null;

  const isPdfStudio = report.clientId === DEMO_CLIENT_ID && demoViewMode === 'pdfs';
  const isImmersiveDemoPage = isPdfStudio;
  const pdfStudioMonths: PdfStudioMonth[] = effectiveMonthlyWithData.map((month) => ({
    key: reportMonthToKey(month.month),
    label: month.month,
    closeLabel: getMonthEndLabel(month.month),
    profit: month.profit ?? 0,
    returnPct: getDisplayedMonthReturnPct(month),
    endBalance: month.endBalance ?? 0
  }));
  const pdfStudioBreakdowns = tableContributionBreakdowns.filter((item) => {
    const key = reportMonthToKey(item.month);
    return (!rangeStart || key >= rangeStart) && (!rangeEnd || key <= rangeEnd);
  });

  // Etiqueta de movimiento y total del año de cada fila de cierres (la usan la pantalla actual y los diseños de demo1).
  const getClosingRowExtras = (index: number) => {
    const row = monthlyClosingRows[index];
    const movementTag = monthlyMovementType(row.monthKey);
    const nextRow = monthlyClosingRows[index + 1];
    const isYearEnd = !nextRow || nextRow.year !== row.year;
    const yearSummary = isYearEnd ? closingYearSummary(row.year) : null;
    return { movementTag, yearSummary };
  };
  // Rentabilidad y totales de cada fila de beneficios (misma cuenta para la pantalla actual y los diseños de demo1).
  const getBenefitRowExtras = (row: (typeof benefitRows)[number]) => {
    const breakdown = tableContributionByMonth.get(row.monthKey);
    const returnPct = getDisplayedMonthReturnPct(row.month);
    const showRangeTotal = benefitsIsRange && row.isLast;
    const totalMonths = showRangeTotal ? benefitsMonths : row.yearMonths;
    const totalProfit = sumProfits(totalMonths);
    const totalReturn = compoundReturn(totalMonths);
    return { breakdown, returnPct, showRangeTotal, totalProfit, totalReturn };
  };
  // Totales por año o periodo de la tabla de movimientos (misma cuenta para la pantalla actual y los diseños de demo1).
  const getMovementRowExtras = (i: number) => {
    const mov = tableMovementRows[i];
    const nextMovement = tableMovementRows[i + 1];
    const movementYear = mov.iso.slice(0, 4);
    const closesYear = isDemoClosingLayout && !movementsIsRange && (!nextMovement || nextMovement.iso.slice(0, 4) !== movementYear);
    const closesRange = isDemoClosingLayout && movementsIsRange && !nextMovement;
    const totalRows = closesRange ? tableMovementRows : closesYear ? tableMovementRows.filter((row) => row.iso.startsWith(`${movementYear}-`)) : [];
    const totalIn = totalRows.filter((row) => row.type === 'increment').reduce((sum, row) => sum + (row.amount ?? 0), 0);
    const totalOut = totalRows.filter((row) => row.type !== 'increment').reduce((sum, row) => sum + (row.amount ?? 0), 0);
    return { closesYear, closesRange, movementYear, totalIn, totalOut };
  };

  const closingPanel = (
    <section className={`report-pro-panel report-pro-closing-panel${isDemoClosingLayout ? ' is-demo-closing' : ''}`} data-tour="historial">
      <div className="report-pro-panel-head">
        <span className="report-pro-closing-eyebrow">{t('Trazabilidad mensual')}</span>
        <h4>{t('Cierres y composición del resultado')}</h4>
        <p>{t('Saldo inicial, movimientos de capital, resultado y saldo final de cada cierre mensual.')}</p>
      </div>
      {isDemoClosingLayout && closingYears.length > 1 ? (
        <div className="report-pro-closing-years" role="group" aria-label={t('Elegir año de los cierres')}>
          {['all', ...closingYears].map((year) => (
            <button
              key={year}
              type="button"
              aria-pressed={selectedClosingYear === year}
              onClick={() => {
                setClosingYear(year);
                onAnalyticsEvent?.({ type: 'closing_year', label: year });
              }}
            >
              {year === 'all' ? t('Todo') : year}
            </button>
          ))}
        </div>
      ) : null}
      <div className="report-pro-detail-hint">
        <span className="report-pro-detail-hint-icon" aria-hidden="true">+</span>
        <span>{t('Pulsa el botón')} <strong>+</strong> {t('de cualquier mes para consultar la composición completa del resultado.')}</span>
      </div>
      <div ref={closingTableScrollRef} className="table-scroll report-pro-closing-scroll">
        <table className="monthly-table report-pro-table report-pro-closing-table">
          <thead>
            <tr>
              <th aria-label={t('Abrir detalle')} />
              <th>{t('Mes')}</th>
              <th className="text-right">{t('Saldo inicial')}</th>
              <th className="text-right">{t('Aportaciones')}</th>
              <th className="text-right">{t('Retiradas')}</th>
              <th className="text-right">{t('Resultado')}</th>
              <th className="text-right">{t('Rentabilidad')}</th>
              <th className="text-right">{t('Saldo final')}</th>
            </tr>
          </thead>
          <tbody>
            {monthlyClosingRows.map((row, index) => {
              const expansionKey = detailExpansionKey('monthly', row.monthKey);
              const expanded = !!expandedContributionMonths[expansionKey];
              const { movementTag, yearSummary } = getClosingRowExtras(index);

              return (
                <React.Fragment key={row.monthKey}>
                  <tr className={expanded ? 'is-open' : ''}>
                    <td>
                      <button
                        type="button"
                        className="report-pro-closing-toggle"
                        aria-expanded={expanded}
                        aria-label={expanded ? t('Ocultar detalle de {mes}', { mes: formatMonth(row.month.month, lang) }) : t('Ver detalle de {mes}', { mes: formatMonth(row.month.month, lang) })}
                        title={expanded ? t('Ocultar composición del resultado') : t('Ver composición del resultado')}
                        onClick={() => toggleMonthlyBreakdown(row.monthKey, 'monthly')}
                      >
                        {expanded ? '-' : '+'}
                      </button>
                    </td>
                    <td>
                      <strong>{formatMonth(row.month.month, lang)}</strong>
                      {movementTag ? <span className="report-pro-closing-movement">{t(movementTag)}</span> : null}
                    </td>
                    <td className="text-right">{formatCurrency(row.opening)}</td>
                    <td className={`text-right positive${row.increments ? '' : ' is-empty'}`}>{row.increments ? `+${formatCurrency(row.increments)}` : '\u2014'}</td>
                    <td className={`text-right negative${row.decrements ? '' : ' is-empty'}`}>{row.decrements ? `-${formatCurrency(row.decrements)}` : '\u2014'}</td>
                    <td className={`text-right ${row.profit >= 0 ? 'positive' : 'negative'}`}>{formatSignedCurrency(row.profit)}</td>
                    <td className={`text-right ${row.returnPct >= 0 ? 'positive' : 'negative'}`}>{formatSignedPercent(row.returnPct)}</td>
                    <td className="text-right"><strong>{formatCurrency(row.balance)}</strong></td>
                  </tr>
                  {expanded && row.breakdown
                    ? renderMonthlyBreakdownRow(row.month, row.breakdown, 8, 'monthly')
                    : expanded ? (
                      <tr id={`report-month-detail-monthly-${row.monthKey}`} className="report-pro-expanded-row report-pro-closing-detail-row">
                        <td colSpan={8}>
                          <div className="report-pro-closing-simple-detail">
                            <div>
                              <span>{t('Composición del cierre')}</span>
                              <strong>{formatMonth(row.month.month, lang)}</strong>
                              <p>{row.increments || row.decrements
                                ? t('Los movimientos de capital del mes ya están incorporados en el saldo final. Este cierre no dispone de un desglose intramensual adicional.')
                                : t('El mes no contiene aportaciones ni retiradas. El resultado corresponde a la evolución de la posición durante el periodo.')}</p>
                            </div>
                            <div className="report-pro-closing-equation">
                              <span>{formatCurrency(row.opening)}</span>
                              {row.increments ? <><b>+</b><span>{formatCurrency(row.increments)}</span></> : null}
                              {row.decrements ? <><b>-</b><span>{formatCurrency(row.decrements)}</span></> : null}
                              <b>{row.profit >= 0 ? '+' : '-'}</b>
                              <span>{formatCurrency(Math.abs(row.profit))}</span>
                              <b>=</b>
                              <strong>{formatCurrency(row.balance)}</strong>
                            </div>
                          </div>
                        </td>
                      </tr>
                    ) : null}
                  {yearSummary ? (
                    <tr className="report-pro-closing-year-total">
                      <td />
                      <td>
                        <strong>{yearSummary.isComplete ? t('Total {year}', { year: row.year }) : t('Subtotal {year}', { year: row.year })}</strong>
                        {!yearSummary.isComplete ? <span>{t('Periodo mostrado')}</span> : null}
                      </td>
                      <td className="text-right">{formatCurrency(yearSummary.opening)}</td>
                      <td className={`text-right positive${yearSummary.increments ? '' : ' is-empty'}`}>{yearSummary.increments ? `+${formatCurrency(yearSummary.increments)}` : '\u2014'}</td>
                      <td className={`text-right negative${yearSummary.decrements ? '' : ' is-empty'}`}>{yearSummary.decrements ? `-${formatCurrency(yearSummary.decrements)}` : '\u2014'}</td>
                      <td className={`text-right ${yearSummary.profit >= 0 ? 'positive' : 'negative'}`}>{formatSignedCurrency(yearSummary.profit)}</td>
                      <td className={`text-right ${yearSummary.returnPct >= 0 ? 'positive' : 'negative'}`}>{formatSignedPercent(yearSummary.returnPct)}</td>
                      <td className="text-right"><strong>{formatCurrency(yearSummary.balance)}</strong></td>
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

  // Ventana del justificante y aviso del nuevo calculo: los mismos en la pantalla actual y en los diseños de demo1.
  const receiptDialog = receiptMovement && hasNewReportFeatures(report.clientId) ? (
          <React.Suspense fallback={null}>
            <MovementReceiptDialog
              clientId={report.clientId}
              holderName={report.clientName || report.clientCode}
              clientCode={report.clientCode || report.clientId}
              movements={allVisibleCapitalMovements}
              movement={receiptMovement}
              knownCommissions={knownCommissions}
              onClose={() => setReceiptMovement(null)}
              onDownloaded={(details) => onAnalyticsEvent?.({ type: 'movement_receipt_download', label: details.filename, metadata: { format: details.format } })}
            />
          </React.Suspense>
        ) : null;
  const totalReturnNotice = totalReturnNoticeOpen && typeof document !== 'undefined' ? createPortal(
          <div className="report-pro-notice-overlay" role="dialog" aria-modal="true" aria-label={t('Nuevo cálculo de la rentabilidad total')} onClick={(event) => { if (event.target === event.currentTarget) setTotalReturnNoticeOpen(false); }}>
            <div className="report-pro-notice">
              <h3>{t('¿Por qué ha cambiado tu rentabilidad total?')}</h3>
              <p>{previousTotalReturn !== null
                ? <>{t('Antes se calculaba sobre el dinero que tenías dentro (lo aportado menos lo retirado). Como habías retirado parte, salía más alta:')} <b>{formatSignedPercent(previousTotalReturn)}</b>.</>
                : <>{t('Antes no se podía calcular, porque habías retirado todo lo que aportaste.')}</>}</p>
              <p>{t('Ahora se calcula sobre todo lo que has aportado:')} <b>{demoTotalReturn !== null ? formatSignedPercent(demoTotalReturn) : ''}</b>.</p>
              <p className="report-pro-notice-key">{t('Tu dinero y tu beneficio no cambian: sigues teniendo')} <b>{formatCurrency(report.beneficioTotal)}</b> {t('de beneficio.')}</p>
              <button
                type="button"
                onClick={() => {
                  setTotalReturnNoticeOpen(false);
                  setTotalReturnNoticeSeen(true);
                  try { window.localStorage.setItem('jigsa-total-return-notice', '1'); } catch { /* sin almacenamiento */ }
                  onAnalyticsEvent?.({ type: 'total_return_notice', label: 'Entendido' });
                }}
              >
                {t('Entendido')}
              </button>
            </div>
          </div>,
          document.body
        ) : null;

  // demo1: diseño nuevo elegido en "Páginas del portal". Recibe exactamente lo que ya ha calculado esta pagina.
  const isPortalDesignActive = report.clientId === DEMO_CLIENT_ID && portalDesign !== 'actual' && !isPdfStudio;
  const buildPortalDesignModel = (): PortalDesignModel => ({
    report,
    fmt: {
      currency: formatCurrency,
      signedCurrency: formatSignedCurrency,
      signedPercent: formatSignedPercent,
      percent: formatPercentValue,
      wholeEuro: formatWholeEuro,
      shortDate: getShortDateLabel,
      month: (label) => formatMonth(label, lang),
      chartMonth: (label) => formatChartMonth(label, lang),
      monthRange: (from, to) => formatMonthRange(from, to, lang),
      monthKey: monthKeyLabel
    },
    track: (type, label, metadata) => onAnalyticsEvent?.({ type, label, metadata }),
    tooltip: { show: showViewportTooltip, hide: hideViewportTooltip },
    header: { dateLabel: formatLongDate(new Date(), lang), clientCode: report.clientCode, clientName: report.clientName },
    account: {
      hasSpecial: specialInvestments.length > 0,
      view: accountView,
      choose: chooseAccountView,
      specialPanel: (
        <SpecialInvestmentsPanel
          clientId={report.clientId}
          holderName={report.clientName || report.clientCode}
          clientCode={report.clientCode || report.clientId}
          investments={specialInvestments}
          onEvent={(event) => onAnalyticsEvent?.(event)}
        />
      )
    },
    summary: {
      balance: visibleBalance,
      pendingRows: pendingMovementRows,
      pendingBalanceTooltip: pendingBalanceTooltipContent,
      latestMonthLabel,
      latestPublishedCloseLabel,
      lastMonthReturn: report.rentabilidadUltimoMes,
      lastMonthProfit: report.beneficioUltimoMes
    },
    capital: {
      increments: visibleIncrements,
      decrements: visibleDecrements,
      netCapital: accumulatedNetCapital,
      profit: report.beneficioTotal,
      twrPct: (report.twrYtd ?? 0) * 100,
      totalReturn: demoTotalReturn,
      showNewCalculation: totalReturnChanged && !totalReturnNoticeSeen,
      openNewCalculation: () => setTotalReturnNoticeOpen(true),
      firstRegisteredDateLabel,
      contributionMovements: visibleContributionMovements,
      withdrawalMovements: visibleWithdrawalMovements
    },
    note: { exampleTooltip: returnExampleTooltipContent },
    closing: {
      years: closingYears,
      selectedYear: selectedClosingYear,
      chooseYear: (year) => {
        setClosingYear(year);
        onAnalyticsEvent?.({ type: 'closing_year', label: year });
      },
      rows: monthlyClosingRows,
      extras: getClosingRowExtras
    },
    detail: {
      isOpen: (source, monthKey) => !!expandedContributionMonths[detailExpansionKey(source, monthKey)],
      toggle: toggleMonthlyBreakdown,
      get: getMonthBreakdownDetail
    },
    period: {
      preset: periodPreset,
      setPreset: (value) => {
        onAnalyticsEvent?.({ type: 'period_change', label: value, metadata: { previous: periodPreset } });
        setPeriodPreset(value);
      },
      start: periodStartMonth,
      setStart: (value) => {
        onAnalyticsEvent?.({ type: 'period_custom_change', label: 'Desde', metadata: { value } });
        setPeriodStartMonth(value);
      },
      end: periodEndMonth,
      setEnd: (value) => {
        onAnalyticsEvent?.({ type: 'period_custom_change', label: 'Hasta', metadata: { value } });
        setPeriodEndMonth(value);
      },
      options: periodOptions,
      startBalance: periodStartBalance,
      endBalance: periodEndBalance,
      profit: periodProfit,
      returnPct: periodReturnPct,
      increments: periodIncrements,
      decrements: periodDecrements,
      netCapital: periodNetCapital
    },
    chart: {
      view: chartView,
      setView: (nextView) => {
        onAnalyticsEvent?.({ type: 'chart_change', label: nextView, metadata: { previous: chartView } });
        setChartView(nextView);
      },
      hasGeneral: hasGeneralReference,
      title: chartTitle,
      subtitle: chartSubtitle,
      months: chartMonthlyData,
      value: getChartValue,
      formatValue: formatChartValue,
      formatTooltip: formatChartTooltipValue,
      hasNegative: hasNegativeMonth,
      maxAbs: maxMonthPct,
      showTooltip: showMonthlyChartTooltip,
      trackPoint: (month, value) => trackChartPoint(chartView, month, value),
      visibilityRef: chartVisibilityRef
    },
    benefits: {
      selection: benefitsSelection,
      choose: (option) => {
        setBenefitsSelection(option);
        onAnalyticsEvent?.({ type: 'benefits_period', label: option });
      },
      years: closingYears,
      year: benefitsYear,
      isRange: benefitsIsRange,
      fromKey: benefitsFromKey,
      toKey: benefitsToKey,
      setFrom: setBenefitsFrom,
      setTo: setBenefitsTo,
      monthOptions: periodOptions,
      rows: benefitRows,
      months: benefitsMonths,
      maxProfit: benefitsMaxProfit,
      extras: getBenefitRowExtras,
      hasBreakdowns: hasVisibleMonthlyBreakdowns
    },
    patrimony: {
      points: patrimonyTrendPoints,
      onHover: (label) => onAnalyticsEvent?.({ type: 'patrimony_trend_hover', label }),
      openExpanded: () => {
        onAnalyticsEvent?.({ type: 'chart_expand_request', label: 'Evolución patrimonio' });
        setExpandedStartMonth(rangeStart);
        setExpandedEndMonth(rangeEnd);
        setIsPatrimonyExpanded(true);
      },
      legacyChart: () => renderPatrimonyChart(false)
    },
    movements: {
      count: allMovementRows.length,
      years: movementYears,
      selection: movementsSelection,
      choose: (option) => {
        setMovementsSelection(option);
        onAnalyticsEvent?.({ type: 'movements_period', label: option });
      },
      year: movementsYear,
      isRange: movementsIsRange,
      monthKeys: movementMonthKeys,
      fromKey: movementsFromKey,
      toKey: movementsToKey,
      setFrom: setMovementsFrom,
      setTo: setMovementsTo,
      type: movementsType,
      setType: (value) => {
        setMovementsType(value);
        onAnalyticsEvent?.({ type: 'movements_type', label: value });
      },
      rows: tableMovementRows,
      rangeStart: movementsRangeStart,
      rangeEnd: movementsRangeEnd,
      extras: getMovementRowExtras,
      openReceipt: (row) => {
        const isIncrement = row.type === 'increment';
        setReceiptMovement({ iso: row.iso, type: isIncrement ? 'increment' : 'decrement', amount: row.amount ?? 0 });
        onAnalyticsEvent?.({ type: 'movement_receipt_open', label: `${row.type} ${row.iso}` });
      }
    },
    journey: report.showContributionJourney ? (
      <ContributionJourneyModule
        report={report}
        pendingCashMovements={visiblePendingCashMovements}
        onAnalyticsEvent={onAnalyticsEvent}
      />
    ) : null,
    waterfall: {
      increments: visibleIncrements,
      decrements: visibleDecrements,
      profit: report.beneficioTotal,
      balance: visibleBalance,
      height: waterfallHeight,
      ok: waterfallFormulaOk
    },
    explain: {
      show: isDemoClosingLayout && visibleIncrements > 0,
      investedPer100: explainInvestedPer100,
      invested: explainInvested,
      gainPer100: explainGainPer100,
      totalReturn: demoTotalReturn,
      pendingIncrements,
      incrementsAtClose: report.incrementos,
      increments: visibleIncrements,
      decrements: visibleDecrements,
      profit: report.beneficioTotal
    }
  });

  return (
    <div className={isPortalDesignActive ? 'cpd-host' : `informes-container informes-pro-page fade-in report-pro-page-demo${isImmersiveDemoPage ? ' report-pro-page-premium' : ''}${isWideReportPage ? ' report-pro-page-wide' : ''}`}>
      {viewportTooltip ? (
        <ViewportTooltip
          tooltip={viewportTooltip}
          onMouseEnter={clearTooltipHideTimer}
          onMouseLeave={() => hideViewportTooltip(viewportTooltip.anchor)}
        />
      ) : null}
      {report.clientId === DEMO_CLIENT_ID ? (
        <nav className="demo-report-mode-switcher" aria-label={t('Seleccionar área de diseño')}>
          <div>
            <span>{t('Espacio de pruebas')}</span>
            <strong>{demoViewMode === 'pages' ? t('Experiencias web') : t('Documentos PDF')}</strong>
          </div>
          <div role="tablist" aria-label={t('Cambiar entre páginas y PDF')}>
            <button type="button" role="tab" aria-selected={demoViewMode === 'pages'} className={demoViewMode === 'pages' ? 'is-active' : ''} onClick={() => setDemoViewMode('pages')}><span>01</span>{t('Páginas del portal')}</button>
            <button type="button" role="tab" aria-selected={demoViewMode === 'pdfs'} className={demoViewMode === 'pdfs' ? 'is-active' : ''} onClick={() => setDemoViewMode('pdfs')}><span>02</span>{t('Diseños PDF')}</button>
          </div>
        </nav>
      ) : null}
      {report.clientId === DEMO_CLIENT_ID && lang === 'es' && demoViewMode === 'pages' ? (
        <React.Suspense fallback={null}>
          <PortalDesignPicker value={portalDesign} />
        </React.Suspense>
      ) : null}
      {isImmersiveDemoPage ? null : expandedPatrimonyOverlay}
      {isPdfStudio ? (
        <PdfDesignStudio
          report={report}
          months={pdfStudioMonths}
          movements={periodMovements}
          breakdowns={pdfStudioBreakdowns}
          summary={{
            periodLabel: selectedPeriodLabel,
            startBalance: periodStartBalance,
            endBalance: periodEndBalance,
            profit: periodProfit,
            returnPct: periodReturnPct,
            increments: periodIncrements,
            decrements: periodDecrements
          }}
          selectedDesign={demoPdfDesign}
          onDesignChange={setDemoPdfDesign}
          loadCurrentPdf={buildModernReportPdf}
          onGeneratedPdfDownloaderReady={registerGeneratedPdfDownloader}
          onDownloaded={onDownloaded}
          periodStart={rangeStart}
          periodEnd={rangeEnd}
        />
      ) : isPortalDesignActive ? (
        <>
          <React.Suspense fallback={<div className="cpd-loading" role="status" aria-label={t('Cargando informe...')} />}>
            <DemoPortalDesign design={portalDesign} model={buildPortalDesignModel()} rootRef={reportRef} onMounted={() => setPortalDesignMount((value) => value + 1)} />
          </React.Suspense>
          {receiptDialog}
          {totalReturnNotice}
        </>
      ) : (
      <article className={`informe-preview glass-card report-pro-sheet report-pro-demo-sheet${isWideReportPage ? ' report-pro-wide-sheet' : ''}`} ref={reportRef}>
        <header className="report-pro-header">
          <div>
            <p className="report-pro-kicker">{t('Portfolio Manager')}</p>
            <h2>{t('Investment Report')}</h2>
            <p className="report-pro-date">{formatLongDate(new Date(), lang)}</p>
          </div>
          <div className="report-pro-client-tag">{report.clientCode}</div>
        </header>

        {specialInvestments.length > 0 ? (
          <div className="report-account-switch" role="group" aria-label={t('Qué quieres ver')}>
            <button type="button" aria-pressed={accountView === 'normal'} onClick={() => chooseAccountView('normal')}>{t('Mi cuenta')}</button>
            <button type="button" aria-pressed={accountView === 'special'} onClick={() => chooseAccountView('special')}>{t('Operaciones puntuales')}</button>
          </div>
        ) : null}

        {accountView === 'special' && specialInvestments.length > 0 ? (
          <SpecialInvestmentsPanel
            clientId={report.clientId}
            holderName={report.clientName || report.clientCode}
            clientCode={report.clientCode || report.clientId}
            investments={specialInvestments}
            onEvent={(event) => onAnalyticsEvent?.(event)}
          />
        ) : (
        <>
        <section className="report-pro-executive report-pro-executive-demo" data-tour="resumen">
          <div
            className="report-pro-info-card"
            tabIndex={0}
            data-tooltip={pendingMovementRows.length > 0 ? undefined : t('Saldo actual de tu cartera a fecha del informe.')}
          >
            <p>{t('Saldo actual')}</p>
            {pendingMovementRows.length > 0 ? (
              <div
                className="report-pro-pending-balance"
                onMouseEnter={(event) => showViewportTooltip(event.currentTarget, pendingBalanceTooltipContent, { tone: 'light', preferredPlacement: 'bottom', maxWidth: 410 })}
                onMouseLeave={(event) => hideViewportTooltip(event.currentTarget)}
                onFocus={(event) => showViewportTooltip(event.currentTarget, pendingBalanceTooltipContent, { tone: 'light', preferredPlacement: 'bottom', maxWidth: 410 })}
                onBlur={(event) => hideViewportTooltip(event.currentTarget)}
                onPointerDown={(event) => showViewportTooltip(event.currentTarget, pendingBalanceTooltipContent, { tone: 'light', preferredPlacement: 'bottom', maxWidth: 410 })}
              >
                <strong>
                  {formatCurrency(visibleBalance)}
                  <button type="button" aria-label={t('Ver desglose del saldo actualizado')}>*</button>
                </strong>
              </div>
            ) : <strong>{formatCurrency(visibleBalance)}</strong>}
          </div>
          <div className="report-pro-info-card" tabIndex={0} data-tooltip={t('Rentabilidad TWR de {mes}. Mide el rendimiento de la estrategia sin contar aportaciones ni retiradas.', { mes: latestMonthLabel })}>
            <p>{t('Rentabilidad {mes}', { mes: latestMonthLabel })}</p>
            <strong className={report.rentabilidadUltimoMes >= 0 ? 'positive' : 'negative'}>{formatSignedPercent(report.rentabilidadUltimoMes)}</strong>
          </div>
          <div className="report-pro-info-card" tabIndex={0} data-tooltip={t('Beneficio generado en euros durante {mes}. Incluye el efecto real del capital invertido y de las aportaciones del mes.', { mes: latestMonthLabel })}>
            <p>{t('Beneficio {mes}', { mes: latestMonthLabel })}</p>
            <strong className={report.beneficioUltimoMes >= 0 ? 'positive' : 'negative'}>{formatSignedCurrency(report.beneficioUltimoMes)}</strong>
          </div>
        </section>

        {pendingMovementRows.length > 0 ? (
          <section className="report-pro-pending-cash" data-tour="en-curso" aria-label={t('Movimientos de capital posteriores al último cierre')}>
            <div className="report-pro-pending-cash-head">
              <div>
                <span>{t('Actualización de capital')}</span>
                <strong>{t('Movimientos posteriores al último cierre publicado')}</strong>
              </div>
              <strong className="report-pro-pending-cash-balance">{formatCurrency(visibleBalance)}</strong>
            </div>
            <div className="report-pro-pending-cash-list">
              {pendingMovementRows.map((movement) => (
                <div key={`${movement.iso}-${movement.type}-${movement.amount}`}>
                  <span>{getShortDateLabel(movement.iso)}</span>
                  <strong>{movement.type === 'increment' ? t('Aportación') : t('Retirada')}</strong>
                  <b className={movement.type === 'increment' ? 'positive' : 'negative'}>
                    {movement.type === 'increment' ? '+' : '-'}{formatCurrency(movement.amount)}
                  </b>
                  <span>{t('Saldo:')} {formatCurrency(movement.balance)}</span>
                </div>
              ))}
            </div>
            <p>
              {t('El saldo ya incluye estos movimientos. La rentabilidad y el beneficio se actualizarán con la próxima publicación.')}
            </p>
            <small>{t('Último cierre publicado:')} {latestPublishedCloseLabel}</small>
          </section>
        ) : null}

        <section className={`report-pro-kpis report-pro-kpis-demo${isDemoClosingLayout ? ' is-demo-kpis' : ''}`} data-tour="capital">
          {renderCapitalHistoryCard(t('Capital aportado'), visibleIncrements, 'increment', t('Suma total de todas tus aportaciones registradas desde {fecha}.', { fecha: firstRegisteredDateLabel }), 'report-pro-kpi')}
          <div className="report-pro-kpi report-pro-info-card" tabIndex={0} data-tooltip={t('Rentabilidad acumulada de la estrategia desde {fecha}. No se ve afectada por aportaciones o retiradas.', { fecha: firstRegisteredDateLabel })}><span>{t('TWR acumulado')}</span><strong className={(report.twrYtd ?? 0) >= 0 ? 'positive' : 'negative'}>{formatSignedPercent((report.twrYtd ?? 0) * 100)}</strong></div>
          <div className="report-pro-kpi report-pro-info-card" tabIndex={0} data-tooltip={t('Beneficio acumulado generado desde {fecha} hasta la fecha del informe.', { fecha: firstRegisteredDateLabel })}><span>{t('Beneficio acumulado')}</span><strong className={report.beneficioTotal >= 0 ? 'positive' : 'negative'}>{formatSignedCurrency(report.beneficioTotal)}</strong></div>
          {renderCapitalHistoryCard(t('Capital retirado'), visibleDecrements, 'decrement', t('Suma total de todas tus retiradas registradas desde {fecha}.', { fecha: firstRegisteredDateLabel }), 'report-pro-kpi')}
          {isDemoClosingLayout ? (
            <div className="report-pro-kpi report-pro-info-card" tabIndex={0} data-tour="rentabilidad" data-tooltip={t('Beneficio acumulado dividido entre todo lo que has aportado desde el inicio.')}>
              <span>{t('Rentabilidad total')}</span>
              <strong className={demoTotalReturn !== null ? (demoTotalReturn >= 0 ? 'positive' : 'negative') : ''}>{demoTotalReturn !== null ? formatSignedPercent(demoTotalReturn) : t('No aplicable')}</strong>
              {totalReturnChanged && !totalReturnNoticeSeen ? (
                <button type="button" className="report-pro-new-calc" onClick={() => setTotalReturnNoticeOpen(true)}>{t('Nuevo cálculo')}</button>
              ) : null}
            </div>
          ) : (
          <div className="report-pro-kpi report-pro-info-card" tabIndex={0} data-tooltip={t('Beneficio acumulado dividido entre el capital neto aportado. A diferencia del TWR, sí depende de aportaciones y retiradas.')}><span>{t('Rentabilidad total')}</span><strong className={report.rentabilidadDisponible !== false ? (report.rentabilidad >= 0 ? 'positive' : 'negative') : ''}>{report.rentabilidadDisponible !== false ? formatSignedPercent(report.rentabilidad) : t('No aplicable')}</strong></div>
          )}
        </section>

        <section className="report-pro-note">
          <div className="report-pro-note-head">
            <strong>{t('Cómo interpretar el TWR y la rentabilidad total')}</strong>
            <button
              type="button"
              className="report-pro-note-help"
              onMouseEnter={(event) => showViewportTooltip(event.currentTarget, returnExampleTooltipContent, { tone: 'warm', preferredPlacement: 'bottom', maxWidth: 480 })}
              onMouseLeave={(event) => hideViewportTooltip(event.currentTarget)}
              onFocus={(event) => showViewportTooltip(event.currentTarget, returnExampleTooltipContent, { tone: 'warm', preferredPlacement: 'bottom', maxWidth: 480 })}
              onBlur={(event) => hideViewportTooltip(event.currentTarget)}
              onPointerDown={(event) => showViewportTooltip(event.currentTarget, returnExampleTooltipContent, { tone: 'warm', preferredPlacement: 'bottom', maxWidth: 480 })}
            >
              {t('Ejemplo')}
            </button>
          </div>
          {isDemoClosingLayout ? (
            <>
              <p><strong>{t('TWR (rentabilidad ponderada por el tiempo):')}</strong> {t('Lo que ha rendido la inversión, sin que influya cuándo has metido o sacado dinero. Sirve para saber si la gestión lo ha hecho bien y es la cifra que se compara con otros fondos.')}</p>
              <p><strong>{t('Rentabilidad total:')}</strong> {t('Lo que has ganado sobre todo lo que has aportado desde el inicio. Responde a: de todo lo que he puesto, ¿cuánto he ganado?')}</p>
            </>
          ) : (
            <>
              <p><strong>{t('TWR (rentabilidad ponderada por el tiempo):')}</strong> {t(twrExplanation)}</p>
              <p><strong>{t('Rentabilidad total:')}</strong> {t(totalReturnExplanation)}</p>
            </>
          )}
        </section>

        <section className={`report-pro-capital-panel${isDemoClosingLayout ? ' is-demo-capital' : ''}`}>
            <div className="report-pro-panel-head">
              <h4>{t('Capital y beneficio acumulado')}</h4>
              <p>{t('Separación entre capital aportado, retiradas y beneficio obtenido.')}</p>
            </div>
            <div className="report-pro-capital-grid">
              {renderCapitalHistoryCard(t('Capital aportado'), visibleIncrements, 'increment', t('Total de dinero ingresado históricamente por el cliente.'), 'report-pro-capital-history-summary')}
              {renderCapitalHistoryCard(t('Capital retirado'), visibleDecrements, 'decrement', t('Total de dinero retirado históricamente por el cliente.'), 'report-pro-capital-history-summary')}
              <div className="report-pro-info-card" tabIndex={0} data-tooltip={t('Capital aportado menos capital retirado.')}><span>{t('Capital neto aportado')}</span><strong>{formatCurrency(accumulatedNetCapital)}</strong></div>
              <div className="report-pro-info-card" tabIndex={0} data-tooltip={t('Beneficio acumulado generado desde el inicio de la relación.')}><span>{t('Beneficio acumulado')}</span><strong className={report.beneficioTotal >= 0 ? 'positive' : 'negative'}>{formatSignedCurrency(report.beneficioTotal)}</strong></div>
              <div className="report-pro-info-card" tabIndex={0} data-tooltip={t('Saldo actual de la cartera del cliente.')}><span>{t('Saldo actual')}</span><strong>{formatCurrency(visibleBalance)}</strong></div>
            </div>
        </section>

        {isDemoClosingLayout ? closingPanel : null}

        <section className="report-pro-demo-control-panel">
            <div className="report-pro-panel-head">
              <span className="report-pro-global-filter-badge">{t('Filtro global')}</span>
              <h4>{t('Análisis por periodo')}</h4>
              <p>{t('Este filtro afecta solo a los gráficos, tablas, resultados y movimientos de abajo.')}</p>
            </div>
            <div className="report-pro-period-toolbar">
              <label>
                {t('Periodo')}
                <select
                  value={periodPreset}
                  onChange={(event) => {
                    onAnalyticsEvent?.({
                      type: 'period_change',
                      label: event.target.value,
                      metadata: { previous: periodPreset }
                    });
                    setPeriodPreset(event.target.value);
                  }}
                >
                  <option value="last12">{t('Últimos 12 meses')}</option>
                  <option value="all">{t('Todo el histórico')}</option>
                  <option value="2025">{t('Año 2025')}</option>
                  <option value="2026">{t('Año 2026')}</option>
                  <option value="last3">{t('Últimos 3 meses')}</option>
                  <option value="last6">{t('Últimos 6 meses')}</option>
                  <option value="custom">{t('Personalizado')}</option>
                </select>
              </label>
              {periodPreset === 'custom' ? (
                <>
                  <label>
                    {t('Desde')}
                    <select
                      value={periodStartMonth}
                      onChange={(event) => {
                        onAnalyticsEvent?.({
                          type: 'period_custom_change',
                          label: 'Desde',
                          metadata: { value: event.target.value }
                        });
                        setPeriodStartMonth(event.target.value);
                      }}
                    >
                      <option value="">{t('Inicio')}</option>
                      {periodOptions.map((option) => (
                        <option key={`from-${option.key}`} value={option.key}>{option.label}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    {t('Hasta')}
                    <select
                      value={periodEndMonth}
                      onChange={(event) => {
                        onAnalyticsEvent?.({
                          type: 'period_custom_change',
                          label: 'Hasta',
                          metadata: { value: event.target.value }
                        });
                        setPeriodEndMonth(event.target.value);
                      }}
                    >
                      <option value="">{t('Actual')}</option>
                      {periodOptions.map((option) => (
                        <option key={`to-${option.key}`} value={option.key}>{option.label}</option>
                      ))}
                    </select>
                  </label>
                </>
              ) : null}
            </div>
            <div className="report-pro-period-summary">
              {Math.abs(periodStartBalance) > 0.01 ? (
                <div className="report-pro-info-card" tabIndex={0} data-tooltip={t('Valor de la cartera al inicio del periodo seleccionado.')}>
                  <span>{t('Valor inicial periodo')}</span><strong>{formatCurrency(periodStartBalance)}</strong>
                </div>
              ) : null}
              <div className="report-pro-info-card" tabIndex={0} data-tooltip={t('Valor de la cartera al final del periodo seleccionado.')}>
                <span>{t('Valor final del periodo')}</span><strong>{formatCurrency(periodEndBalance)}</strong>
              </div>
              <div className="report-pro-info-card" tabIndex={0} data-tooltip={t('Beneficio generado dentro del periodo seleccionado.')}>
                <span>{t('Beneficio del periodo')}</span><strong className={periodProfit >= 0 ? 'positive' : 'negative'}>{formatSignedCurrency(periodProfit)}</strong>
              </div>
              <div className="report-pro-info-card" tabIndex={0} data-tooltip={t('Rentabilidad acumulada del periodo, sin mezclarla con aportaciones o retiradas.')}>
                <span>{t('Rentabilidad periodo')}</span><strong className={periodReturnPct >= 0 ? 'positive' : 'negative'}>{formatSignedPercent(periodReturnPct * 100)}</strong>
              </div>
              <div className="report-pro-info-card" tabIndex={0} data-tooltip={t('Dinero ingresado por el cliente dentro del periodo seleccionado.')}>
                <span>{t('Capital aportado del periodo')}</span><strong>{formatCurrency(periodIncrements)}</strong>
              </div>
              <div className="report-pro-info-card" tabIndex={0} data-tooltip={t('Dinero retirado por el cliente dentro del periodo seleccionado.')}>
                <span>{t('Capital retirado del periodo')}</span><strong>{formatCurrency(periodDecrements)}</strong>
              </div>
              <div className="report-pro-info-card" tabIndex={0} data-tooltip={t('Capital aportado menos capital retirado dentro del periodo seleccionado.')}>
                <span>{t('Capital neto del periodo')}</span><strong>{formatCurrency(periodNetCapital)}</strong>
              </div>
            </div>
        </section>

        {visibleContributionBreakdowns.length > 0 && (
          <section className="report-pro-panel">
            <div className="report-pro-panel-head">
              <h4>{t('Detalle de meses con aportaciones')}</h4>
              <p>{t('Separamos el capital inicial del mes y cada aportación para que veas qué ha generado cada parte.')}</p>
            </div>
            <div className="report-pro-breakdown-list">
              {visibleContributionBreakdowns.map((breakdown) => {
                const breakdownMonthKey = reportMonthToKey(breakdown.month);
                const visibleInitialPct = getVisibleMonthReturnPct(breakdownMonthKey, breakdown.initialReturnPct * 100);
                const visibleInitialProfit = breakdown.initialCapital * (visibleInitialPct / 100);
                const withdrawals = breakdown.withdrawals ?? [];
                const explainedTotalProfit = visibleInitialProfit +
                  breakdown.contributions.reduce((sum, contribution) => sum + contribution.profit, 0) +
                  withdrawals.reduce((sum, withdrawal) => sum + withdrawal.profit, 0);
                return (
                <div className="report-pro-breakdown-card" key={breakdown.month}>
                  <div className="report-pro-breakdown-title">
                    <strong>{formatMonth(breakdown.month, lang)}</strong>
                    <span>{t('Beneficio explicado:')} {formatCurrency(explainedTotalProfit)}</span>
                  </div>
                  <div className="table-scroll">
                    <table className="monthly-table report-pro-table report-pro-breakdown-table">
                      <colgroup>
                        <col style={{ width: '42%' }} />
                        <col style={{ width: '19%' }} />
                        <col style={{ width: '19%' }} />
                        <col style={{ width: '20%' }} />
                      </colgroup>
                      <thead>
                        <tr>
                          <th>{t('Concepto')}</th>
                          <th className="text-right">{t('Capital')}</th>
                          <th className="text-right">{t('Rentabilidad')}</th>
                          <th className="text-right">{t('Beneficio')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <td>{withdrawals.length > 0 ? t('Posición mantenida durante todo el mes') : t('Posición inicial del mes')}</td>
                          <td className="text-right">{formatCurrency(breakdown.initialCapital)}</td>
                          <td className={`text-right ${visibleInitialPct >= 0 ? 'positive' : 'negative'}`}>
                            {formatPercentValue(visibleInitialPct)}
                          </td>
                          <td className={`text-right ${visibleInitialProfit >= 0 ? 'positive' : 'negative'}`}>
                            {formatCurrency(visibleInitialProfit)}
                          </td>
                        </tr>
                        {breakdown.contributions.map((contribution) => (
                          <tr key={`${breakdown.month}-${contribution.iso}-${contribution.amount}`}>
                            <td>{t('Aportación incorporada el')} {getShortDateLabel(contribution.iso)}</td>
                            <td className="text-right">{formatCurrency(contribution.amount)}</td>
                            <td className={`text-right ${contribution.returnPct >= 0 ? 'positive' : 'negative'}`}>
                              {formatPercentValue((contribution.returnPct * 100))}
                            </td>
                            <td className={`text-right ${contribution.profit >= 0 ? 'positive' : 'negative'}`}>
                              {formatCurrency(contribution.profit)}
                            </td>
                          </tr>
                        ))}
                        {withdrawals.map((withdrawal) => (
                          <tr key={`${breakdown.month}-${withdrawal.iso}-${withdrawal.amount}-withdrawal`}>
                            <td>{t('Posición retirada el')} {getShortDateLabel(withdrawal.iso)}</td>
                            <td className="text-right">{formatCurrency(withdrawal.amount)}</td>
                            <td className={`text-right ${(withdrawal.returnPct ?? 0) >= 0 ? 'positive' : 'negative'}`}>
                              {withdrawal.returnPct === undefined ? '—' : `${formatPercentValue((withdrawal.returnPct * 100))}`}
                            </td>
                            <td className={`text-right ${withdrawal.profit >= 0 ? 'positive' : 'negative'}`}>
                              {formatCurrency(withdrawal.profit)}
                            </td>
                          </tr>
                        ))}
                        <tr className="report-pro-breakdown-total">
                          <td>{t('Beneficio explicado')}</td>
                          <td className="text-right">—</td>
                          <td className="text-right">—</td>
                          <td className={`text-right ${explainedTotalProfit >= 0 ? 'positive' : 'negative'}`}>
                            {formatCurrency(explainedTotalProfit)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              );
              })}
            </div>
          </section>
        )}

        <section className="report-pro-panel report-pro-panel-xl" data-reveal={isDemoClosingLayout ? 'bars' : undefined}>
          <div className="report-pro-panel-head">
            <h4>{t(chartTitle)}</h4>
            <p>{t(chartSubtitle)}</p>
          </div>
          <div className="report-pro-chart-toolbar">
            <label>
              {t('Vista de gráficos')}
              <select
                value={chartView}
                onChange={(event) => {
                  const nextView = event.target.value as typeof chartView;
                  onAnalyticsEvent?.({
                    type: 'chart_change',
                    label: nextView,
                    metadata: { previous: chartView }
                  });
                  setChartView(nextView);
                }}
              >
                <option value="return">{t('Rentabilidad')}</option>
                <option value="profit">{t('Beneficio EUR')}</option>
                <option value="balance">{t('Saldo')}</option>
                {hasGeneralReference ? <option value="general">{t('Rentabilidad general')}</option> : null}
              </select>
            </label>
          </div>
          {chartView === 'general' ? (
            <div className="report-pro-reference-note" role="note">
              <strong>{t('Solo como referencia')}</strong>
              <span>{t('Esta rentabilidad es la general de la estrategia. No se aplica a tu saldo, beneficio, rentabilidad ni TWR.')}</span>
            </div>
          ) : null}
          <div ref={chartVisibilityRef} className={`report-pro-chart-scroll ${chartMonthlyData.length > 12 ? 'is-scrollable' : ''}`}>
            <div
              className={`report-pro-bars ${hasNegativeMonth ? 'has-negative' : ''} ${chartView === 'general' ? 'is-general-reference' : ''}`}
              style={{
                gridTemplateColumns: chartMonthlyData.length > 12
                  ? `repeat(${Math.max(1, chartMonthlyData.length)}, minmax(76px, 1fr))`
                  : `repeat(${Math.max(1, chartMonthlyData.length)}, minmax(0, 1fr))`,
                minWidth: monthlyChartMinWidth
              }}
            >
              {chartMonthlyData.map((m, barIndex) => {
              const maxBarHeight = hasNegativeMonth ? 46 : 92;
              const chartValue = getChartValue(m);
              const height = Math.min(maxBarHeight, Math.max(4, (Math.abs(chartValue) / maxMonthPct) * maxBarHeight));
              return (
                <div
                  key={m.month}
                  className="report-pro-bar-col"
                  tabIndex={0}
                  role="img"
                  aria-label={`${formatChartMonth(m.month, lang)}: ${formatChartTooltipValue(chartValue)}`}
                  onMouseEnter={(event) => {
                    showMonthlyChartTooltip(event.currentTarget, m.month, chartValue);
                    trackChartPoint(chartView, m.month, chartValue);
                  }}
                  onMouseLeave={(event) => {
                    hideViewportTooltip(event.currentTarget);
                  }}
                  onFocus={(event) => {
                    showMonthlyChartTooltip(event.currentTarget, m.month, chartValue);
                    trackChartPoint(chartView, m.month, chartValue);
                  }}
                  onBlur={(event) => {
                    hideViewportTooltip(event.currentTarget);
                  }}
                  onPointerDown={(event) => {
                    showMonthlyChartTooltip(event.currentTarget, m.month, chartValue);
                    trackChartPoint(chartView, m.month, chartValue);
                  }}
                >
                  <span className={`report-pro-bar-value ${chartValue >= 0 ? 'positive' : 'negative'}`}>{formatChartValue(chartValue)}</span>
                  <div className="report-pro-bar-track">
                    <div
                      className={`report-pro-bar ${chartValue >= 0 ? 'positive' : 'negative'}`}
                      style={{
                        height: `${height}%`,
                        ...({ '--i': barIndex } as React.CSSProperties),
                        ...(hasNegativeMonth
                          ? (chartValue >= 0 ? { bottom: '50%' } : { top: '50%' })
                          : { bottom: 0 })
                      }}
                    />
                  </div>
                  <span className="report-pro-bar-label">{formatChartMonth(m.month, lang)}</span>
                </div>
              );
              })}
            </div>
          </div>
        </section>

        <section className={`report-pro-panel report-pro-benefits-panel${isDemoClosingLayout ? ' is-demo-benefits' : ''}`} data-tour="beneficios">
          <div className="report-pro-panel-head">
            <h4>{t('Beneficios mensuales')}</h4>
            <p>{t('Beneficio generado en cada cierre de mes')}</p>
          </div>
          {isDemoClosingLayout ? (
            <div className="report-pro-benefits-filter">
              <div className="report-pro-closing-years" role="group" aria-label={t('Elegir qué beneficios ver')}>
                {['all', ...closingYears, 'range'].map((option) => (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={option === 'all' ? !benefitsYear && !benefitsIsRange : option === 'range' ? benefitsIsRange : benefitsYear === option}
                    onClick={() => {
                      setBenefitsSelection(option);
                      onAnalyticsEvent?.({ type: 'benefits_period', label: option });
                    }}
                  >
                    {option === 'all' ? t('Todo') : option === 'range' ? t('Elegir periodo') : option}
                  </button>
                ))}
              </div>
              {benefitsIsRange ? (
                <div className="report-pro-benefits-range">
                  <label>
                    <span>{t('Desde')}</span>
                    <select value={benefitsFromKey} onChange={(event) => setBenefitsFrom(event.target.value)}>
                      {monthlyWithData.map((month) => <option key={month.month} value={reportMonthToKey(month.month)}>{formatMonth(month.month, lang)}</option>)}
                    </select>
                  </label>
                  <label>
                    <span>{t('Hasta')}</span>
                    <select value={benefitsToKey} onChange={(event) => setBenefitsTo(event.target.value)}>
                      {monthlyWithData.map((month) => <option key={month.month} value={reportMonthToKey(month.month)}>{formatMonth(month.month, lang)}</option>)}
                    </select>
                  </label>
                </div>
              ) : null}
            </div>
          ) : null}
          {hasVisibleMonthlyBreakdowns ? (
            <div className="report-pro-detail-hint">
              <span className="report-pro-detail-hint-icon" aria-hidden="true">+</span>
              <span>{t('Los meses con aportaciones o retiradas desglosadas permiten ver cómo se reparte la rentabilidad y el beneficio. Pulsa')} <strong>{t('Ver detalle')}</strong>.</span>
            </div>
          ) : null}
          {isDemoClosingLayout ? (
            <div ref={benefitsScrollRef} className="table-scroll report-pro-benefits-scroll">
              <table className="monthly-table report-pro-table report-pro-benefits-table is-demo-benefits-table">
                <colgroup>
                  <col style={{ width: '22%' }} />
                  <col style={{ width: '36%' }} />
                  <col style={{ width: '19%' }} />
                  <col style={{ width: '23%' }} />
                </colgroup>
                <thead>
                  <tr>
                    <th>{t('Mes')}</th>
                    <th className="text-right">{t('Beneficio del mes')}</th>
                    <th className="text-right">{t('Rentabilidad')}</th>
                    <th className="text-right">{benefitsIsRange ? t('Acumulado del periodo') : t('Acumulado del año')}</th>
                  </tr>
                </thead>
                <tbody>
                  {benefitRows.map((row) => {
                    const { breakdown, returnPct, showRangeTotal, totalProfit, totalReturn } = getBenefitRowExtras(row);
                    return (
                      <React.Fragment key={`${row.month.month}-benefit`}>
                        <tr>
                          <td>
                            <span className="report-pro-benefit-month-cell">
                              <span>{formatMonth(row.month.month, lang)}</span>
                              {breakdown ? renderMonthlyDetailButton(row.monthKey, row.month.month, 'benefits') : null}
                            </span>
                          </td>
                          <td className="text-right">
                            <span className="report-pro-benefit-bar-cell">
                              <span className="report-pro-benefit-bar" aria-hidden="true">
                                <i className={row.profit >= 0 ? 'is-up' : 'is-down'} style={{ width: `${Math.max(3, (Math.abs(row.profit) / benefitsMaxProfit) * 100)}%` }} />
                              </span>
                              <b className={row.profit >= 0 ? 'positive' : 'negative'}>{formatSignedCurrency(row.profit)}</b>
                            </span>
                          </td>
                          <td className={`text-right ${returnPct >= 0 ? 'positive' : 'negative'}`}>{formatSignedPercent(returnPct)}</td>
                          <td className="text-right"><strong>{formatCurrency(row.running)}</strong></td>
                        </tr>
                        {breakdown ? renderMonthlyBreakdownRow(row.month, breakdown, 4, 'benefits') : null}
                        {row.closesYear || showRangeTotal ? (
                          <tr className="report-pro-strong-total">
                            <td>
                              <strong>{showRangeTotal ? t('Total del periodo') : t('Total {year}', { year: row.year })}</strong>
                              {showRangeTotal ? <span>{formatMonthRange(benefitsMonths[0]?.month ?? row.month.month, row.month.month, lang)}</span> : null}
                            </td>
                            <td className={`text-right ${totalProfit >= 0 ? 'positive' : 'negative'}`}><strong>{formatSignedCurrency(totalProfit)}</strong></td>
                            <td className={`text-right ${totalReturn >= 0 ? 'positive' : 'negative'}`}><strong>{formatSignedPercent(totalReturn)}</strong></td>
                            <td className="text-right"><strong>{formatCurrency(totalProfit)}</strong></td>
                          </tr>
                        ) : null}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="table-scroll">
              <table className="monthly-table report-pro-table report-pro-benefits-table">
                <colgroup>
                  <col style={{ width: '50%' }} />
                  <col style={{ width: '50%' }} />
                </colgroup>
                <thead>
                  <tr>
                    <th>{t('Fecha')}</th>
                    <th className="text-right">{t('Beneficio')}</th>
                  </tr>
                </thead>
                <tbody>
                  {benefitsMonths.map((m, index) => {
                    const monthKey = reportMonthToKey(m.month);
                    const breakdown = tableContributionByMonth.get(monthKey);
                    const nextMonth = benefitsMonths[index + 1];
                    const year = monthKey.slice(0, 4);
                    const showYearTotal = isDemoClosingLayout && !benefitsIsRange
                      && (!nextMonth || reportMonthToKey(nextMonth.month).slice(0, 4) !== year);
                    const yearProfit = showYearTotal
                      ? sumProfits(benefitsMonths.filter((month) => reportMonthToKey(month.month).startsWith(`${year}-`)))
                      : 0;
                    const showRangeTotal = isDemoClosingLayout && benefitsIsRange && !nextMonth;
                    const rangeProfit = showRangeTotal ? sumProfits(benefitsMonths) : 0;
                    return (
                      <React.Fragment key={`${m.month}-benefit`}>
                        <tr>
                          <td>
                            <span className="report-pro-benefit-month-cell">
                              <span>{formatMonth(m.month, lang)}</span>
                              {breakdown ? renderMonthlyDetailButton(monthKey, m.month, 'benefits') : null}
                            </span>
                          </td>
                          <td className={`text-right ${(m.profit ?? 0) >= 0 ? 'positive' : 'negative'}`}>
                            {formatCurrency(m.profit ?? 0)}
                          </td>
                        </tr>
                        {breakdown ? renderMonthlyBreakdownRow(m, breakdown, 2, 'benefits') : null}
                        {showYearTotal ? (
                          <tr className="report-pro-benefits-total">
                            <td><strong>{t('Total')} {year}</strong></td>
                            <td className={`text-right ${yearProfit >= 0 ? 'positive' : 'negative'}`}><strong>{formatCurrency(yearProfit)}</strong></td>
                          </tr>
                        ) : null}
                        {showRangeTotal ? (
                          <tr className="report-pro-benefits-total">
                            <td>
                              <strong>{t('Total del periodo')}</strong>
                              <span>{formatMonthRange(benefitsMonths[0]?.month ?? m.month, m.month, lang)}</span>
                            </td>
                            <td className={`text-right ${rangeProfit >= 0 ? 'positive' : 'negative'}`}><strong>{formatCurrency(rangeProfit)}</strong></td>
                          </tr>
                        ) : null}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="report-pro-panel report-pro-panel-xl report-pro-patrimony-section" data-tour="patrimonio" data-reveal={isDemoClosingLayout ? 'patrimony' : undefined}>
          <div className="report-pro-panel-head">
            <div>
              <h4>{t('Evolución patrimonio')}</h4>
              <p>{t('Saldo al cierre de cada mes')}</p>
            </div>
            <button
              type="button"
              className="report-pro-expand-chart-button"
              onClick={() => {
                onAnalyticsEvent?.({ type: 'chart_expand_request', label: 'Evolución patrimonio' });
                setExpandedStartMonth(rangeStart);
                setExpandedEndMonth(rangeEnd);
                setIsPatrimonyExpanded(true);
              }}
            >
              {t('Ampliar gráfico')}
            </button>
          </div>
          {usePatrimonyTrendPreview && patrimonyTrendPoints.length > 0 ? (
            <PatrimonyTrendChart
              points={patrimonyTrendPoints}
              blueContributions={isDemoClosingLayout}
              onHoverMonth={(label) => onAnalyticsEvent?.({ type: 'patrimony_trend_hover', label })}
            />
          ) : renderPatrimonyChart(false)}
        </section>

        {isDemoClosingLayout ? null : closingPanel}

        {(isDemoClosingLayout ? allMovementRows.length : screenMovementCapitalSeries.length) > 0 && (
          <section className={`report-pro-panel report-pro-movements-panel${isDemoClosingLayout ? ' is-demo-movements' : ''}`} data-tour="movimientos">
            <div className="report-pro-panel-head">
              <h4>{t('Capital aportado y retirado')}</h4>
              <p>{t('Detalle de aportaciones y retiradas')}</p>
            </div>
            {isDemoClosingLayout ? (
              <div className="report-pro-benefits-filter">
                <div className="report-pro-closing-years" role="group" aria-label={t('Elegir qué movimientos ver')}>
                  {['all', ...movementYears, 'range'].map((option) => (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={option === 'all' ? !movementsYear && !movementsIsRange : option === 'range' ? movementsIsRange : movementsYear === option}
                      onClick={() => {
                        setMovementsSelection(option);
                        onAnalyticsEvent?.({ type: 'movements_period', label: option });
                      }}
                    >
                      {option === 'all' ? t('Todo') : option === 'range' ? t('Elegir periodo') : option}
                    </button>
                  ))}
                </div>
                {movementsIsRange ? (
                  <div className="report-pro-benefits-range">
                    <label>
                      <span>{t('Desde')}</span>
                      <select value={movementsFromKey} onChange={(event) => setMovementsFrom(event.target.value)}>
                        {movementMonthKeys.map((key) => <option key={key} value={key}>{monthKeyLabel(key)}</option>)}
                      </select>
                    </label>
                    <label>
                      <span>{t('Hasta')}</span>
                      <select value={movementsToKey} onChange={(event) => setMovementsTo(event.target.value)}>
                        {movementMonthKeys.map((key) => <option key={key} value={key}>{monthKeyLabel(key)}</option>)}
                      </select>
                    </label>
                  </div>
                ) : null}
                <div className="report-pro-closing-years report-pro-movement-types" role="group" aria-label={t('Elegir tipo de movimiento')}>
                  {([['all', t('Todos')], ['increment', t('Aportaciones')], ['decrement', t('Retiradas')]] as const).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      className={`is-${value}`}
                      aria-pressed={movementsType === value}
                      onClick={() => {
                        setMovementsType(value);
                        onAnalyticsEvent?.({ type: 'movements_type', label: value });
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            <div ref={isDemoClosingLayout ? movementsScrollRef : undefined} className="table-scroll report-pro-movements-scroll">
              <table className="movements-table report-pro-table">
                <thead>
                  <tr>
                    <th>{t('Fecha')}</th>
                    <th>{t('Tipo')}</th>
                    <th className="text-right">{t('Importe')}</th>
                    <th className="text-right">{t('Capital neto aportado')}</th>
                    {hasNewReportFeatures(report.clientId) ? <th className="text-right">{t('Justificante')}</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {isDemoClosingLayout && tableMovementRows.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="report-pro-movements-empty">{t('No hay movimientos con esta selección.')}</td>
                    </tr>
                  ) : null}
                  {tableMovementRows.map((mov, i) => {
                    const [yy, mm, dd] = mov.iso.split('-');
                    const isIncrement = mov.type === 'increment';
                    const { closesYear, closesRange, movementYear, totalIn, totalOut } = getMovementRowExtras(i);
                    return (
                      <React.Fragment key={`${mov.iso}-${i}`}>
                      <tr>
                        <td>{`${dd}/${mm}/${yy}`}</td>
                        <td className={isIncrement ? 'positive' : 'negative'}>
                          {isIncrement ? t('Aportación') : t('Retirada')}
                        </td>
                        <td className={`text-right ${isIncrement ? 'positive' : 'negative'}`}>
                          {isIncrement ? '+' : '-'}{formatCurrency(mov.amount ?? 0)}
                        </td>
                        <td className="text-right">{formatCurrency(mov.netCapital)}</td>
                        {hasNewReportFeatures(report.clientId) ? (
                          <td className="text-right">
                            <button
                              type="button"
                              className="report-pro-receipt-button"
                              data-tour="justificante"
                              aria-label={(isIncrement ? t('Descargar justificante de la aportación del {fecha}', { fecha: `${dd}/${mm}/${yy}` }) : t('Descargar justificante de la retirada del {fecha}', { fecha: `${dd}/${mm}/${yy}` }))}
                              onClick={() => {
                                setReceiptMovement({ iso: mov.iso, type: isIncrement ? 'increment' : 'decrement', amount: mov.amount ?? 0 });
                                onAnalyticsEvent?.({ type: 'movement_receipt_open', label: `${mov.type} ${mov.iso}` });
                              }}
                            >
                              {t('Descargar')}
                            </button>
                          </td>
                        ) : null}
                      </tr>
                      {closesYear || closesRange ? (
                        <tr className="report-pro-strong-total">
                          <td>
                            <strong>{closesRange ? t('Total del periodo') : t('Total {year}', { year: movementYear })}</strong>
                            {closesRange ? <span>{monthKeyLabel(movementsRangeStart)} – {monthKeyLabel(movementsRangeEnd)}</span> : null}
                          </td>
                          <td>{movementsType === 'all' ? t('Aportado / retirado') : movementsType === 'increment' ? t('Aportado') : t('Retirado')}</td>
                          <td className="text-right">
                            <span className="report-pro-total-lines">
                              {movementsType !== 'decrement' ? <strong className="positive">+{formatCurrency(totalIn)}</strong> : null}
                              {movementsType !== 'increment' ? <strong className="negative">-{formatCurrency(totalOut)}</strong> : null}
                            </span>
                          </td>
                          <td className="text-right">{movementsType === 'all' ? <strong>{formatCurrency(mov.netCapital)}</strong> : null}</td>
                          {hasNewReportFeatures(report.clientId) ? <td /> : null}
                        </tr>
                      ) : null}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {receiptDialog}

        {report.showContributionJourney ? (
          <ContributionJourneyModule
            report={report}
            pendingCashMovements={visiblePendingCashMovements}
            onAnalyticsEvent={onAnalyticsEvent}
          />
        ) : null}


        <section className="report-pro-waterfall-panel" data-tour="composicion" aria-label={t('Composición financiera de la cartera')} data-reveal={isDemoClosingLayout ? 'waterfall' : undefined}>
            <div className="report-pro-panel-head report-pro-waterfall-head">
              <div>
                <span className="report-pro-waterfall-eyebrow">{t('Resumen financiero')}</span>
                <h4>{t('Composición del valor actual')}</h4>
                <p>{t('Desglose claro de cómo se forma el saldo actual: capital aportado, retiradas y beneficio acumulado.')}</p>
              </div>
              <div className={`report-pro-waterfall-check ${waterfallFormulaOk ? 'is-ok' : 'is-warning'}`}>
                {waterfallFormulaOk ? t('Cuadra con el saldo actual') : t('Revisar diferencia de redondeo')}
              </div>
            </div>
            <div className="report-pro-waterfall-visual">
              <div className="report-pro-waterfall-axis" />
              <div className="report-pro-waterfall-step is-capital" style={{ '--bar-height': waterfallHeight(visibleIncrements) } as React.CSSProperties}>
                <div className="report-pro-waterfall-value">{formatCurrency(visibleIncrements)}</div>
                <div className="report-pro-waterfall-bar"><span /></div>
                <strong>{t('Capital aportado')}</strong>
                <small>{t('Todo el dinero ingresado')}</small>
              </div>
              <div className="report-pro-waterfall-connector" />
              <div className="report-pro-waterfall-step is-withdrawal" style={{ '--bar-height': waterfallHeight(visibleDecrements, 10) } as React.CSSProperties}>
                <div className="report-pro-waterfall-value negative">-{formatCurrency(visibleDecrements)}</div>
                <div className="report-pro-waterfall-bar"><span /></div>
                <strong>{t('Capital retirado')}</strong>
                <small>{t('Dinero que ya ha salido')}</small>
              </div>
              <div className="report-pro-waterfall-connector" />
              <div className="report-pro-waterfall-step is-profit" style={{ '--bar-height': waterfallHeight(report.beneficioTotal, 10) } as React.CSSProperties}>
                <div className={`report-pro-waterfall-value ${report.beneficioTotal >= 0 ? 'positive' : 'negative'}`}>{formatSignedCurrency(report.beneficioTotal)}</div>
                <div className="report-pro-waterfall-bar"><span /></div>
                <strong>{t('Beneficio acumulado')}</strong>
                <small>{t('Resultado generado')}</small>
              </div>
              <div className="report-pro-waterfall-connector is-final" />
              <div className="report-pro-waterfall-step is-total" style={{ '--bar-height': waterfallHeight(visibleBalance) } as React.CSSProperties}>
                <div className="report-pro-waterfall-value total">{formatCurrency(visibleBalance)}</div>
                <div className="report-pro-waterfall-bar"><span /></div>
                <strong>{t('Saldo actual')}</strong>
                <small>{t('Valor final de cartera')}</small>
              </div>
            </div>
            <div className="report-pro-waterfall-formula">
              <span>{formatCurrency(visibleIncrements)}</span>
              <b>-</b>
              <span>{formatCurrency(visibleDecrements)}</span>
              <b>+</b>
              <span className={report.beneficioTotal >= 0 ? 'positive' : 'negative'}>{formatSignedCurrency(report.beneficioTotal)}</span>
              <b>=</b>
              <span className="total">{formatCurrency(visibleBalance)}</span>
            </div>
        </section>

        {isDemoClosingLayout && visibleIncrements > 0 ? (
          <section className="report-pro-explain-panel" data-tour="cada100" data-reveal="explain" aria-label={t('Lo que ha hecho tu dinero')}>
            <article className="report-pro-explain-card is-invested">
              <div className="report-pro-explain-number">{explainInvestedPer100} € <small>{t('de cada 100 €')}</small></div>
              <h5>{explainInvestedPer100 > 0 ? t('De cada 100 € que pusiste, {importe} € siguen trabajando para ti', { importe: explainInvestedPer100 }) : t('Todo lo que tienes hoy es beneficio de tu inversión')}</h5>
              <div className="report-pro-explain-track" aria-hidden="true"><i style={{ '--w': `${explainInvestedPer100}%` } as React.CSSProperties} /></div>
              <div className="report-pro-explain-scale"><span>{t('Sigue invertido:')} {formatWholeEuro(explainInvested)}</span><span>{t('Pusiste:')} {formatWholeEuro(visibleIncrements)}</span></div>
              {visibleDecrements > 0 ? <p>{t('Has retirado')} {formatWholeEuro(visibleDecrements)} {t('desde el inicio.')}</p> : <p>{t('No has retirado nada: todo tu dinero sigue invertido.')}</p>}
            </article>
            <article className={`report-pro-explain-card ${explainGainPer100 >= 0 ? 'is-gain' : 'is-loss'}`}>
              <div className="report-pro-explain-number">{explainGainPer100 >= 0 ? '+' : '−'}{Math.abs(explainGainPer100)} € <small>{t('por cada 100 €')}</small></div>
              <h5>{explainGainPer100 >= 0 ? t('Has ganado {importe} € por cada 100 € que pusiste', { importe: explainGainPer100 }) : t('Has perdido {importe} € por cada 100 € que pusiste', { importe: Math.abs(explainGainPer100) })}</h5>
              <div className="report-pro-explain-track" aria-hidden="true"><i style={{ '--w': `${Math.min(100, Math.abs(explainGainPer100))}%` } as React.CSSProperties} /></div>
              <div className="report-pro-explain-scale"><span>{explainGainPer100 >= 0 ? t('Ganado') : t('Perdido')}: {formatWholeEuro(Math.abs(report.beneficioTotal))}</span><span>{pendingIncrements > 0 ? t('Pusiste hasta el último cierre') : t('Pusiste')}: {formatWholeEuro(report.incrementos)}</span></div>
              <p>{t('Es tu rentabilidad total:')} <b>{demoTotalReturn !== null ? formatSignedPercent(demoTotalReturn) : t('No aplicable')}</b>.</p>
              {pendingIncrements > 0 ? <p>{t('Lo que has aportado después del último cierre (')}{formatWholeEuro(pendingIncrements)}{t(') cuenta a partir del próximo cierre.')}</p> : null}
            </article>
          </section>
        ) : null}
        </>
        )}

        {totalReturnNotice}

      </article>
      )}
    </div>
  );
};
