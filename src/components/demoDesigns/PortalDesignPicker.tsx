import React from 'react';
import './PortalDesignPicker.css';
import { PORTAL_DESIGNS, savePortalDesign, type PortalDesignId } from './portalDesigns';

// Selector de diseños del area de cliente (solo demo1, dentro de "Páginas del portal").
// Lo elegido se guarda solo en este navegador.
const PortalDesignPicker: React.FC<{ value: PortalDesignId }> = ({ value }) => (
  <section className="cpd-picker" aria-label="Diseño del área de cliente">
    <div className="cpd-picker-head">
      <strong>Diseño del área de cliente</strong>
      <span>Solo se ve en este navegador</span>
    </div>
    <div className="cpd-picker-options" role="radiogroup" aria-label="Elegir diseño">
      {PORTAL_DESIGNS.map((design) => {
        const selected = design.id === value;
        return (
          <button
            key={design.id}
            type="button"
            role="radio"
            aria-checked={selected}
            className={`cpd-picker-option${selected ? ' is-selected' : ''}`}
            data-design={design.id}
            onClick={() => savePortalDesign(design.id)}
          >
            <span className="cpd-picker-swatches" aria-hidden="true">
              {design.swatches.map((color) => <i key={color} style={{ background: color }} />)}
            </span>
            <span className="cpd-picker-text">
              {design.number ? <small>{design.number}</small> : null}
              <b>{design.name}</b>
              <em>{design.byClaude ? 'Diseñado por Claude' : 'El de ahora'}</em>
            </span>
          </button>
        );
      })}
    </div>
  </section>
);

export default PortalDesignPicker;
