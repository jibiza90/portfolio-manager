import React, { useEffect, useMemo, useRef, useState } from 'react';
import { parseMonth } from '../../../utils/dateLabels';
import type { ClosingRow, PortalDesignModel } from '../portalModel';
import { buildLayout, pickStep, project, sunDirection, type StairLayout, type StairStep, type Vec3 } from './stairScene';
import { createStairLight, type StairLight } from './stairLight';
import { drawFloor, drawMarks } from './stairArt';

// La escalera de los meses: cada escalon es un cierre y su altura, el saldo de ese mes. El mes elegido es el azul.

const MARKS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const PAGE: Vec3 = [0xed / 255, 0xf1 / 255, 0xf3 / 255];
const prefersStill = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

const toSteps = (rows: ClosingRow[]): StairStep[] => rows.map((row, index) => {
  const parsed = parseMonth(row.month.month);
  const previous = index > 0 ? parseMonth(rows[index - 1].month.month) : null;
  return {
    key: row.monthKey,
    value: row.balance,
    mark: parsed ? MARKS[parsed.month] : '',
    year: parsed && parsed.year !== previous?.year ? String(parsed.year) : null
  };
});

// Dibujo sencillo, con la misma forma, para equipos sin tarjeta grafica.
const PlainStair: React.FC<{ layout: StairLayout; steps: StairStep[]; selected: number; width: number; height: number }> = ({ layout, steps, selected, width, height }) => {
  const at = (x: number, y: number, z: number) => {
    const point = project(layout, [x, y, z]);
    return `${(point.x * width).toFixed(1)},${(point.y * height).toFixed(1)}`;
  };
  const front = layout.depth / 2;
  const cast = layout.top * 0.7;
  const left = -layout.length / 2;
  return (
    <svg className="lz-stair-plain" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <polygon className="is-shadow" points={[at(left, 0, front), at(left - cast * 0.5, 0, front - 0.2), at(left - cast * 0.5, 0, -front), at(left, 0, -front)].join(' ')} />
      {[...steps.keys()].reverse().map((index) => {
        const x0 = left + index;
        const h = layout.heights[index];
        const text = project(layout, [x0 + 0.5, 0.28, front]);
        const near = project(layout, [x0 + 1, 0, front]).x - project(layout, [x0, 0, front]).x;
        return (
          <g key={steps[index].key} className={index === selected ? 'is-chosen' : undefined}>
            <polygon className="is-side" points={[at(x0, 0, front), at(x0, h, front), at(x0, h, -front), at(x0, 0, -front)].join(' ')} />
            <polygon className="is-front" points={[at(x0, 0, front), at(x0, h, front), at(x0 + 1, h, front), at(x0 + 1, 0, front)].join(' ')} />
            <polygon className="is-top" points={[at(x0, h, front), at(x0, h, -front), at(x0 + 1, h, -front), at(x0 + 1, h, front)].join(' ')} />
            {near * width > 30 ? <text x={text.x * width} y={text.y * height} textAnchor="middle" fontSize={Math.min(20, near * width * 0.42)}>{steps[index].mark}</text> : null}
          </g>
        );
      })}
      {steps.map((step, index) => {
        if (!step.year) return null;
        const point = project(layout, [left + index + 0.1, 0, layout.floor.z1 - 0.3]);
        return <text key={step.year} className="is-year" x={point.x * width} y={point.y * height} fontSize={Math.max(17, width * 0.024)}>{step.year}</text>;
      })}
    </svg>
  );
};

export const LuzStair: React.FC<{
  model: PortalDesignModel;
  selected: number;
  onSelect: (index: number) => void;
  headline: React.ReactNode;
}> = ({ model, selected, onSelect, headline }) => {
  const { months, fmt } = model;
  const boxRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const lightRef = useRef<StairLight | null>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [lift, setLift] = useState(0);
  const [mode, setMode] = useState<'waiting' | 'light' | 'plain'>('waiting');
  const [fontReady, setFontReady] = useState(false);

  // Cuantos meses se ven a la vez; con mas, la escalera se mueve al ir a meses anteriores.
  const shown = Math.min(months.length, size && size.width < 620 ? 12 : 24);
  const [start, setStart] = useState(Math.max(0, months.length - 24));
  const from = Math.max(0, Math.min(months.length - shown, selected < start ? selected : selected >= start + shown ? selected - shown + 1 : start));
  useEffect(() => setStart(from), [from]);
  const steps = useMemo(() => toSteps(months.slice(from, from + shown)), [months.map((row) => `${row.monthKey}:${row.balance}`).join('|'), from, shown]); // eslint-disable-line react-hooks/exhaustive-deps
  const layout = useMemo(() => (size ? buildLayout(steps.map((step) => step.value), size.width, size.height) : null), [steps, size]);

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return undefined;
    const measure = () => {
      const width = box.clientWidth;
      const height = box.clientHeight;
      if (width > 0 && height > 0) setSize((current) => (current?.width === width && current.height === height ? current : { width, height }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let active = true;
    const done = () => { if (active) setFontReady(true); };
    // Las letras se graban en la piedra con la tipografia ya cargada; si tarda, no se espera mas.
    void document.fonts.load('600 74px Commissioner', 'nov2026').then(done, done);
    const timer = window.setTimeout(done, 2500);
    return () => { active = false; window.clearTimeout(timer); };
  }, []);

  // La escalera sube junto a la frase del saldo todo lo que dejan los primeros escalones, sin tocar nunca las letras.
  useEffect(() => {
    const head = headRef.current;
    const text = head?.firstElementChild as HTMLElement | null | undefined;
    if (!layout || !size || !head || !text) return;
    const zoom = head.getBoundingClientRect().width / Math.max(1, head.offsetWidth);
    const right = (text.getBoundingClientRect().right - head.getBoundingClientRect().left) / zoom + 28;
    const tops = layout.heights.flatMap((height, index) => {
      const x = index - layout.length / 2;
      return [project(layout, [x, height, -layout.depth / 2]), project(layout, [x, height, layout.depth / 2])];
    });
    const under = tops.filter((point) => point.x * size.width < right).map((point) => point.y * size.height);
    setLift(Math.round(Math.max(0, Math.min(head.offsetHeight, ...under) - 30)));
  }, [layout, size, fontReady]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !size || !layout || !fontReady || mode === 'plain') return;
    if (!lightRef.current) {
      lightRef.current = createStairLight(canvas, { page: PAGE, still: prefersStill(), onReady: () => setMode('light'), onLost: () => setMode('plain') });
      if (!lightRef.current) { setMode('plain'); return; }
    }
    const light = lightRef.current;
    const density = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(2_400_000 / (size.width * size.height)));
    light.resize(Math.round(size.width * density), Math.round(size.height * density));
    const stepPx = (project(layout, [0.5, 0, layout.depth / 2]).x - project(layout, [-0.5, 0, layout.depth / 2]).x) * size.width;
    const now = new Date();
    light.setScene(layout, sunDirection(now.getHours() + now.getMinutes() / 60), { marks: drawMarks(steps, stepPx), floor: drawFloor(steps, layout) });
  }, [layout, size, steps, fontReady, mode]);

  // El azul llega cuando la escalera ya se ve.
  useEffect(() => {
    if (mode === 'light') lightRef.current?.setSelected(selected - from);
  }, [mode, selected, from]);

  useEffect(() => () => {
    lightRef.current?.destroy();
    lightRef.current = null;
  }, []);

  const pointAt = (event: React.MouseEvent) => {
    const box = boxRef.current?.getBoundingClientRect();
    if (!layout || !box) return -1;
    return from + pickStep(layout, (event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height);
  };

  const first = months[0];
  const last = months[months.length - 1];
  return (
    <div className="lz-stage">
      <div ref={headRef} className="lz-headline">{headline}</div>
      <div
        ref={boxRef}
        className={`lz-stair is-${mode}`}
        role="img"
        style={{ marginTop: -lift }}
        aria-label={`Saldo al cierre de cada mes: de ${fmt.currency(first.balance)} en ${fmt.month(first.month.month)} a ${fmt.currency(last.balance)} en ${fmt.month(last.month.month)}`}
        onClick={(event) => {
          const index = pointAt(event);
          if (index >= 0) onSelect(index);
        }}
      >
        {mode === 'plain' && layout && size
          ? <PlainStair layout={layout} steps={steps} selected={selected - from} width={size.width} height={size.height} />
          : <canvas ref={canvasRef} />}
      </div>
    </div>
  );
};
