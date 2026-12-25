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
    coordEl: document.getElementById('hud-coord'),
    modeBtn: document.getElementById('hud-mode'),
    roundEl: document.getElementById('hud-round'),
    statsBtn: document.getElementById('hud-stats-btn'),
    roundModal: document.getElementById('round-over-modal'),
    roundTitle: document.getElementById('round-over-title'),
    roundMeta: document.getElementById('round-over-meta'),
    nextRoundBtn: document.getElementById('btn-next-round'),
    statsModal: document.getElementById('stats-modal'),
    statsTotal: document.getElementById('stats-total'),
    statsBody: document.getElementById('stats-table-body'),
    exportCsvBtn: document.getElementById('btn-export-csv'),
    closeStatsBtn: document.getElementById('btn-close-stats'),
    levelTabs: Array.from(document.querySelectorAll('.level-tab'))
  });

  game.start(1);

  window.addEventListener('beforeunload', () => {
    game.destroy();
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
} else {
  bootstrap();
}
