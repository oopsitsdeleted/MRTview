import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { TesterApp } from './TesterApp';
import './tester.css';

// Register lightweight offline Service Worker so tester.html stays cached underground
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`)
      .catch(() => {});
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TesterApp />
  </StrictMode>
);
