import React, { useMemo, useState } from 'react';
import { formatCurrency, formatPercentValue, parseNumberEs } from '../utils/format';
import { toIso } from '../utils/recurringWithdrawals';
import {
  findConflict,
  isSpecialOpen,
  newSpecialId,
  settleParticipant,
  type SpecialInvestment,
  type SpecialInvestmentsState
} from '../utils/specialInvestments';
import './AdminWithdrawals.css';
import './AdminSpecialInvestments.css';

// Pestaña "Inversiones especiales" del admin: operaciones temporales en las que solo entran algunos clientes.
// Lo que se guarda aqui no toca el registro normal de ningun cliente.

interface Props {
  clients: Array<{ id: string; label: string }>;
  state: SpecialInvestmentsState;
  onUpdate: (change: (current: SpecialInvestmentsState) => SpecialInvestmentsState) => Promise<void>;
  error?: string | null;
  todayIso?: string;
}

type CommissionChoice = 'none' | '5' | '8' | 'other';

// Cada cliente lleva su propia comision (% sobre su beneficio).
interface ParticipantRow {
  clientId: string;
  amount: string;
  commission: CommissionChoice;
  commissionOther: string;
}

interface FormState {
  id: string | null;
  name: string;
  startIso: string;
  participants: ParticipantRow[];
}

interface CloseState {
  id: string;
  closeIso: string;
  returnPct: string;
}

const dateLabel = (iso?: string) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '—');
// "8 %" en vez de "8,00 %" (el espacio antes del % es de no separacion).
const pctLabel = (value: number) => formatPercentValue(value).replace(/,00(?=\s*%)/, '');
const signedPct = (value: number) => `${value > 0 ? '+' : ''}${formatPercentValue(value)}`;
const amountText = (value: number) => String(value).replace('.', ',');
// Cantidades en formato español (10.000,50) y porcentajes (12 / 12,5 / -3).
const parseAmount = (raw: string) => parseNumberEs(raw) ?? null;
const EMPTY_ROW: ParticipantRow = { clientId: '', amount: '', commission: 'none', commissionOther: '' };
const commissionChoice = (pct: number | null): CommissionChoice => (pct === null ? 'none' : pct === 5 ? '5' : pct === 8 ? '8' : 'other');
const commissionLabel = (pct: number | null) => (pct === null ? 'Sin comisión' : pctLabel(pct));
const parsePct = (raw: string) => {
  const text = raw.trim().replace('%', '').replace(',', '.').trim();
  if (!text) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
};

export const AdminSpecialInvestmentsView: React.FC<Props> = ({ clients, state, onUpdate, error, todayIso = toIso(new Date()) }) => {
  const [form, setForm] = useState<FormState | null>(null);
  const [closing, setClosing] = useState<CloseState | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const nameOf = (clientId: string) => clients.find((client) => client.id === clientId)?.label ?? clientId;
  const sorted = useMemo(() => [...state.investments].sort((a, b) => b.startIso.localeCompare(a.startIso)), [state.investments]);
  const open = sorted.filter(isSpecialOpen);
  const closed = sorted.filter((investment) => !isSpecialOpen(investment));

  const run = async (change: (current: SpecialInvestmentsState) => SpecialInvestmentsState) => {
    setBusy(true);
    try {
      await onUpdate(change);
      return true;
    } catch {
      return false;
    } finally {
      setBusy(false);
    }
  };

  const openNew = () => {
    setClosing(null);
    setFormError(null);
    setForm({ id: null, name: '', startIso: todayIso, participants: [{ ...EMPTY_ROW }] });
  };

  const openEdit = (investment: SpecialInvestment) => {
    setClosing(null);
    setFormError(null);
    setForm({
      id: investment.id,
      name: investment.name,
      startIso: investment.startIso,
      participants: investment.participants.map((participant) => {
        const choice = commissionChoice(participant.commissionPct);
        return {
          clientId: participant.clientId,
          amount: amountText(participant.amount),
          commission: choice,
          commissionOther: choice === 'other' && participant.commissionPct !== null ? amountText(participant.commissionPct) : ''
        };
      })
    });
  };

  const saveForm = async () => {
    if (!form) return;
    const name = form.name.trim();
    if (!name) { setFormError('Ponle un nombre.'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.startIso)) { setFormError('Elige la fecha de entrada.'); return; }
    const rows = form.participants.filter((row) => row.clientId || row.amount.trim());
    if (rows.length === 0) { setFormError('Añade al menos un cliente.'); return; }
    const participants: SpecialInvestment['participants'] = [];
    for (const row of rows) {
      if (!row.clientId) { setFormError('Elige el cliente de cada fila.'); return; }
      const amount = parseAmount(row.amount);
      if (amount === null || amount <= 0) { setFormError(`Escribe la cantidad de ${nameOf(row.clientId)}.`); return; }
      if (participants.some((participant) => participant.clientId === row.clientId)) { setFormError(`${nameOf(row.clientId)} está repetido.`); return; }
      let commissionPct: number | null = null;
      if (row.commission === '5') commissionPct = 5;
      if (row.commission === '8') commissionPct = 8;
      if (row.commission === 'other') {
        const value = parsePct(row.commissionOther);
        if (value === null || value <= 0 || value >= 100) { setFormError(`Escribe el % de comisión de ${nameOf(row.clientId)} (por ejemplo 10).`); return; }
        commissionPct = value;
      }
      participants.push({ clientId: row.clientId, amount, commissionPct });
    }
    const previous = form.id ? state.investments.find((investment) => investment.id === form.id) : undefined;
    const investment: SpecialInvestment = {
      ...(previous ?? {}),
      id: form.id ?? newSpecialId(),
      name,
      startIso: form.startIso,
      participants,
      createdAt: previous?.createdAt ?? Date.now()
    };
    if (investment.closeIso && investment.closeIso < investment.startIso) { setFormError('La fecha de entrada no puede ser posterior al cierre.'); return; }
    for (const participant of participants) {
      const conflict = findConflict(state, participant.clientId, investment);
      if (conflict) { setFormError(`${nameOf(participant.clientId)} ya está en «${conflict.name}» en esas fechas.`); return; }
    }
    setFormError(null);
    const ok = await run((current) => ({
      investments: current.investments.some((item) => item.id === investment.id)
        ? current.investments.map((item) => (item.id === investment.id ? investment : item))
        : [...current.investments, investment]
    }));
    if (ok) setForm(null);
  };

  const remove = async (investment: SpecialInvestment) => {
    if (!window.confirm(`¿Quitar «${investment.name}»? Se borra esta inversión especial y no se puede deshacer.`)) return;
    await run((current) => ({ investments: current.investments.filter((item) => item.id !== investment.id) }));
  };

  const closingInvestment = closing ? state.investments.find((investment) => investment.id === closing.id) ?? null : null;
  const closingPct = closing ? parsePct(closing.returnPct) : null;
  const preview = closingInvestment && closingPct !== null
    ? closingInvestment.participants.map((participant) => ({ participant, settlement: settleParticipant(participant.amount, closingPct, participant.commissionPct) }))
    : [];

  const confirmClose = async () => {
    if (!closing || !closingInvestment) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(closing.closeIso)) { setFormError('Elige la fecha de cierre.'); return; }
    if (closing.closeIso < closingInvestment.startIso) { setFormError('El cierre no puede ser anterior a la entrada.'); return; }
    if (closingPct === null || closingPct <= -100) { setFormError('Escribe la rentabilidad de la operación (por ejemplo 12 o -3).'); return; }
    const target = { ...closingInvestment, closeIso: closing.closeIso, returnPct: closingPct };
    for (const participant of target.participants) {
      const conflict = findConflict(state, participant.clientId, target);
      if (conflict) { setFormError(`${nameOf(participant.clientId)} ya está en «${conflict.name}» en esas fechas.`); return; }
    }
    setFormError(null);
    const ok = await run((current) => ({ investments: current.investments.map((item) => (item.id === target.id ? target : item)) }));
    if (ok) setClosing(null);
  };

  const reopen = async (investment: SpecialInvestment) => {
    if (!window.confirm(`¿Reabrir «${investment.name}»? Se quita el cierre y la rentabilidad.`)) return;
    await run((current) => ({
      investments: current.investments.map((item) => {
        if (item.id !== investment.id) return item;
        const { closeIso: _closeIso, returnPct: _returnPct, ...rest } = item;
        return rest;
      })
    }));
  };

  const total = (investment: SpecialInvestment) => investment.participants.reduce((sum, participant) => sum + participant.amount, 0);

  return (
    <div className="glass-card fade-in aw-root si-root">
      <div className="aw-head">
        <h2>Inversiones especiales</h2>
        <button type="button" className="info-add-btn aw-add" onClick={openNew} disabled={busy}>+ Nueva inversión especial</button>
      </div>
      {error ? <p className="aw-error" role="alert">{error}</p> : null}

      {form ? (
        <section className="aw-card" aria-label={form.id ? 'Modificar inversión especial' : 'Nueva inversión especial'}>
          <h3>{form.id ? 'Modificar inversión especial' : 'Nueva inversión especial'}</h3>
          <form className="aw-form si-form" onSubmit={(event) => { event.preventDefault(); void saveForm(); }}>
            <label>
              <span>Nombre</span>
              <input value={form.name} placeholder="Caída noviembre 2026" onChange={(event) => setForm({ ...form, name: event.target.value })} />
            </label>
            <label>
              <span>Fecha de entrada</span>
              <input type="date" value={form.startIso} onChange={(event) => setForm({ ...form, startIso: event.target.value })} />
            </label>
            <div className="si-participants">
              <span className="si-participants-title">Clientes que entran · la comisión es un % de su beneficio</span>
              {form.participants.map((row, index) => (
                <div className={`si-participant${row.commission === 'other' ? ' has-other' : ''}`} key={index}>
                  <select
                    aria-label={`Cliente ${index + 1}`}
                    value={row.clientId}
                    onChange={(event) => setForm({ ...form, participants: form.participants.map((item, i) => (i === index ? { ...item, clientId: event.target.value } : item)) })}
                  >
                    <option value="">Elige un cliente…</option>
                    {clients.map((client) => <option key={client.id} value={client.id}>{client.label}</option>)}
                  </select>
                  <input
                    aria-label={`Cantidad del cliente ${index + 1} (€)`}
                    inputMode="decimal"
                    value={row.amount}
                    placeholder="Cantidad (€)"
                    onChange={(event) => setForm({ ...form, participants: form.participants.map((item, i) => (i === index ? { ...item, amount: event.target.value } : item)) })}
                  />
                  <select
                    aria-label={`Comisión del cliente ${index + 1}`}
                    value={row.commission}
                    onChange={(event) => setForm({ ...form, participants: form.participants.map((item, i) => (i === index ? { ...item, commission: event.target.value as CommissionChoice } : item)) })}
                  >
                    <option value="none">Sin comisión</option>
                    <option value="5">Comisión 5 %</option>
                    <option value="8">Comisión 8 %</option>
                    <option value="other">Otro %</option>
                  </select>
                  {row.commission === 'other' ? (
                    <input
                      aria-label={`% de comisión del cliente ${index + 1}`}
                      inputMode="decimal"
                      value={row.commissionOther}
                      placeholder="% (ej. 10)"
                      onChange={(event) => setForm({ ...form, participants: form.participants.map((item, i) => (i === index ? { ...item, commissionOther: event.target.value } : item)) })}
                    />
                  ) : null}
                  <button
                    type="button"
                    className="aw-ghost is-danger"
                    aria-label={`Quitar cliente ${index + 1}`}
                    onClick={() => setForm({ ...form, participants: form.participants.filter((_, i) => i !== index) })}
                  >
                    Quitar
                  </button>
                </div>
              ))}
              <button type="button" className="aw-ghost si-add-client" onClick={() => setForm({ ...form, participants: [...form.participants, { ...EMPTY_ROW }] })}>+ Añadir cliente</button>
            </div>

            {formError ? <p className="aw-error" role="alert">{formError}</p> : null}
            <div className="aw-form-actions">
              <button type="button" className="aw-ghost" onClick={() => { setForm(null); setFormError(null); }}>Cancelar</button>
              <button type="submit" className="info-add-btn aw-save" disabled={busy}>{form.id ? 'Guardar cambios' : 'Crear'}</button>
            </div>
          </form>
        </section>
      ) : null}

      <section className="aw-card" aria-labelledby="si-open-title">
        <h3 id="si-open-title">Abiertas</h3>
        {open.length === 0 ? <p className="aw-empty">No hay ninguna inversión especial abierta.</p> : open.map((investment) => (
          <article className="si-item" key={investment.id}>
            <div className="si-item-head">
              <div>
                <strong>{investment.name}</strong>
                <span>Entrada {dateLabel(investment.startIso)}</span>
              </div>
              <div className="aw-actions">
                <button type="button" className="aw-ghost" onClick={() => openEdit(investment)} disabled={busy}>Modificar</button>
                <button type="button" className="info-add-btn" onClick={() => { setForm(null); setFormError(null); setClosing({ id: investment.id, closeIso: todayIso, returnPct: '' }); }} disabled={busy}>Cerrar inversión</button>
                <button type="button" className="aw-ghost is-danger" onClick={() => { void remove(investment); }} disabled={busy}>Quitar</button>
              </div>
            </div>

            {closing?.id === investment.id ? (
              <div className="si-close">
                <div className="aw-form si-form">
                  <label>
                    <span>Fecha de cierre</span>
                    <input type="date" value={closing.closeIso} onChange={(event) => setClosing({ ...closing, closeIso: event.target.value })} />
                  </label>
                  <label>
                    <span>Rentabilidad de la operación (%)</span>
                    <input inputMode="decimal" value={closing.returnPct} placeholder="12" onChange={(event) => setClosing({ ...closing, returnPct: event.target.value })} />
                  </label>
                </div>
                {preview.length ? (
                  <div className="aw-table-wrap">
                    <table className="aw-table">
                      <thead><tr><th>Cliente</th><th className="is-num">Capital</th><th className="is-num">Beneficio</th><th className="is-num">Comisión</th><th className="is-num">Se devuelve</th></tr></thead>
                      <tbody>
                        {preview.map(({ participant, settlement }) => (
                          <tr key={participant.clientId}>
                            <td><strong>{nameOf(participant.clientId)}</strong></td>
                            <td className="is-num">{formatCurrency(settlement.amount)}</td>
                            <td className="is-num">{formatCurrency(settlement.profit)}</td>
                            <td className="is-num">{settlement.commission > 0 ? `${formatCurrency(settlement.commission)} (${pctLabel(participant.commissionPct ?? 0)})` : '—'}</td>
                            <td className="is-num"><strong>{formatCurrency(settlement.returned)}</strong></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}
                {formError ? <p className="aw-error" role="alert">{formError}</p> : null}
                <div className="aw-form-actions">
                  <button type="button" className="aw-ghost" onClick={() => { setClosing(null); setFormError(null); }}>Cancelar</button>
                  <button type="button" className="info-add-btn aw-save" onClick={() => { void confirmClose(); }} disabled={busy}>Confirmar cierre</button>
                </div>
              </div>
            ) : null}

            <div className="aw-table-wrap">
              <table className="aw-table">
                <thead><tr><th>Cliente</th><th className="is-num">Capital</th><th className="is-num">Comisión</th></tr></thead>
                <tbody>
                  {investment.participants.map((participant) => (
                    <tr key={participant.clientId}>
                      <td><strong>{nameOf(participant.clientId)}</strong></td>
                      <td className="is-num">{formatCurrency(participant.amount)}</td>
                      <td className="is-num">{commissionLabel(participant.commissionPct)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr><td><strong>Total · {investment.participants.length} {investment.participants.length === 1 ? 'cliente' : 'clientes'}</strong></td><td className="is-num"><strong>{formatCurrency(total(investment))}</strong></td><td /></tr>
                </tfoot>
              </table>
            </div>
          </article>
        ))}
      </section>

      <section className="aw-card" aria-labelledby="si-closed-title">
        <h3 id="si-closed-title">Cerradas</h3>
        {closed.length === 0 ? <p className="aw-empty">Todavía no hay inversiones especiales cerradas.</p> : closed.map((investment) => {
          const rows = investment.participants.map((participant) => ({ participant, settlement: settleParticipant(participant.amount, investment.returnPct ?? 0, participant.commissionPct) }));
          const sum = (key: 'amount' | 'profit' | 'commission' | 'returned') => rows.reduce((acc, row) => acc + row.settlement[key], 0);
          return (
            <article className="si-item" key={investment.id}>
              <div className="si-item-head">
                <div>
                  <strong>{investment.name}</strong>
                  <span>{dateLabel(investment.startIso)} – {dateLabel(investment.closeIso)} · Rentabilidad {signedPct(investment.returnPct ?? 0)}</span>
                </div>
                <div className="aw-actions">
                  <button type="button" className="aw-ghost" onClick={() => { void reopen(investment); }} disabled={busy}>Reabrir</button>
                </div>
              </div>
              <div className="aw-table-wrap">
                <table className="aw-table">
                  <thead><tr><th>Cliente</th><th className="is-num">Capital</th><th className="is-num">Beneficio</th><th className="is-num">Comisión</th><th className="is-num">Devuelto</th></tr></thead>
                  <tbody>
                    {rows.map(({ participant, settlement }) => (
                      <tr key={participant.clientId}>
                        <td><strong>{nameOf(participant.clientId)}</strong></td>
                        <td className="is-num">{formatCurrency(settlement.amount)}</td>
                        <td className="is-num">{formatCurrency(settlement.profit)}</td>
                        <td className="is-num">{settlement.commission > 0 ? `${formatCurrency(settlement.commission)} (${pctLabel(participant.commissionPct ?? 0)})` : '—'}</td>
                        <td className="is-num">{formatCurrency(settlement.returned)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td><strong>Total</strong></td>
                      <td className="is-num"><strong>{formatCurrency(sum('amount'))}</strong></td>
                      <td className="is-num"><strong>{formatCurrency(sum('profit'))}</strong></td>
                      <td className="is-num"><strong>{sum('commission') > 0 ? formatCurrency(sum('commission')) : '—'}</strong></td>
                      <td className="is-num"><strong>{formatCurrency(sum('returned'))}</strong></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </article>
          );
        })}
      </section>
    </div>
  );
};
