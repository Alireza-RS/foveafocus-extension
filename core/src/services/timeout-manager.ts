/**
 * TimeoutManager - Centralized timeout management
 *
 * Tracks every pending timeout, so that all of them can be cleared at once when the
 * component that set them closes (clearAll()). A timeout left running after its component
 * is gone would act on what is no longer there.
 */

export class TimeoutManager {
  private timeouts = new Map<number, number>();

  /**
   * Create a timeout that will be automatically tracked
   *
   * @param callback - Function to execute after delay
   * @param delay - Delay in milliseconds
   * @returns Timeout ID (can be used with clearTimeout)
   */
  setTimeout(callback: () => void, delay: number): number {
    const id = window.setTimeout(() => {
      callback();
      this.timeouts.delete(id);
    }, delay);
    this.timeouts.set(id, id);
    return id;
  }

  /**
   * Clear a specific timeout
   *
   * @param id - Timeout ID returned by setTimeout
   *
   * @example
   * ```typescript
   * const id = this.timeoutManager.setTimeout(...);
   * this.timeoutManager.clearTimeout(id); // Cancel it
   * ```
   */
  clearTimeout(id: number): void {
    window.clearTimeout(id);
    this.timeouts.delete(id);
  }

  /**
   * Clear all pending timeouts, when the component that set them closes
   */
  clearAll(): void {
    this.timeouts.forEach(id => window.clearTimeout(id));
    this.timeouts.clear();
  }
}
