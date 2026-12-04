/**
 * The extension's own viewer of a PDF, over the browser's. It is a page of the extension,
 * shown in a frame that covers the window, under the bar and under the reader's frame. The
 * browser's viewer stays where it is beneath it, and is in sight again when the frame is
 * taken away. The browser hands it the keys once it has loaded the PDF, and the frame takes
 * them back.
 */

import type { Pdf, ToViewer } from '../shared/messages';

const FRAME_STYLE = [
  'position: absolute',
  'inset: 0',
  'z-index: 1',
  'width: 100%',
  'height: 100%',
  'border: 0',
  'margin: 0',
  'padding: 0',
  'color-scheme: normal',
  'pointer-events: auto',
].join('; ');

export class Viewer {
  private frame: HTMLIFrameElement | null = null;
  /** What was asked of a frame that does not listen yet: it is told when the frame asks what it is to show */
  private held: ToViewer[] | null = null;
  private readonly origin = new URL(chrome.runtime.getURL('')).origin;

  /** `bytes` gives the bytes of the PDF where they are not fetched from its address: those of a file that was chosen from the device */
  constructor(private readonly into: ParentNode, private readonly pdf: Pdf, private readonly bytes?: () => Promise<ArrayBuffer | null>) {}

  get isOn(): boolean {
    return this.frame !== null;
  }

  open(): void {
    if (this.frame) return;
    const frame = document.createElement('iframe');
    frame.setAttribute('style', FRAME_STYLE);
    frame.setAttribute('title', 'FoveaFocus PDF viewer');
    frame.className = 'viewer';
    frame.src = chrome.runtime.getURL('viewer.html');
    frame.addEventListener('load', () => frame.focus());
    this.into.appendChild(frame);
    this.frame = frame;
    this.held = [];
  }

  /** Which PDF the frame is to show, handed over when it asks. The bytes follow where the page can fetch them. */
  whatToShow(): Pdf {
    const held = this.held ?? [];
    this.held = null;
    for (const message of held) this.tell(message);
    if (this.pdf.bytesFollow) void this.sendBytes();
    return this.pdf;
  }

  /** The bytes of the PDF, fetched as the page, from the cache as a rule, and sent to the frame; where the page cannot fetch them, the frame is told so and fetches them itself */
  private async sendBytes(): Promise<void> {
    let bytes: ArrayBuffer | null = null;
    try {
      if (this.bytes) {
        bytes = await this.bytes();
      } else {
        const response = await fetch(this.pdf.url, { credentials: 'include' });
        if (response.ok) bytes = await response.arrayBuffer();
      }
    } catch {
      // Told to the frame as no bytes
    }
    this.tell({ foveafocus: 'pdf', bytes }, bytes ? [bytes] : []);
  }

  tell(message: ToViewer, handedOver: Transferable[] = []): void {
    if (this.held) this.held.push(message);
    else this.frame?.contentWindow?.postMessage(message, this.origin, handedOver);
  }

  /** Gives the frame the keys, as where a place is to be picked in it */
  focus(): void {
    this.frame?.focus();
  }

  /** Whether nothing else of the page is in focus, of the bar's or of another's: keys that are not with the frame then were taken from it, and not sent elsewhere */
  get keepsKeys(): boolean {
    if (!this.frame) return false;
    const root = this.frame.getRootNode() as ShadowRoot;
    const [ours, inPage] = [root.activeElement, document.activeElement];
    return (!ours || ours === this.frame) && (!inPage || inPage === document.body || inPage === root.host);
  }

  /** Under the reader the viewer takes no keys and no clicks; it takes the keys again when the reader is closed */
  rest(under: boolean): void {
    if (!this.frame) return;
    this.frame.inert = under;
    if (!under) this.frame.focus();
  }

  close(): void {
    this.frame?.remove();
    this.frame = null;
    this.held = null;
  }
}
