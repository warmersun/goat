import './style.css';
import { GoatSimulatorGame } from './game';

const container = document.getElementById('game-container');
const hudRoot = document.getElementById('hud-root');

if (!container || !hudRoot) {
  throw new Error('Missing #game-container or #hud-root in index.html');
}

new GoatSimulatorGame(container, hudRoot);
