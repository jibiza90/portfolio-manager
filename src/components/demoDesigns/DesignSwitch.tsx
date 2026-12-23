import React from 'react';
import './DesignSwitch.css';
import { savePortalDesign, type PortalDesignId } from './portalDesigns';

// Solo demo1: cambia entre el diseño nuevo y el actual. Se recuerda en este navegador, no se guarda en ningun otro sitio.
const OPTIONS: Array<{ id: PortalDesignId; label: string }> = [
  { id: 'luz', label: 'Diseño nuevo' },
  { id: 'actual', label: 'Diseño actual' }
];

const DesignSwitch: React.FC<{ value: PortalDesignId }> = ({ value }) => (
  <div className="design-switch" role="group" aria-label="Diseño de la página">
    {OPTIONS.map((option) => (
      <button key={option.id} type="button" aria-pressed={option.id === value} onClick={() => savePortalDesign(option.id)}>
        {option.label}
      </button>
    ))}
  </div>
);

export default DesignSwitch;
