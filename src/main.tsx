import React from 'react';
import ReactDOM from 'react-dom/client';
import AuthShell from './AuthShell';
import { NetworkStatusBanner } from './components/NetworkStatusBanner';
import { isInsideAnotherPage, showOpenDirectlyNotice } from './utils/frameGuard';
import './index.css';

const root = document.getElementById('root') as HTMLElement;

if (isInsideAnotherPage()) {
  showOpenDirectlyNotice(root);
} else {
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <NetworkStatusBanner />
      <AuthShell />
    </React.StrictMode>
  );
}
