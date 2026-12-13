import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';
import './layout.css';
import './floating.css';
import './crop.css';
import './precision.css';
import './panels.css';
import './comparison.css';

createRoot(document.getElementById('root')).render(<App />);
