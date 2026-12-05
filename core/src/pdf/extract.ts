/**
 * Step 1: pull positioned text runs out of a PDF.js document.
 *
 * This is the only step that talks to PDF.js. Everything after it is plain
 * arithmetic on the returned arrays, which is what keeps the pipeline cheap
 * and lets it run unchanged outside Obsidian.
 */

import { PI_GLYPHS } from './pi-glyphs';
import type { PdfDocumentLike, PdfPageLike, RawItem, RawPage } from './types';

/** Runs tilted by more than this are watermarks, margin stamps or sideways tables. */
const MAX_TILT_RAD = 0.12;
/** Pages are fetched in small parallel batches so the PDF.js worker stays busy. */
const BATCH = 8;

/**
 * Presentation forms that stand for ordinary letters: ligatures above all. PDF.js folds these
 * itself unless asked not to; here the text is requested raw, so that every run is the very
 * string the viewer's text layer shows, and the folding is done in this one place.
 */
const PRESENTATION_FORMS = /[\u00B5\u037E\u2126\uFB00-\uFB06]+/g;
const INVISIBLE = /[\u200B-\u200D\u2060\uFEFF]/g;
/**
 * A glyph that its font names only by a number ("C3") reaches the viewer as a control
 * character. It is a sign of the text all the same (a minus, a degree, a Greek letter), so it
 * is kept, moved to the private area where `glyphs.ts` looks for characters without a name.
 */
// eslint-disable-next-line no-control-regex -- control characters are exactly what is being looked for
const NAMELESS = /[\u0001-\u0008\u000E-\u001F\u007F-\u009F]/g;
/** Where such a glyph is kept: U+F800 plus its number. */
export const KEPT_NAMELESS = /[\uF801-\uF89F]/;
/** As the viewer's text layer asks for the text: run for run, with nothing folded. */
const AS_THE_VIEWER = { includeMarkedContent: true, disableNormalization: true };
/** How long a font is waited for that the page was said to hand over. */
const FONT_WAIT_MS = 3000;
/**
 * What PDF.js leaves out of the text of a page: white space, and the hyphen that is not shown.
 * A glyph without a character is taken for the character of its code, so the glyphs at these
 * codes are left out with them.
 */
const LEFT_OUT = /[\s\u00AD]/;
/** The operations of a page that say where its text stands, by the numbers PDF.js gives them. */
const OP = { save: 10, restore: 11, transform: 12, beginText: 31, charSpacing: 33, wordSpacing: 34, hScale: 35, leading: 36, font: 37, rise: 39, move: 40, leadingMove: 41, textMatrix: 42, nextLine: 43, show: 44, formBegin: 74, formEnd: 75, groupBegin: 76, groupEnd: 77, annotations: 80 };
const IDENTITY = [1, 0, 0, 1, 0, 0];
/** A name as the maker of the Mathematical Pi fonts gives it: a number, where the lists of glyph names have a word. */
const MAKERS_NUMBER = /^H[VS]?\d{4,5}$/;
const ACCENTS_ONLY = /^[\u0300-\u036F\u00A8\u00AF\u00B4\u00B8\u02C6\u02C7\u02D8-\u02DD^`~]+$/;

function cleanString(s: string): string {
  return s
    .replace(INVISIBLE, '')
    .replace(/\u00AD$/, '-')
    .replace(/\u00AD/g, '')
    .replace(PRESENTATION_FORMS, (m) => m.normalize('NFKC'))
    .replace(NAMELESS, (c) => String.fromCharCode(0xf800 + c.charCodeAt(0)))
    // eslint-disable-next-line no-control-regex -- control characters are exactly what is being removed
    .replace(/[\u0000-\u001F]/g, ' ')
    // Everything JavaScript counts as white space becomes a plain space, so the reader's
    // own tokeniser can never split a word that this pipeline counted as one.
    .replace(/\s/g, ' ');
}

/** True when `s` holds nothing that this pipeline would keep as part of a word. */
export function isBlankText(s: string): boolean {
  return !cleanString(s).trim();
}

/**
 * Which word of a run the character at `offset` belongs to, counting from 0, where `raw` is
 * the run's text as the viewer shows it. A position between words belongs to the word that
 * follows. Returns -1 when no word starts at or after the position.
 */
export function runWordAt(raw: string, offset: number): number {
  const before = cleanString(raw.slice(0, offset));
  const after = cleanString(raw.slice(offset));
  if (!after.trim()) return -1;
  const wordsBefore = before.split(' ').filter(Boolean).length;
  const midWord = before !== '' && !before.endsWith(' ') && !after.startsWith(' ');
  return midWord ? wordsBefore - 1 : wordsBefore;
}

/** Row-major product of two PDF affine matrices. */
function multiply(m1: number[], m2: number[]): number[] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

interface PdfJsTextItem {
  str?: unknown;
  transform?: unknown;
  width?: unknown;
  fontName?: unknown;
}

/** A page as PDF.js hands over its text, before its runs are placed. */
interface PageText {
  number: number;
  page: PdfPageLike;
  runs: PdfJsTextItem[];
  styles?: Record<string, { fontFamily?: string } | undefined>;
}

/** What a font says of its glyphs, by their codes. PDF.js hands this over only in a document that was opened to say it. */
interface FontSaid {
  /** What the font calls each glyph. */
  names: unknown[];
  /** The character that the font gives each glyph, where it gives one. */
  own?: unknown[];
}

/** A glyph as PDF.js draws it. */
interface GlyphDrawn {
  unicode?: unknown;
  originalCharCode?: unknown;
  width?: unknown;
  isSpace?: unknown;
}

/** A font that a page has handed over. It comes a moment after what draws the page, and is waited for that long. */
function fontOf(handed: NonNullable<PdfPageLike['commonObjs']>, id: string): Promise<unknown> {
  return new Promise((resolve) => {
    const late = window.setTimeout(() => resolve(undefined), FONT_WAIT_MS);
    handed.get(id, (data) => {
      window.clearTimeout(late);
      resolve(data);
    });
  });
}

function saidBy(font: unknown): FontSaid | undefined {
  const { differences, toUnicode } = (font ?? {}) as { differences?: unknown; toUnicode?: { _map?: unknown } | null };
  const own = toUnicode?._map;
  return Array.isArray(differences) ? { names: differences, own: Array.isArray(own) ? own : undefined } : undefined;
}

/**
 * The sign that the glyph at a code is, where its font knows it by a name alone: the font gives
 * it no character of its own. A name that is a number of the maker's and stands for no sign
 * here is a glyph without a character, at whatever code it is: it is kept as one, and not read
 * as the letter or the blank that its code would be.
 */
function signAt(said: FontSaid, code: unknown): string | undefined {
  const name = typeof code === 'number' ? said.names[code] : undefined;
  if (typeof name !== 'string' || said.own?.[code as number] !== undefined) return undefined;
  return PI_GLYPHS.get(name) ?? (MAKERS_NUMBER.test(name) ? String.fromCharCode((code as number) > 0 && (code as number) < 0xa0 ? 0xf800 + (code as number) : 0xfffd) : undefined);
}

/**
 * A run with the glyphs that its font knows by a name alone read as their signs. PDF.js takes
 * such a glyph for the character of its code: a control character at the low codes, a letter
 * or a digit further up, where the same character may also be a glyph that truly is it.
 */
function inSigns(str: string, said: FontSaid): string {
  // eslint-disable-next-line no-control-regex -- the control characters are among the codes that are looked at
  return str.replace(/[\u0000-\u00FF]/g, (c) => {
    const itself = c === '\u0000' || c.search(NAMELESS) === 0 || (said.own !== undefined && !said.own.includes(c));
    return (itself && !LEFT_OUT.test(c) && signAt(said, c.charCodeAt(0))) || c;
  });
}

/**
 * Asks the fonts of a page what they call their glyphs: each font once, when a run of it first
 * holds a glyph without a character. Where `named` is given, the same page of that document is
 * asked instead, run for run, and nothing is taken from it unless its runs are the same.
 */
async function askFonts({ number, page, runs: items }: PageText, fonts: Map<string, FontSaid | undefined>, named?: () => Promise<PdfDocumentLike>): Promise<void> {
  const fresh = items.flatMap((item, at) => (typeof item.str === 'string' && typeof item.fontName === 'string' && !fonts.has(item.fontName) && item.str.search(NAMELESS) >= 0 ? [at] : []));
  if (!fresh.length) return;
  let from = page;
  let runs = items;
  if (named) {
    from = await (await named()).getPage(number);
    runs = (await from.getTextContent(AS_THE_VIEWER)).items as PdfJsTextItem[];
  }
  const handed = from.commonObjs;
  const same = runs.length === items.length && fresh.every((at) => runs[at].str === items[at].str && typeof runs[at].fontName === 'string');
  if (!same || !handed || !from.getOperatorList) return;
  if (fresh.some((at) => !handed.has(runs[at].fontName as string))) await from.getOperatorList();
  for (const at of fresh) {
    const font = items[at].fontName as string;
    if (!fonts.has(font)) fonts.set(font, saidBy(await fontOf(handed, runs[at].fontName as string)));
  }
}

/**
 * The signs of a page that PDF.js leaves out of its text. A font that numbers its glyphs from
 * 1 has its ninth to thirteenth at the codes of the tab and of the ends of lines, and white
 * space is no text. What draws the page still holds each glyph. So the drawing is followed,
 * as far as it takes to know where a glyph stands, and each glyph that was left out and that
 * its font names is given as a run of its own, as the text gives its runs.
 */
async function signsLeftOut(page: PdfPageLike): Promise<PdfJsTextItem[]> {
  const handed = page.commonObjs;
  if (!handed || !page.getOperatorList) return [];
  const { fnArray, argsArray } = (await page.getOperatorList()) as { fnArray: ArrayLike<number>; argsArray: ArrayLike<unknown[] | null> };
  const fonts = new Map<string, unknown>();
  for (let at = 0; at < fnArray.length; at++) {
    const id = fnArray[at] === OP.font ? argsArray[at]?.[0] : undefined;
    if (typeof id === 'string' && !fonts.has(id)) fonts.set(id, await fontOf(handed, id));
  }

  const signs: PdfJsTextItem[] = [];
  let ctm = IDENTITY;
  /** Where the next glyph is drawn. `known` is false where a font could not say how far its glyphs moved on. */
  let text = { matrix: IDENTITY, x: 0, y: 0, lineX: 0, lineY: 0, leading: 0, charSpacing: 0, wordSpacing: 0, hScale: 1, rise: 0, size: 0, font: '', known: true };
  const kept: Array<[number[], typeof text]> = [];
  const moveBy = (x: number, y: number): void => {
    text.x = text.lineX += x;
    text.y = text.lineY += y;
    text.known = true;
  };
  for (let at = 0; at < fnArray.length; at++) {
    const args = (argsArray[at] ?? []) as number[];
    switch (fnArray[at]) {
      case OP.save:
      case OP.groupBegin:
        kept.push([ctm, { ...text }]);
        break;
      case OP.formBegin:
        kept.push([ctm, { ...text }]);
        if (args[0]) ctm = multiply(ctm, Array.from(args[0] as unknown as ArrayLike<number>));
        break;
      case OP.restore:
      case OP.formEnd:
      case OP.groupEnd:
        [ctm, text] = kept.pop() ?? [ctm, text];
        break;
      case OP.transform:
        ctm = multiply(ctm, args);
        break;
      case OP.beginText:
        text.matrix = IDENTITY;
        text.lineX = text.lineY = 0;
        moveBy(0, 0);
        break;
      case OP.charSpacing:
        text.charSpacing = args[0];
        break;
      case OP.wordSpacing:
        text.wordSpacing = args[0];
        break;
      case OP.hScale:
        text.hScale = args[0] / 100;
        break;
      case OP.leading:
        text.leading = -args[0];
        break;
      case OP.font:
        text.font = String(args[0]);
        text.size = args[1];
        break;
      case OP.rise:
        text.rise = args[0];
        break;
      case OP.move:
        moveBy(args[0], args[1]);
        break;
      case OP.leadingMove:
        text.leading = args[1];
        moveBy(args[0], args[1]);
        break;
      case OP.textMatrix:
        // Six numbers, or one list of them, by the version of PDF.js
        text.matrix = Array.from(args.length === 1 ? (args[0] as unknown as ArrayLike<number>) : args);
        text.lineX = text.lineY = 0;
        moveBy(0, 0);
        break;
      case OP.nextLine:
        moveBy(0, text.leading);
        break;
      case OP.show: {
        const font = fonts.get(text.font) as { fontMatrix?: ArrayLike<number>; vertical?: unknown } | undefined;
        // After a font that is not known, or one that writes downwards, the place in the line is not known until the line is set anew
        if (!font || font.vertical) text.known = false;
        if (!font || !text.known) break;
        const said = saidBy(font);
        const unit = (Number(font.fontMatrix?.[0]) || 0.001) * text.size;
        for (const glyph of args[0] as unknown as Array<number | GlyphDrawn>) {
          if (typeof glyph === 'number') {
            text.x -= (glyph * text.size * text.hScale) / 1000;
            continue;
          }
          const width = (Number(glyph.width) || 0) * unit * text.hScale;
          const sign = said && typeof glyph.unicode === 'string' && LEFT_OUT.test(glyph.unicode) ? signAt(said, glyph.originalCharCode) : undefined;
          if (sign !== undefined) {
            signs.push({
              str: sign,
              fontName: text.font,
              transform: multiply(ctm, multiply(text.matrix, [text.size * text.hScale, 0, 0, text.size, text.x, text.y + text.rise])),
              width: Math.abs(width) * Math.hypot(ctm[0], ctm[1]) * Math.hypot(text.matrix[0], text.matrix[1]),
            });
          }
          text.x += width + ((glyph.isSpace ? text.wordSpacing : 0) + text.charSpacing) * text.hScale;
        }
        break;
      }
      case OP.annotations:
        // What is drawn over the page is no text of it
        return signs;
    }
  }
  return signs;
}

function placePage({ number, page, runs, styles }: PageText, fonts: Map<string, FontSaid | undefined>, signs: PdfJsTextItem[]): RawPage {
  const viewport = page.getViewport({ scale: 1 });
  const width = Math.max(1, viewport.width);
  const height = Math.max(1, viewport.height);

  const items: RawItem[] = [];
  let rotated = 0;
  let seq = 0;
  /** A whitespace-only run means "there is a space here" even when the geometry says otherwise. */
  let pendingSpace = false;

  for (const [at, raw] of [...runs, ...signs].entries()) {
    if (typeof raw.str !== 'string' || !Array.isArray(raw.transform)) continue;
    // A sign that was left out stands where it was drawn: the blank that the text ends on is not before it
    if (at === runs.length) pendingSpace = false;
    const said = at < runs.length ? fonts.get(raw.fontName as string) : undefined;
    const text = cleanString(said ? inSigns(raw.str, said) : raw.str);
    const trimmed = text.trim();
    if (!trimmed) {
      if (text.length) pendingSpace = true;
      continue;
    }

    const m = multiply(viewport.transform, raw.transform as number[]);
    const size = Math.hypot(m[2], m[3]);
    if (!(size >= 2) || size > 200) continue;
    if (Math.abs(Math.atan2(m[1], m[0])) > MAX_TILT_RAD) {
      rotated++;
      continue;
    }

    const runWidth = Math.max(0, Number(raw.width) || 0);
    // A run of no width at all cannot be seen or pointed at: a marker the typesetter left in
    // the file ("[(Fig._3)TD$FIG]", a letter to a run, all at one spot). An accent is the
    // exception: it is printed over the letter beside it and takes up no room of its own.
    if (!runWidth && !ACCENTS_ONLY.test(trimmed)) continue;
    // A blank at the start of a run takes up none of the run's room: the viewer begins the run at its first visible character.
    const lead = text.length - text.trimStart().length;
    const trail = text.length - text.trimEnd().length;
    const perChar = runWidth / (text.length - lead);
    const x0 = m[4];
    const x1 = Math.max(x0 + 0.1, m[4] + runWidth - trail * perChar);
    if (x1 < 0 || x0 > width || m[5] < 0 || m[5] > height + size) continue;

    // Spaces that the geometry cannot show are kept as an explicit leading blank.
    const s = (lead > 0 || pendingSpace ? ' ' : '') + trimmed.replace(/\s+/g, ' ') + (trail > 0 ? ' ' : '');
    pendingSpace = false;
    const font = typeof raw.fontName === 'string' ? raw.fontName : '';
    const mono = styles?.[font]?.fontFamily === 'monospace';
    items.push({ s, x0, x1, origin: m[4], base: m[5], size, font, seq: seq++, mono });
  }

  return { index: number - 1, width, height, rotation: Number(page.rotate) || 0, items, rotated };
}

/** Does `task` for each page, a few pages at a time. */
async function eachPage<T>(total: number, task: (number: number) => Promise<T>): Promise<T[]> {
  const done: T[] = [];
  for (let start = 1; start <= total; start += BATCH) {
    const batch: Array<Promise<T>> = [];
    for (let n = start; n < start + BATCH && n <= total; n++) batch.push(task(n));
    done.push(...(await Promise.all(batch)));
  }
  return done;
}

export async function extractRawPages(doc: PdfDocumentLike, maxPages: number, named?: () => Promise<PdfDocumentLike>): Promise<RawPage[]> {
  const total = Math.min(doc.numPages, maxPages);
  const texts = await eachPage(total, async (number): Promise<PageText | undefined> => {
    try {
      const page = await doc.getPage(number);
      const content = await page.getTextContent(AS_THE_VIEWER);
      return { number, page, runs: content.items as PdfJsTextItem[], styles: content.styles };
    } catch {
      return undefined;
    }
  });
  // A font that cannot be asked leaves its glyphs as they came
  const fonts = new Map<string, FontSaid | undefined>();
  for (const text of texts) if (text) await askFonts(text, fonts, named).catch(() => undefined);
  // The whole document is followed as it is drawn only where a font names a sign at a code that the text leaves out
  const lost = [...fonts.values()].some((said) => said?.names.some((_, code) => LEFT_OUT.test(String.fromCharCode(code)) && signAt(said, code) !== undefined));
  const signs = lost
    ? await eachPage(total, async (number): Promise<PdfJsTextItem[]> => {
        try {
          return await signsLeftOut(await (named ? await named() : doc).getPage(number));
        } catch {
          // A page that cannot be followed as it is drawn keeps the text that it has
          return [];
        }
      })
    : [];
  return texts.map((text, at): RawPage => {
    try {
      if (text) return placePage(text, fonts, signs[at] ?? []);
    } catch {
      // A page that cannot be placed is a page without text
    }
    return { index: at, width: 1, height: 1, rotation: 0, items: [], rotated: 0 };
  });
}
