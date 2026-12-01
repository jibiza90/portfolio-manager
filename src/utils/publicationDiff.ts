import type { ClientReportPayload } from './clientReport';
import type { ClientSpecialInvestment } from './specialInvestments';
import { formatCurrency, formatPercentValue } from './format';

// "Ver qué cambia": compara lo que ve hoy cada cliente (lo publicado) con lo que vera si se publica ahora.
// Solo lee: no cambia ni publica nada.

export interface PublishedOverviewLike {
  clientName?: string;
  report?: Partial<ClientReportPayload> | null;
  specialInvestments?: ClientSpecialInvestment[] | null;
}

export interface ClientPendingChanges {
  clientId: string;
  lines: string[];
}

// Por debajo de un céntimo (o de 0,01 puntos de %) es redondeo y no se enseña.
const MONEY_TOLERANCE = 0.005;
const PCT_TOLERANCE = 0.005;

// Redondeo a céntimos antes de escribir: así una diferencia de 0,000001 sale como 0 € y no como 0,00 €.
const toCents = (value?: number) => Math.round((value ?? 0) * 100) / 100 || 0;
const money = (value?: number) => formatCurrency(toCents(value));
const pct = (value?: number) => formatPercentValue(toCents(value));
const day = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const differs = (left: number | undefined, right: number | undefined, tolerance: number) =>
  Math.abs((left ?? 0) - (right ?? 0)) > tolerance;

const reportLines = (before: Partial<ClientReportPayload> | null | undefined, after: Partial<ClientReportPayload> | null | undefined) => {
  const lines: string[] = [];
  if (!after) {
    if (before) lines.push('Dejará de ver su informe.');
    return lines;
  }
  if (!before) {
    lines.push(`Primera publicación de su informe: saldo ${money(after.saldo)}.`);
    return lines;
  }

  if (differs(before.saldo, after.saldo, MONEY_TOLERANCE)) {
    lines.push(`Saldo: ${money(before.saldo)} → ${money(after.saldo)}.`);
  }

  const beforeMonths = new Map((before.monthlyStats ?? []).map((item) => [item.month, item]));
  const afterMonths = new Map((after.monthlyStats ?? []).map((item) => [item.month, item]));
  afterMonths.forEach((now, month) => {
    const old = beforeMonths.get(month);
    if (!old) {
      lines.push(`Mes nuevo, ${month}: beneficio ${money(now.profit)} (${pct(now.profitPct)}), saldo a final de mes ${money(now.endBalance)}.`);
      return;
    }
    const parts: string[] = [];
    if (differs(old.profit, now.profit, MONEY_TOLERANCE)) parts.push(`beneficio ${money(old.profit)} → ${money(now.profit)}`);
    if (differs(old.profitPct, now.profitPct, PCT_TOLERANCE)) parts.push(`rentabilidad ${pct(old.profitPct)} → ${pct(now.profitPct)}`);
    if (differs(old.endBalance, now.endBalance, MONEY_TOLERANCE)) parts.push(`saldo a final de mes ${money(old.endBalance)} → ${money(now.endBalance)}`);
    if (parts.length > 0) lines.push(`${month}: ${parts.join(' · ')}.`);
  });
  beforeMonths.forEach((_, month) => {
    if (!afterMonths.has(month)) lines.push(`${month}: deja de salir.`);
  });

  const movementKey = (item: { iso: string; type: string }) => `${item.iso}|${item.type}`;
  const movementName = (type: string) => (type === 'decrement' ? 'Retirada' : 'Aportación');
  const beforeMovements = new Map((before.movements ?? []).map((item) => [movementKey(item), item]));
  const afterMovements = new Map((after.movements ?? []).map((item) => [movementKey(item), item]));
  afterMovements.forEach((now, key) => {
    const old = beforeMovements.get(key);
    if (!old) {
      lines.push(`${movementName(now.type)} nueva del ${day(now.iso)}: ${money(now.amount)}.`);
    } else if (differs(old.amount, now.amount, MONEY_TOLERANCE)) {
      lines.push(`${movementName(now.type)} del ${day(now.iso)}: ${money(old.amount)} → ${money(now.amount)}.`);
    }
  });
  beforeMovements.forEach((old, key) => {
    if (!afterMovements.has(key)) lines.push(`${movementName(old.type)} del ${day(old.iso)} (${money(old.amount)}): deja de salir.`);
  });

  return lines;
};

const specialLines = (before: ClientSpecialInvestment[] | null | undefined, after: ClientSpecialInvestment[] | null | undefined) => {
  const lines: string[] = [];
  const beforeById = new Map((before ?? []).map((item) => [item.id, item]));
  const afterById = new Map((after ?? []).map((item) => [item.id, item]));
  afterById.forEach((now, id) => {
    const old = beforeById.get(id);
    if (!old) {
      lines.push(`Operación puntual nueva, «${now.name}»: ${money(now.amount)}.`);
      return;
    }
    const parts: string[] = [];
    if (old.name !== now.name) parts.push(`nombre «${old.name}» → «${now.name}»`);
    if (differs(old.amount, now.amount, MONEY_TOLERANCE)) parts.push(`importe ${money(old.amount)} → ${money(now.amount)}`);
    if (old.status !== now.status) parts.push(now.status === 'closed' ? `se cierra el ${day(now.closeIso ?? '')}` : 'vuelve a estar abierta');
    else if (now.status === 'closed' && old.closeIso !== now.closeIso) parts.push(`fecha de cierre ${day(old.closeIso ?? '')} → ${day(now.closeIso ?? '')}`);
    if (now.status === 'closed' && differs(old.netProfit, now.netProfit, MONEY_TOLERANCE)) {
      parts.push(`beneficio ${money(old.netProfit)} → ${money(now.netProfit)}`);
    }
    if (now.status === 'closed' && differs(old.returned, now.returned, MONEY_TOLERANCE)) {
      parts.push(`devolución ${money(old.returned)} → ${money(now.returned)}`);
    }
    if (old.startIso !== now.startIso) parts.push(`fecha ${day(old.startIso)} → ${day(now.startIso)}`);
    if (parts.length > 0) lines.push(`Operación puntual «${now.name}»: ${parts.join(' · ')}.`);
  });
  beforeById.forEach((old, id) => {
    if (!afterById.has(id)) lines.push(`Operación puntual «${old.name}»: deja de salir.`);
  });
  return lines;
};

export const buildPublicationDiff = ({
  clientIds,
  published,
  next,
  only
}: {
  clientIds: string[];
  published: Record<string, PublishedOverviewLike | null | undefined>;
  next: Record<string, PublishedOverviewLike>;
  // 'special': solo las operaciones puntuales (la pestaña que publica solo eso).
  only?: 'special';
}): ClientPendingChanges[] =>
  clientIds
    .map((clientId) => {
      const before = published[clientId];
      const after = next[clientId];
      const lines: string[] = [];
      if (only !== 'special') {
        const oldName = before?.clientName?.trim();
        const newName = after?.clientName?.trim();
        if (before?.report && oldName && newName && oldName !== newName) lines.push(`Nombre: «${oldName}» → «${newName}».`);
        lines.push(...reportLines(before?.report, after?.report));
      }
      lines.push(...specialLines(before?.specialInvestments, after?.specialInvestments));
      return { clientId, lines };
    })
    .filter((item) => item.lines.length > 0);
