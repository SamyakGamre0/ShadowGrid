import { Game } from './game/Game.js';

function bootstrap() {
  const canvas = document.getElementById('gameCanvas');
  if (!(canvas instanceof HTMLCanvasElement)) {
    throw new Error('Missing #gameCanvas element in document.');
  }

  const game = new Game(canvas, {
    levelEl: document.getElementById('hud-level'),
    coordsEl: document.getElementById('hud-coords'),
    fpsEl: document.getElementById('hud-fps'),
    statusEl: document.getElementById('hud-status'),
    guardsEl: document.getElementById('hud-guards'),
    rocksEl: document.getElementById('hud-rocks'),
    alertEl: document.getElementById('hud-alert'),
    commsEl: document.getElementById('hud-comms'),
    heatmapEl: document.getElementById('hud-heatmap'),
    peakEl: document.getElementById('hud-peak'),
    entropyEl: document.getElementById('hud-entropy'),
    toastEl: document.getElementById('hud-toast'),
    coordEl: document.getElementById('hud-coord')
  });

  game.start('level1');

  window.addEventListener('beforeunload', () => {
    game.destroy();
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
} else {
  bootstrap();
}
