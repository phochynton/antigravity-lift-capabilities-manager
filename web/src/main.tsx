import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { AuxQuickPane } from './components/AuxQuickPane';
import './index.css';
import { resolvePanelView } from './routing';

const view = resolvePanelView(window.location.pathname, window.location.search);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {view === 'aux' ? <AuxQuickPane /> : <App />}
  </StrictMode>,
);
