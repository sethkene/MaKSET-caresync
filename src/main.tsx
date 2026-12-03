import { Capacitor } from '@capacitor/core';
import { defineCustomElements as jeepSqliteDefineCustomElements } from 'jeep-sqlite/loader';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

if (!Capacitor.isNativePlatform() && typeof window !== 'undefined') {
  jeepSqliteDefineCustomElements(window);
}

createRoot(document.getElementById('root')!).render(<App />);

