import type React from 'react';
import type { ReportData } from '../../services/reportLinks';
import type { PatrimonyTrendPoint } from '../PatrimonyTrendChart';
import type { ViewportTooltipPlacement } from '../../utils/viewportTooltip';

// Lo que la pagina actual (ReportView) ya ha calculado y se pasa tal cual a los diseños de demo1.
// Los diseños no calculan nada: solo cambian como se ve. Las funciones son las mismas que usa la pantalla actual.

export type MonthStat = ReportData['monthlyStats'][number];
export type MonthBreakdown = NonNullable<ReportData['contributionBreakdowns']>[number];
export type DetailSource = 'benefits' | 'monthly';

export interface PortalFormatters {
  currency: (value: number) => string;
  signedCurrency: (value: number) => string;
  signedPercent: (value: number) => string;
  percent: (value: number) => string;
  wholeEuro: (value: number) => string;
  shortDate: (iso: string) => string;
  month: (label: string) => string;
  chartMonth: (label: string) => string;
  monthRange: (from: string, to: string) => string;
  monthKey: (key: string) => string;
}

export interface MonthBreakdownDetail {
  visibleInitialPct: number;
  visibleInitialProfit: number;
  withdrawals: NonNullable<MonthBreakdown['withdrawals']>;
  openingCapital: number;
  totalContributions: number;
  totalWithdrawals: number;
  explainedTotalProfit: number;
}

export interface ClosingRow {
  month: MonthStat;
  monthKey: string;
  year: string;
  opening: number;
  increments: number;
  decrements: number;
  profit: number;
  returnPct: number;
  balance: number;
  breakdown?: MonthBreakdown;
}

export interface ClosingRowExtras {
  movementTag: string;
  yearSummary: {
    isComplete: boolean;
    opening: number;
    increments: number;
    decrements: number;
    profit: number;
    returnPct: number;
    balance: number;
  } | null;
}

export interface BenefitRow {
  month: MonthStat;
  monthKey: string;
  year: string;
  profit: number;
  running: number;
  closesYear: boolean;
  yearMonths: MonthStat[];
  isLast: boolean;
}

export interface BenefitRowExtras {
  breakdown?: MonthBreakdown;
  returnPct: number;
  showRangeTotal: boolean;
  totalProfit: number;
  totalReturn: number;
}

export interface CapitalMovementRow {
  iso: string;
  type: string;
  amount: number;
  netCapital: number;
}

export interface MovementRowExtras {
  closesYear: boolean;
  closesRange: boolean;
  movementYear: string;
  totalIn: number;
  totalOut: number;
}

export interface PendingRow {
  iso: string;
  type: 'increment' | 'decrement';
  amount: number;
  balance: number;
}

export interface SimpleMovement {
  iso: string;
  type: string;
  amount: number;
}

export type TooltipTone = 'dark' | 'light' | 'warm';

export interface PortalDesignModel {
  report: ReportData;
  fmt: PortalFormatters;
  track: (type: string, label: string, metadata?: Record<string, string | number | boolean>) => void;
  tooltip: {
    show: (anchor: Element, content: React.ReactNode, options?: { tone?: TooltipTone; preferredPlacement?: ViewportTooltipPlacement; maxWidth?: number }) => void;
    hide: (anchor?: Element, immediate?: boolean) => void;
  };
  header: { dateLabel: string; clientCode: string; clientName: string };
  account: {
    hasSpecial: boolean;
    view: 'normal' | 'special';
    choose: (view: 'normal' | 'special') => void;
    specialPanel: React.ReactNode;
  };
  summary: {
    balance: number;
    pendingRows: PendingRow[];
    pendingBalanceTooltip: React.ReactNode;
    latestMonthLabel: string;
    latestPublishedCloseLabel: string;
    lastMonthReturn: number;
    lastMonthProfit: number;
  };
  capital: {
    increments: number;
    decrements: number;
    netCapital: number;
    profit: number;
    twrPct: number;
    totalReturn: number | null;
    showNewCalculation: boolean;
    openNewCalculation: () => void;
    firstRegisteredDateLabel: string;
    contributionMovements: SimpleMovement[];
    withdrawalMovements: SimpleMovement[];
  };
  note: { exampleTooltip: React.ReactNode };
  closing: {
    years: string[];
    selectedYear: string;
    chooseYear: (year: string) => void;
    rows: ClosingRow[];
    extras: (index: number) => ClosingRowExtras;
  };
  // Todos los cierres, sin el filtro de año (la escalera de la portada).
  months: ClosingRow[];
  detail: {
    isOpen: (source: DetailSource, monthKey: string) => boolean;
    toggle: (monthKey: string, source: DetailSource) => void;
    get: (month: MonthStat, breakdown: MonthBreakdown) => MonthBreakdownDetail;
  };
  period: {
    preset: string;
    setPreset: (value: string) => void;
    start: string;
    setStart: (value: string) => void;
    end: string;
    setEnd: (value: string) => void;
    options: Array<{ key: string; label: string }>;
    startBalance: number;
    endBalance: number;
    profit: number;
    returnPct: number;
    increments: number;
    decrements: number;
    netCapital: number;
  };
  chart: {
    view: 'return' | 'profit' | 'balance' | 'general';
    setView: (view: 'return' | 'profit' | 'balance' | 'general') => void;
    hasGeneral: boolean;
    title: string;
    subtitle: string;
    months: MonthStat[];
    value: (month: MonthStat) => number;
    formatValue: (value: number) => string;
    formatTooltip: (value: number) => string;
    hasNegative: boolean;
    maxAbs: number;
    showTooltip: (anchor: Element, month: string, value: number) => void;
    trackPoint: (month: string, value: number) => void;
    visibilityRef: React.RefObject<HTMLDivElement>;
  };
  benefits: {
    selection: string;
    choose: (option: string) => void;
    years: string[];
    year: string | null;
    isRange: boolean;
    fromKey: string;
    toKey: string;
    setFrom: (value: string) => void;
    setTo: (value: string) => void;
    monthOptions: Array<{ key: string; label: string }>;
    rows: BenefitRow[];
    months: MonthStat[];
    maxProfit: number;
    extras: (row: BenefitRow) => BenefitRowExtras;
    hasBreakdowns: boolean;
  };
  patrimony: {
    points: PatrimonyTrendPoint[];
    onHover: (label: string) => void;
    openExpanded: () => void;
    legacyChart: () => React.ReactNode;
  };
  movements: {
    count: number;
    years: string[];
    selection: string;
    choose: (option: string) => void;
    year: string | null;
    isRange: boolean;
    monthKeys: string[];
    fromKey: string;
    toKey: string;
    setFrom: (value: string) => void;
    setTo: (value: string) => void;
    type: 'all' | 'increment' | 'decrement';
    setType: (value: 'all' | 'increment' | 'decrement') => void;
    rows: CapitalMovementRow[];
    rangeStart: string;
    rangeEnd: string;
    extras: (index: number) => MovementRowExtras;
    openReceipt: (row: CapitalMovementRow) => void;
  };
  journey: React.ReactNode;
  waterfall: {
    increments: number;
    decrements: number;
    profit: number;
    balance: number;
    height: (value: number, min?: number) => string;
    ok: boolean;
  };
  explain: {
    show: boolean;
    investedPer100: number;
    invested: number;
    gainPer100: number;
    totalReturn: number | null;
    pendingIncrements: number;
    incrementsAtClose: number;
    increments: number;
    decrements: number;
    profit: number;
  };
}
