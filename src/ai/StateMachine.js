import { GUARD_STATES } from '../utils/Constants.js';

/**
 * Valid transitions for the 5-state guard behavioral FSM.
 */
export const DEFAULT_GUARD_TRANSITIONS = Object.freeze({
  [GUARD_STATES.PATROL]: Object.freeze([GUARD_STATES.CHASE, GUARD_STATES.SUSPICIOUS]),
  [GUARD_STATES.CHASE]: Object.freeze([GUARD_STATES.SUSPICIOUS]),
  [GUARD_STATES.SUSPICIOUS]: Object.freeze([GUARD_STATES.CHASE, GUARD_STATES.SEARCH]),
  [GUARD_STATES.SEARCH]: Object.freeze([GUARD_STATES.CHASE, GUARD_STATES.SUSPICIOUS, GUARD_STATES.RETURN]),
  [GUARD_STATES.RETURN]: Object.freeze([GUARD_STATES.CHASE, GUARD_STATES.SUSPICIOUS, GUARD_STATES.PATROL])
});

/**
 * Finite State Machine enforcing legal guard state transitions and lifecycle hooks.
 */
export class StateMachine {
  /**
   * @param {string} [initialState=GUARD_STATES.PATROL]
   * @param {{
   *   transitions?: Record<string, readonly string[]>,
   *   onEnter?: (state: string, prevState: string, context: any) => void,
   *   onExit?: (state: string, nextState: string, context: any) => void
   * }} [options={}]
   */
  constructor(initialState = GUARD_STATES.PATROL, options = {}) {
    this._state = initialState;
    this._previousState = initialState;
    this._timeInState = 0;
    this._transitions = options.transitions ?? DEFAULT_GUARD_TRANSITIONS;
    this._onEnter = typeof options.onEnter === 'function' ? options.onEnter : null;
    this._onExit = typeof options.onExit === 'function' ? options.onExit : null;
  }

  /** @returns {string} */
  get state() {
    return this._state;
  }

  /** @returns {string} */
  get previousState() {
    return this._previousState;
  }

  /** @returns {number} */
  get timeInState() {
    return this._timeInState;
  }

  /**
   * @param {string} targetState
   * @returns {boolean}
   */
  is(targetState) {
    return this._state === targetState;
  }

  /**
   * Checks whether transitioning from the current state to nextState is permitted.
   * @param {string} nextState
   * @returns {boolean}
   */
  canTransition(nextState) {
    if (nextState === this._state) {
      return false;
    }
    const allowed = this._transitions[this._state];
    return Array.isArray(allowed) && allowed.includes(nextState);
  }

  /**
   * Transitions to nextState if permitted by the transition table.
   * @param {string} nextState
   * @param {any} [context=null]
   * @returns {boolean} True if transition occurred
   */
  transition(nextState, context = null) {
    if (!this.canTransition(nextState)) {
      return false;
    }

    const prevState = this._state;
    if (this._onExit) {
      this._onExit(prevState, nextState, context);
    }

    this._previousState = prevState;
    this._state = nextState;
    this._timeInState = 0;

    if (this._onEnter) {
      this._onEnter(nextState, prevState, context);
    }

    return true;
  }

  /**
   * Forces a direct state transition bypassing the legal transition table
   * (used strictly for AI mode switching or naive fallback behavior).
   * @param {string} nextState
   * @param {any} [context=null]
   * @returns {boolean}
   */
  forceTransition(nextState, context = null) {
    if (nextState === this._state) {
      return false;
    }

    const prevState = this._state;
    if (this._onExit) {
      this._onExit(prevState, nextState, context);
    }

    this._previousState = prevState;
    this._state = nextState;
    this._timeInState = 0;

    if (this._onEnter) {
      this._onEnter(nextState, prevState, context);
    }

    return true;
  }

  /**
   * Advances time spent in the current state.
   * @param {number} dt Delta time in seconds
   */
  tick(dt) {
    this._timeInState += dt;
  }
}

export default StateMachine;
