import React, { useEffect, useMemo, useState } from 'react';
import './cpd-base.css';
import { useLang } from '../../i18n';
import type { PortalDesignId } from './portalDesigns';
import type { PortalDesignModel } from './portalModel';
import { getInitials, prefersReducedMotion, useDesignStyles, useDocumentDesign } from './designHooks';
import { HeroSection, SECTION_COMPONENTS, type SectionId } from './PortalSections';

// Diseños nuevos del area de cliente (solo demo1). Todo el contenido sale de "model", que llega ya calculado
// desde la pagina actual. Cada diseño solo decide el orden de las secciones y su aspecto (su propio CSS).

interface Group {
  id: string;
  title?: string;
  sections: Array<Exclude<SectionId, 'hero'>>;
}

const STANDARD_ORDER: Group[] = [{
  id: 'informe',
  sections: ['pending', 'kpis', 'note', 'capital', 'closing', 'period', 'monthly', 'benefits', 'patrimony', 'movements', 'journey', 'waterfall', 'explain']
}];

// Diseño 5: el mismo contenido agrupado en cuatro capitulos, con un indice siempre a mano.
// El filtro de periodo sigue encima de todo lo que filtra («gráficos, tablas, resultados y movimientos de abajo»).
const LIBRE_CHAPTERS: Group[] = [
  { id: 'posicion', title: 'Mi posición', sections: ['pending', 'kpis', 'note', 'capital', 'waterfall', 'explain'] },
  { id: 'meses', title: 'Cierres', sections: ['closing'] },
  { id: 'evolucion', title: 'Evolución', sections: ['period', 'monthly', 'benefits', 'patrimony'] },
  { id: 'movimientos', title: 'Movimientos', sections: ['movements', 'journey'] }
];

const GROUPS: Record<Exclude<PortalDesignId, 'actual'>, Group[]> = {
  mejorado: STANDARD_ORDER,
  ginebra: STANDARD_ORDER,
  editorial: STANDARD_ORDER,
  club: STANDARD_ORDER,
  libre: LIBRE_CHAPTERS
};

// Linea fina del patrimonio bajo el saldo (Diseño 5). Solo dibuja los saldos de cierre que ya hay.
const Horizon: React.FC<{ model: PortalDesignModel }> = ({ model }) => {
  const values = model.patrimony.points.map((point) => point.balance);
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1, max - min);
  const points = values.map((value, index) => `${(index / (values.length - 1)) * 1000},${92 - ((value - min) / span) * 84}`).join(' ');
  const last = points.split(' ').pop()?.split(',') ?? ['1000', '8'];
  return (
    <svg className="cpd-horizon" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
      <polyline points={points} pathLength={1} />
      <circle cx={last[0]} cy={last[1]} r="5" />
    </svg>
  );
};

const ChapterIndex: React.FC<{ groups: Group[] }> = ({ groups }) => {
  const { t } = useLang();
  const [active, setActive] = useState(groups[0]?.id ?? '');
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.filter((entry) => entry.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (visible) setActive(visible.target.id.replace('cpd-chapter-', ''));
    }, { rootMargin: '-30% 0px -60% 0px' });
    groups.forEach((group) => {
      const element = document.getElementById(`cpd-chapter-${group.id}`);
      if (element) observer.observe(element);
    });
    return () => observer.disconnect();
  }, [groups]);
  return (
    <nav className="cpd-chapters" aria-label={t('Índice')}>
      {groups.map((group, index) => (
        <button
          key={group.id}
          type="button"
          aria-current={active === group.id ? 'true' : undefined}
          onClick={() => {
            setActive(group.id);
            document.getElementById(`cpd-chapter-${group.id}`)?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
          }}
        >
          <span className="cpd-chapters-number" aria-hidden="true">{index + 1}</span>
          <span className="cpd-chapters-label">{group.title ? t(group.title) : ''}</span>
        </button>
      ))}
    </nav>
  );
};

const DemoPortalDesign: React.FC<{
  design: PortalDesignId;
  model: PortalDesignModel;
  rootRef: React.RefObject<HTMLDivElement>;
  onMounted?: () => void;
}> = ({ design, model, rootRef, onMounted }) => {
  const { t } = useLang();
  const ready = useDesignStyles(design);
  useDocumentDesign(design);
  const onMountedRef = React.useRef(onMounted);
  onMountedRef.current = onMounted;
  // Avisa a la pagina cuando el diseño ya esta en pantalla (globos de ayuda y estadisticas de lectura).
  useEffect(() => {
    onMountedRef.current?.();
  }, [design]);
  const groups = design === 'actual' ? STANDARD_ORDER : GROUPS[design];
  const initials = useMemo(() => getInitials(model.header.clientName, model.header.clientCode), [model.header.clientName, model.header.clientCode]);
  const isLibre = design === 'libre';
  const special = model.account.hasSpecial && model.account.view === 'special';

  return (
    <div
      ref={rootRef}
      className={`cpd cpd-${design}${ready ? ' is-ready' : ' is-loading'}`}
      data-design={design}
      aria-busy={!ready}
    >
      <div className="cpd-page">
        <header className="cpd-masthead">
          <div className="cpd-monogram" aria-hidden="true"><span>{initials}</span></div>
          <div className="cpd-masthead-titles">
            <p className="cpd-kicker">{t('Portfolio Manager')}</p>
            <h1 className="cpd-title">{t('Investment Report')}</h1>
          </div>
          <div className="cpd-masthead-meta">
            <p className="cpd-date">{t('Posición a')} <time>{model.header.dateLabel}</time></p>
            <p className="cpd-code">{model.header.clientCode}</p>
          </div>
        </header>

        {model.account.hasSpecial ? (
          <div className="cpd-switch" role="group" aria-label={t('Qué quieres ver')}>
            <button type="button" aria-pressed={model.account.view === 'normal'} onClick={() => model.account.choose('normal')}>{t('Mi cuenta')}</button>
            <button type="button" aria-pressed={model.account.view === 'special'} onClick={() => model.account.choose('special')}>{t('Operaciones puntuales')}</button>
          </div>
        ) : null}

        {special ? (
          <div className="cpd-special">{model.account.specialPanel}</div>
        ) : (
          <>
            <HeroSection model={model} decoration={isLibre ? <Horizon model={model} /> : null} />
            {isLibre ? <ChapterIndex groups={groups} /> : null}
            {groups.map((group) => (
              <div key={group.id} id={`cpd-chapter-${group.id}`} className={`cpd-group cpd-group-${group.id}`}>
                {group.title ? <h2 className="cpd-chapter-title">{t(group.title)}</h2> : null}
                {group.sections.map((sectionId) => {
                  const Section = SECTION_COMPONENTS[sectionId];
                  return <Section key={sectionId} model={model} />;
                })}
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
};

export default DemoPortalDesign;
