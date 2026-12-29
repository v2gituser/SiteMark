import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import './index.css';
import App from './App.jsx';

// Apply saved theme & contrast before first paint to prevent a light/dark flash
try {
  const savedTheme = window.localStorage.getItem('sitemark-theme');
  if (
    savedTheme &&
    [
      'ocean',
      'graphite',
      'emerald',
      'amber',
      'indigo',
      'crimson',
      'sage',
      'midnight',
      'obsidian',
      'forest',
    ].includes(savedTheme)
  ) {
    document.documentElement.dataset.theme = savedTheme;
  }
  const savedContrast = window.localStorage.getItem('sitemark-contrast');
  if (savedContrast === 'high') {
    document.documentElement.dataset.contrast = 'high';
  }
} catch (_) {
  // ignore restricted storage
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
);

// Register Service Worker for web PWA only. Inside native Capacitor, assets are
// already bundled in the APK and a SW can serve stale chunks across app updates.
if (import.meta.env.PROD && !Capacitor.isNativePlatform() && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // App still works via IndexedDB even if SW registration fails
    });
  });
}
