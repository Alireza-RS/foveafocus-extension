/**
 * @file dom-registry.ts
 * @description DOMRegistry - Centralized DOM element storage and updates
 *
 * Stores, once during UI construction, the elements that the view updates from more than
 * one place, and updates them by a typed key:
 * - updateText() - Change text content safely (no XSS risk)
 * - toggleClass() - Show/hide elements, change appearance
 *
 * ```typescript
 * // Register during UI construction
 * this.dom.register('wpmInlineValue', valueEl);
 *
 * // Update later
 * this.dom.updateText('wpmInlineValue', 350);
 * ```
 */

// ============================================================================
// 1. TYPES
// ============================================================================

/**
 * Union type of all registered DOM element keys
 *
 * Type-safe keys prevent typos and enable IDE autocomplete.
 */
export type DOMElementKey =
  | 'wpmInlineValue'    // WPM value in inline settings
  | 'chunkValue'        // Chunk size value display
  | 'fontValue'         // Font size value display
  | 'contextLinesValue' // What the control for the lines round the word says
  | 'playBtn'           // Play button
  | 'pauseBtn'          // Pause button

// ============================================================================
// 2. DOMREGISTRY CLASS
// ============================================================================

/**
 * Registry for storing and updating DOM element references
 */
export class DOMRegistry {
  private elements = new Map<DOMElementKey, HTMLElement>();

  /**
   * Register a DOM element by key
   *
   * Stores an element reference for later updates. Should be called once per
   * element during UI construction.
   *
   * @param key - Type-safe key for the element (from DOMElementKey union)
   * @param element - HTMLElement to store
   */
  register(key: DOMElementKey, element: HTMLElement): void {
    this.elements.set(key, element);
  }

  /**
   * Update text content of a registered element (XSS-safe)
   *
   * Uses Obsidian's setText() method which safely escapes HTML.
   *
   * @param key - Key of the element to update
   * @param text - Text content to set (string or number)
   *
   * @example
   * ```typescript
   * this.dom.updateText('wpmInlineValue', 350);
   * ```
   */
  updateText(key: DOMElementKey, text: string | number): void {
    const element = this.elements.get(key);
    if (element) {
      // A value that can be typed over stands in a field
      if (element.instanceOf(HTMLInputElement)) element.value = String(text);
      else element.setText(String(text));
    }
  }

  /**
   * Toggle CSS class on a registered element
   *
   * Conditionally adds or removes a CSS class. Commonly used for show/hide
   * functionality with CSS_CLASSES.hidden.
   *
   * @param key - Key of the element to update
   * @param className - CSS class name to toggle
   * @param force - True to add class, false to remove it
   *
   * @example
   * ```typescript
   * // Show the play button (remove 'hidden' class)
   * this.dom.toggleClass('playBtn', CSS_CLASSES.hidden, false);
   * ```
   */
  toggleClass(key: DOMElementKey, className: string, force: boolean): void {
    const element = this.elements.get(key);
    if (element) {
      element.toggleClass(className, force);
    }
  }

  /**
   * Clear all registered elements
   *
   * Removes all element references from the registry, when the view closes.
   */
  clear(): void {
    this.elements.clear();
  }
}
