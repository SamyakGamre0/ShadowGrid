import { AI_MODES } from '../utils/Constants.js';

const CSV_FILENAME = 'shadowgrid_experiment_data.csv';
const CSV_HEADER = 'Round,AI_Mode,Outcome,Duration_Seconds,Rocks_Used,Timestamp';

function getNow() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/**
 * Automated telemetry logger comparing SIMPLE AI vs SMART AI round performance.
 * Tracks round outcomes, durations, distraction usage, aggregate catch rates,
 * and exports downloadable CSV data for reporting.
 */
export class ExperimentLogger {
  constructor() {
    /** @type {Array<{ round: number, mode: string, outcome: string, durationSeconds: number, rocksUsed: number, timestamp: string }>} */
    this.history = [];
    this.currentRoundStartTime = getNow();
    this.currentRoundRocksUsed = 0;
    this._roundActive = false;
  }

  /**
   * Starts timing a new playtest round and resets rock usage count.
   */
  startRound() {
    this.currentRoundStartTime = getNow();
    this.currentRoundRocksUsed = 0;
    this._roundActive = true;
  }

  /**
   * Records a distraction rock thrown during the current round.
   */
  recordRockUsed() {
    if (this._roundActive) {
      this.currentRoundRocksUsed += 1;
    }
  }

  /**
   * Ends the active round and appends a structured telemetry record.
   * @param {'CAUGHT'|'ESCAPED'} outcome
   * @param {string} currentMode
   * @returns {{ round: number, mode: string, outcome: string, durationSeconds: number, rocksUsed: number, timestamp: string }|null}
   */
  endRound(outcome, currentMode) {
    if (!this._roundActive) {
      return null;
    }

    const duration = Math.max(0, (getNow() - this.currentRoundStartTime) / 1000);
    const entry = {
      round: this.history.length + 1,
      mode: currentMode,
      outcome,
      durationSeconds: parseFloat(duration.toFixed(2)),
      rocksUsed: this.currentRoundRocksUsed,
      timestamp: new Date().toISOString()
    };

    this.history.push(entry);
    this._roundActive = false;
    return entry;
  }

  /**
   * Clears all recorded round history.
   */
  clear() {
    this.history.length = 0;
    this.currentRoundRocksUsed = 0;
    this._roundActive = false;
  }

  /**
   * Computes live comparative statistics across SIMPLE AI and SMART AI rounds.
   * @returns {{
   *   totalRounds: number,
   *   simpleRounds: number,
   *   smartRounds: number,
   *   simpleCaught: number,
   *   smartCaught: number,
   *   simpleCatchRate: number,
   *   smartCatchRate: number,
   *   simpleAvgTime: number,
   *   smartAvgTime: number,
   *   simpleAvgTimeToCatch: number|null,
   *   smartAvgTimeToCatch: number|null
   * }}
   */
  getStatistics() {
    const simpleEntries = this.history.filter((e) => e.mode === AI_MODES.SIMPLE);
    const smartEntries = this.history.filter((e) => e.mode === AI_MODES.SMART);

    const summarize = (entries) => {
      const count = entries.length;
      if (count === 0) {
        return {
          rounds: 0,
          caught: 0,
          catchRate: 0,
          avgTime: 0,
          avgTimeToCatch: null
        };
      }

      const caughtEntries = entries.filter((e) => e.outcome === 'CAUGHT');
      const caught = caughtEntries.length;
      const totalDuration = entries.reduce((sum, e) => sum + e.durationSeconds, 0);
      const catchDuration = caughtEntries.reduce((sum, e) => sum + e.durationSeconds, 0);

      return {
        rounds: count,
        caught,
        catchRate: Math.round((caught / count) * 100),
        avgTime: parseFloat((totalDuration / count).toFixed(1)),
        avgTimeToCatch: caught > 0 ? parseFloat((catchDuration / caught).toFixed(1)) : null
      };
    };

    const simple = summarize(simpleEntries);
    const smart = summarize(smartEntries);

    return {
      totalRounds: this.history.length,
      simpleRounds: simple.rounds,
      smartRounds: smart.rounds,
      simpleCaught: simple.caught,
      smartCaught: smart.caught,
      simpleCatchRate: simple.catchRate,
      smartCatchRate: smart.catchRate,
      simpleAvgTime: simple.avgTime,
      smartAvgTime: smart.avgTime,
      simpleAvgTimeToCatch: simple.avgTimeToCatch,
      smartAvgTimeToCatch: smart.avgTimeToCatch
    };
  }

  /**
   * Formats recorded experiment history as a RFC-friendly CSV string.
   * @returns {string}
   */
  formatCSV() {
    const lines = [CSV_HEADER];
    for (let i = 0; i < this.history.length; i++) {
      const e = this.history[i];
      lines.push(
        `${e.round},${e.mode},${e.outcome},${e.durationSeconds},${e.rocksUsed},${e.timestamp}`
      );
    }
    return lines.join('\n');
  }

  /**
   * Generates and triggers browser download of shadowgrid_experiment_data.csv.
   * @returns {string} The generated CSV content
   */
  exportCSV() {
    const csv = this.formatCSV();
    if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
      return csv;
    }

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = CSV_FILENAME;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    return csv;
  }
}

export default ExperimentLogger;
