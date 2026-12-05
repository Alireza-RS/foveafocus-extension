/**
 * HotkeyHandler - Manages keyboard shortcuts for playback control
 *
 * Responsibilities:
 * - Handle the keys of the settings (play or pause, rewind, forward, WPM control, quit)
 * - Prevent default browser behavior when appropriate
 * - Call appropriate callbacks for each action
 *
 * The view hands it no key that is typed into a field.
 */

import { FoveaFocusSettings } from './types';

export interface HotkeyCallbacks {
  onTogglePlay: () => void;
  onRewind: () => void;
  onForward: () => void;
  onIncrementWpm: () => void;
  onDecrementWpm: () => void;
  onQuit: () => void;
}

export class HotkeyHandler {
  private settings: FoveaFocusSettings;
  private callbacks: HotkeyCallbacks;

  constructor(settings: FoveaFocusSettings, callbacks: HotkeyCallbacks) {
    this.settings = settings;
    this.callbacks = callbacks;
  }

  /**
   * Handles keyboard events
   * Called from keydown event listener in the view
   *
   * @param e - Keyboard event
   */
  handleKeyPress(e: KeyboardEvent): void {
    const keyCode = e.code || e.key;

    // Play/Pause (Space by default)
    if (keyCode === this.settings.hotkeyPlay) {
      e.preventDefault();
      this.callbacks.onTogglePlay();
      return;
    }

    // Rewind
    if (keyCode === this.settings.hotkeyRewind) {
      e.preventDefault();
      this.callbacks.onRewind();
      return;
    }

    // Forward
    if (keyCode === this.settings.hotkeyForward) {
      e.preventDefault();
      this.callbacks.onForward();
      return;
    }

    // Increment WPM
    if (keyCode === this.settings.hotkeyIncrementWpm) {
      e.preventDefault();
      this.callbacks.onIncrementWpm();
      return;
    }

    // Decrement WPM
    if (keyCode === this.settings.hotkeyDecrementWpm) {
      e.preventDefault();
      this.callbacks.onDecrementWpm();
      return;
    }

    // Quit
    if (keyCode === this.settings.hotkeyQuit) {
      e.preventDefault();
      this.callbacks.onQuit();
      return;
    }
  }
}
