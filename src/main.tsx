import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import {bindGlobalPWAInstallListeners} from './hooks/usePWAInstall';
import './index.css';

bindGlobalPWAInstallListeners();

try {
  registerSW({immediate: true});
} catch {
  // Ignore SW registration errors in restricted embedded contexts
}

createRoot(document.getElementById('root')!).render(<App />);
