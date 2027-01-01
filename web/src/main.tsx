import '@fontsource-variable/figtree/index.css';
import './styles.css';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';

createRoot(document.getElementById('app') as HTMLElement).render(<App />);
