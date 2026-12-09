import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Service worker lifecycle is owned by vite-plugin-pwa (registerSW.js with
// autoUpdate). Do NOT unregister service workers here — doing so raced the
// PWA registration and broke offline support / install prompts.

createRoot(document.getElementById('root')!).render(<App />);
