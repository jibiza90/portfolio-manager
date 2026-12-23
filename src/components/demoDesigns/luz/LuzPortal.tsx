import React, { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import './luz.css';
import { useLang } from '../../../i18n';
import { formatMonthInSentence } from '../../../utils/dateLabels';
import { PortalShellContext } from '../portalShell';
import type { PortalDesignModel } from '../portalModel';
import { LuzStair } from './LuzStair';
import {
  BenefitsSection, CapitalSection, ClosingSection, ExplainSection, JourneySection, MonthlySection, MovementsSection,
  PatrimonySection, PendingSection, PeriodSection, ReturnsSection, WaterfallSection
} from './LuzSections';

// Diseño "Luz" (solo demo1). La portada responde a lo que el cliente viene a mirar: cuanto tiene y como ha ido el mes.
// Lo demas esta detras de puertas grandes, una cosa en cada sitio. Aqui no se calcula nada: todo llega en "model".

type Room = 'inicio' | 'meses' | 'dinero' | 'documentos' | 'detalle' | 'puntuales';
type Props = { model: PortalDesignModel };

const ROOM_TITLES: Record<Exclude<Room, 'inicio'>, string> = {
  meses: 'Mis meses',
  dinero: 'Mis aportaciones y retiradas',
  documentos: 'Mis documentos',
  detalle: 'Más detalle',
  puntuales: 'Operaciones puntuales'
};
const isRoom = (value: unknown): value is Exclude<Room, 'inicio'> => typeof value === 'string' && value in ROOM_TITLES;
const roomInHistory = (state: unknown): Room => {
  const value = (state as { lzRoom?: unknown } | null)?.lzRoom;
  return isRoom(value) ? value : 'inicio';
};
const tone = (value: number) => (value >= 0 ? 'is-up' : 'is-down');

// Las habitaciones entran en el historial del navegador: el boton o el gesto de "atras" vuelve al inicio, no sale de la web.
const useRoom = (onChange: (room: Room) => void) => {
  const [room, setRoom] = useState<Room>('inicio');
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const homeScroll = useRef(0);
  useEffect(() => {
    if (roomInHistory(window.history.state) !== 'inicio') window.history.replaceState({ ...window.history.state, lzRoom: undefined }, '');
    const onPop = (event: PopStateEvent) => {
      const next = roomInHistory(event.state);
      setRoom(next);
      onChangeRef.current(next);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const open = useCallback((next: Exclude<Room, 'inicio'>) => {
    const moving = roomInHistory(window.history.state) !== 'inicio';
    if (!moving) homeScroll.current = window.scrollY;
    window.history[moving ? 'replaceState' : 'pushState']({ ...window.history.state, lzRoom: next }, '');
    setRoom(next);
    onChangeRef.current(next);
  }, []);
  const close = useCallback(() => {
    if (roomInHistory(window.history.state) !== 'inicio') window.history.back();
    else {
      setRoom('inicio');
      onChangeRef.current('inicio');
    }
  }, []);
  return { room, open, close, homeScroll };
};

// Las tablas se quedan como tabla mientras caben; si alguna no cabe (pantalla estrecha, letra grande o importes largos),
// sus filas pasan a fichas. Se mide de verdad en vez de adivinarlo por el ancho de la pantalla.
const useFittingTables = (rootRef: React.RefObject<HTMLDivElement>) => {
  const measure = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    root.classList.remove('is-narrow');
    const tooWide = root.offsetWidth < 700 || Array.from(root.querySelectorAll<HTMLElement>('.lz-table'))
      .some((table) => table.offsetWidth > (table.parentElement?.clientWidth ?? 0) + 1);
    root.classList.toggle('is-narrow', tooWide);
  }, [rootRef]);
  useLayoutEffect(measure);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    let width = root.offsetWidth;
    const observer = new ResizeObserver(() => {
      if (root.offsetWidth === width) return;
      width = root.offsetWidth;
      measure();
    });
    observer.observe(root);
    void document.fonts.ready.then(measure);
    return () => observer.disconnect();
  }, [measure, rootRef]);
};

// ---------------------------------------------------------------- Portada
const Headline: React.FC<Props> = ({ model }) => {
  const { t } = useLang();
  const { summary, fmt, header, months } = model;
  const pending = summary.pendingRows.length > 0;
  const month = months.length > 0 ? formatMonthInSentence(months[months.length - 1].month.month) : summary.latestMonthLabel;
  const won = summary.lastMonthProfit >= 0;
  return (
    <div>
      <p className="lz-headline-date">{t('Posición a')} <time>{header.dateLabel}</time></p>
      <h1>
        <span>Tienes</span>
        <strong>{fmt.currency(summary.balance)}</strong>
      </h1>
      <p className="lz-headline-month">
        En {month} has {won ? 'ganado' : 'perdido'} <b className={tone(summary.lastMonthProfit)}>{fmt.currency(Math.abs(summary.lastMonthProfit))}</b>
        {' '}<span>({fmt.signedPercent(summary.lastMonthReturn)})</span>
      </p>
      {pending ? <p className="lz-headline-note">Incluye los movimientos posteriores al último cierre.</p> : null}
    </div>
  );
};

const MonthPanel: React.FC<Props & { selected: number; onSelect: (index: number) => void; onDetail: () => void }> = ({ model, selected, onSelect, onDetail }) => {
  const { t } = useLang();
  const { months, fmt } = model;
  const row = months[selected];
  return (
    <div className="lz-month">
      <button type="button" className="lz-month-step is-back" disabled={selected === 0} onClick={() => onSelect(selected - 1)}>Mes anterior</button>
      <div className="lz-month-card" aria-live="polite">
        <h2><i aria-hidden="true" />{fmt.month(row.month.month)}</h2>
        <dl>
          <div><dt>{t('Saldo al cierre')}</dt><dd>{fmt.currency(row.balance)}</dd></div>
          <div><dt>{t('Beneficio del mes')}</dt><dd className={tone(row.profit)}>{fmt.signedCurrency(row.profit)}</dd></div>
          <div><dt>{t('Rentabilidad')}</dt><dd className={tone(row.returnPct)}>{fmt.signedPercent(row.returnPct)}</dd></div>
          {row.increments > 0 ? <div><dt>{t('Aportaciones')}</dt><dd>+{fmt.currency(row.increments)}</dd></div> : null}
          {row.decrements > 0 ? <div><dt>{t('Retiradas')}</dt><dd>-{fmt.currency(row.decrements)}</dd></div> : null}
        </dl>
        <button type="button" className="lz-link" onClick={onDetail}>Ver este mes con detalle</button>
      </div>
      <button type="button" className="lz-month-step is-next" disabled={selected === months.length - 1} onClick={() => onSelect(selected + 1)}>Mes siguiente</button>
    </div>
  );
};

const Doors: React.FC<Props & { onOpen: (room: Exclude<Room, 'inicio'>) => void }> = ({ model, onOpen }) => {
  const { months, fmt, movements, account } = model;
  const shell = useContext(PortalShellContext);
  const main: Array<{ id: Exclude<Room, 'inicio'>; text: string }> = [];
  if (months.length > 0) {
    main.push({
      id: 'meses',
      text: months.length === 1 ? `El cierre de ${fmt.month(months[0].month.month)}` : `Los ${months.length} cierres, desde ${formatMonthInSentence(months[0].month.month)}`
    });
  }
  if (movements.count > 0) main.push({ id: 'dinero', text: 'Todos los movimientos, con su justificante' });
  if (shell) main.push({ id: 'documentos', text: shell.fiscal.show ? 'Tu informe en PDF y la información fiscal' : 'Tu informe en PDF' });
  return (
    <nav className="lz-doors" aria-label="Qué quieres ver">
      <div className={`lz-doors-main has-${main.length}`}>
        {main.map((door) => (
          <button key={door.id} type="button" className="lz-door" onClick={() => onOpen(door.id)}>
            <strong>{ROOM_TITLES[door.id]}</strong>
            <span>{door.text}</span>
          </button>
        ))}
      </div>
      <div className="lz-doors-more">
        {account.hasSpecial ? <button type="button" className="lz-button" onClick={() => onOpen('puntuales')}>{ROOM_TITLES.puntuales}</button> : null}
        <button type="button" className="lz-button" onClick={() => onOpen('detalle')}>Ver más detalle</button>
      </div>
    </nav>
  );
};

const Documents: React.FC<Props & { onReceipts: () => void }> = ({ model, onReceipts }) => {
  const { t } = useLang();
  const shell = useContext(PortalShellContext);
  if (!shell) return null;
  const { pdf, fiscal } = shell;
  return (
    <section className="lz-documents" data-analytics-section="Documentos">
      <article>
        <h2 className="lz-section-title">Informe de tu cartera</h2>
        <p className="lz-section-text">El informe completo, para guardar o imprimir.</p>
        <button type="button" className="lz-button is-primary" onClick={pdf.onDownload} disabled={pdf.disabled} title={pdf.title}>
          {pdf.busy ? t('Generando PDF...') : t('Descargar PDF')}
        </button>
      </article>
      {fiscal.show ? (
        <article>
          <h2 className="lz-section-title">{t('Información fiscal')}</h2>
          <p className="lz-section-text">{t('Informe anual de rendimientos')}</p>
          <button type="button" className="lz-button is-primary" data-tour="fiscal" aria-label={t('Información fiscal')} onClick={fiscal.onOpen}>Abrir</button>
        </article>
      ) : null}
      {model.movements.count > 0 ? (
        <article>
          <h2 className="lz-section-title">Justificantes</h2>
          <p className="lz-section-text">Uno por cada aportación y cada retirada.</p>
          <button type="button" className="lz-button is-primary" onClick={onReceipts}>Ver justificantes</button>
        </article>
      ) : null}
    </section>
  );
};

const RoomFrame: React.FC<{ room: Exclude<Room, 'inicio'>; onBack: (() => void) | null; children: React.ReactNode }> = ({ room, onBack, children }) => {
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (onBack) titleRef.current?.focus({ preventScroll: true });
    // Solo al entrar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="lz-room">
      {onBack ? (
        <div className="lz-back"><button type="button" onClick={onBack}>Volver al inicio</button></div>
      ) : null}
      <h1 ref={titleRef} tabIndex={-1} className="lz-room-title">{ROOM_TITLES[room]}</h1>
      {children}
    </div>
  );
};

const LuzPortal: React.FC<Props & { rootRef: React.RefObject<HTMLDivElement>; onMounted?: () => void }> = ({ model, rootRef, onMounted }) => {
  const shell = useContext(PortalShellContext);
  const touring = shell?.touring ?? false;
  const { room, open, close, homeScroll } = useRoom((next) => {
    model.track('luz_room', next === 'inicio' ? 'Inicio' : ROOM_TITLES[next]);
    if (model.account.hasSpecial && (next === 'puntuales') !== (model.account.view === 'special')) {
      model.account.choose(next === 'puntuales' ? 'special' : 'normal');
    }
  });
  useFittingTables(rootRef);
  const [chosen, setChosen] = useState<string | null>(null);
  const { months } = model;
  const found = months.findIndex((row) => row.monthKey === chosen);
  const selected = found >= 0 ? found : months.length - 1;
  const select = (index: number) => {
    const row = months[index];
    if (!row || index === selected) return;
    setChosen(row.monthKey);
    model.track('luz_month', model.fmt.month(row.month.month));
  };

  // Al cambiar de sitio se vuelven a enganchar los globos de ayuda y las estadisticas de lectura de la pagina.
  const onMountedRef = useRef(onMounted);
  onMountedRef.current = onMounted;
  const [jumpTo, setJumpTo] = useState<string | null>(null);
  useEffect(() => {
    onMountedRef.current?.();
    if (jumpTo) {
      document.getElementById(`lz-close-${jumpTo}`)?.scrollIntoView({ block: 'start' });
      setJumpTo(null);
      return;
    }
    window.scrollTo(0, room === 'inicio' ? homeScroll.current : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room, touring]);

  const openMonth = () => {
    const row = months[selected];
    model.closing.chooseYear('all');
    if (!model.detail.isOpen('monthly', row.monthKey)) model.detail.toggle(row.monthKey, 'monthly');
    setJumpTo(row.monthKey);
    open('meses');
  };

  const show = (name: Room) => touring || room === name;
  const back = touring ? null : close;
  return (
    <div ref={rootRef} className="lz-portal" data-room={touring ? 'todo' : room}>
      {show('inicio') ? (
        <div className="lz-home">
          <section className="lz-hero" data-tour="resumen" data-analytics-section="Resumen principal">
            {months.length > 0 ? (
              <>
                <LuzStair model={model} selected={selected} onSelect={select} headline={<Headline model={model} />} />
                <MonthPanel model={model} selected={selected} onSelect={select} onDetail={openMonth} />
              </>
            ) : <div className="lz-headline"><Headline model={model} /></div>}
          </section>
          <PendingSection model={model} />
          <Doors model={model} onOpen={open} />
        </div>
      ) : null}
      {show('meses') && months.length > 0 ? <RoomFrame room="meses" onBack={back}><ClosingSection model={model} /></RoomFrame> : null}
      {show('detalle') ? (
        <RoomFrame room="detalle" onBack={back}>
          <CapitalSection model={model} />
          <WaterfallSection model={model} />
          <ReturnsSection model={model} />
          <ExplainSection model={model} />
          <PeriodSection model={model} />
          <MonthlySection model={model} />
          <PatrimonySection model={model} />
          <BenefitsSection model={model} />
        </RoomFrame>
      ) : null}
      {show('dinero') && model.movements.count > 0 ? (
        <RoomFrame room="dinero" onBack={back}>
          <MovementsSection model={model} />
          <JourneySection model={model} />
        </RoomFrame>
      ) : null}
      {show('documentos') && shell ? <RoomFrame room="documentos" onBack={back}><Documents model={model} onReceipts={() => open('dinero')} /></RoomFrame> : null}
      {show('puntuales') && model.account.hasSpecial ? <RoomFrame room="puntuales" onBack={back}><div className="lz-special">{model.account.specialPanel}</div></RoomFrame> : null}
    </div>
  );
};

export default LuzPortal;
