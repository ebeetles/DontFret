import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import '@fontsource/atkinson-hyperlegible-next/latin-400';
import '@fontsource/atkinson-hyperlegible-next/latin-700';
import '@fontsource/atkinson-hyperlegible-mono/latin-500';
import '@fontsource/big-shoulders-display/latin-800';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
