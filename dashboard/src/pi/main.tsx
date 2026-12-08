import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../index.css';
import { PiApp } from './PiApp.tsx';

createRoot(document.getElementById('root')!).render(<StrictMode><PiApp /></StrictMode>);
