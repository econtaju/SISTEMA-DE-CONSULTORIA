import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Suppress benign Chromium ResizeObserver loop notifications and external browser-extension errors
window.addEventListener(
  'error',
  (event) => {
    const msg = typeof event.message === 'string' ? event.message : '';
    const stack =
      event.error && typeof event.error.stack === 'string' ? event.error.stack : '';
    const isExtFile =
      typeof event.filename === 'string' &&
      /^(chrome|moz|safari|edge)-extension:\/\//i.test(event.filename);
    const isExtStack =
      /(chrome|moz|safari|edge)-extension:\/\//i.test(stack) &&
      !stack.includes(window.location.origin);

    if (
      isExtFile ||
      isExtStack ||
      msg.includes('ResizeObserver loop completed with undelivered notifications') ||
      msg.includes('ResizeObserver loop limit exceeded')
    ) {
      event.stopImmediatePropagation();
      event.preventDefault();
    }
  },
  true
);

createRoot(document.getElementById('root')!).render(<App />);
