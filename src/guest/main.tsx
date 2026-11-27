import React from 'react';
import ReactDOM from 'react-dom/client';
import { GuestApp } from './GuestApp';
import { setPdfWatermark } from '../utils/pdfWatermark';
import { isInsideAnotherPage, showOpenDirectlyNotice } from '../utils/frameGuard';
import '../index.css';

// Demostracion /invitado: todos los PDF salen con la marca de agua.
setPdfWatermark('EJEMPLO');

const root = document.getElementById('root') as HTMLElement;

if (isInsideAnotherPage()) {
  showOpenDirectlyNotice(root);
} else {
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <GuestApp />
    </React.StrictMode>
  );
}
