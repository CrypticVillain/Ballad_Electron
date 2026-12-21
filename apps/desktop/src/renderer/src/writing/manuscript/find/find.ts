/**
 * find.ts — finding and replacing words in a scene, without the editor: what
 * matches, and a scene's document (BlockNote's blocks) with the matches
 * replaced. Pure, with tests beside it; editor.ts does the same in an open
 * editor.
 *
 * A line of text (a block's) is searched as one string, however many styled
 * runs and links it's made of, so a match can start in bold and end in plain.
 * What isn't text (a mention, a line's picture) counts as one character no
 * search matches (ATOM): a match never runs across a mention, and replacing
 * never touches one. A mention's name isn't found either: it's the entry's,
 * and changes with it. The replacement takes the style of the first
 * character it replaces.
 */

export type FindQuery = { text: string; matchCase: boolean; wholeWord: boolean };
/** A match in a line: from `start` up to `end`. */
export type Span = { start: number; end: number };
/** A match with some of the line around it, to show in a list. */
export type Match = { before: string; text: string; after: string };

/** Stands for anything in a line that isn't text (the object replacement character). */
export const ATOM = '\uFFFC';

const WORD = /[\p{L}\p{N}]/u;

/** The query as a pattern (null: nothing to look for). Whole words end at anything but a letter or digit, so "Corin" is found in "Corin’s". */
function pattern({ text, matchCase, wholeWord }: FindQuery): RegExp | null {
  if (!text || text.includes(ATOM)) return null;
  const chars = [...text];
  const start = wholeWord && WORD.test(chars[0]!) ? '(?<![\\p{L}\\p{N}])' : '';
  const end = wholeWord && WORD.test(chars.at(-1)!) ? '(?![\\p{L}\\p{N}])' : '';
  return new RegExp(`${start}${text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')}${end}`, matchCase ? 'gu' : 'giu');
}

/** Where the query is in a line, in order, never overlapping. */
export function findSpans(line: string, query: FindQuery): Span[] {
  const re = pattern(query);
  return re ? [...line.matchAll(re)].map((m) => ({ start: m.index, end: m.index + m[0].length })) : [];
}

// ── A scene's document ───────────────────────────────────────────────────

type Inline = { type?: string; text?: string; content?: unknown; props?: { name?: string } };
type Cell = { type?: string; content?: unknown };
type Table = { type: 'tableContent'; rows: { cells: unknown[] }[] };
type Block = { content?: unknown; children?: unknown[] };

const isTable = (content: unknown): content is Table => Boolean(content) && (content as Table).type === 'tableContent' && Array.isArray((content as Table).rows);
const isCell = (cell: unknown): cell is Cell => (cell as Cell | null)?.type === 'tableCell';

/** A line's inline content (BlockNote takes a plain string for unstyled text, in a link or a cell). */
const inlinesOf = (content: unknown): Inline[] => (typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? (content as Inline[]) : []);

/** A line as it's searched: its text, with ATOM for each thing that isn't. */
function lineOf(inlines: Inline[]): string {
  return inlines.map((i) => (i.type === 'link' ? lineOf(inlinesOf(i.content)) : i.type === 'text' ? (i.text ?? '') : ATOM)).join('');
}

/** Each line of a block (one; a table has one per cell). */
function linesOf(block: Block): Inline[][] {
  if (isTable(block.content)) return block.content.rows.flatMap((row) => row.cells.map((cell) => inlinesOf(isCell(cell) ? cell.content : cell)));
  return block.content ? [inlinesOf(block.content)] : [];
}

/** Every match in a document, in reading order, with up to `around` characters either side. */
export function findInBlocks(blocks: unknown[], query: FindQuery, around = 48): Match[] {
  const out: Match[] = [];
  if (!query.text) return out;
  for (const block of blocks as Block[]) {
    for (const inlines of linesOf(block)) {
      const line = lineOf(inlines);
      const spans = findSpans(line, query);
      if (!spans.length) continue;
      // Mentions read as their names in the list.
      const names = inlines.filter((i) => i.type !== 'text' && i.type !== 'link').map((i) => i.props?.name ?? '');
      const show = (from: number, to: number) => {
        let atom = line.slice(0, from).split(ATOM).length - 1;
        return line.slice(from, to).replaceAll(ATOM, () => names[atom++] ?? '');
      };
      for (const { start, end } of spans) {
        const from = Math.max(0, start - around);
        const to = Math.min(line.length, end + around);
        out.push({ before: `${from > 0 ? '…' : ''}${show(from, start)}`, text: line.slice(start, end), after: `${show(end, to)}${to < line.length ? '…' : ''}` });
      }
    }
    if (Array.isArray(block.children)) out.push(...findInBlocks(block.children, query, around));
  }
  return out;
}

/** A line with the text at `spans` replaced. `at`: where these inlines start in the line (inside a link). */
function replaceInlines(inlines: Inline[], spans: Span[], replacement: string, at = 0): Inline[] {
  const out: Inline[] = [];
  let pos = at;
  for (const inline of inlines) {
    if (inline.type === 'link') {
      const content = inlinesOf(inline.content);
      const next = replaceInlines(content, spans, replacement, pos);
      // A link whose text is all gone goes too.
      if (next.length) out.push({ ...inline, content: next });
      pos += lineOf(content).length;
    } else if (inline.type === 'text') {
      const text = inline.text ?? '';
      const end = pos + text.length;
      let kept = '';
      let from = pos;
      for (const span of spans) {
        if (span.end <= pos || span.start >= end) continue;
        // The run a match starts in gets the replacement; the others it covers only lose their part.
        if (span.start >= pos) kept += text.slice(from - pos, span.start - pos) + replacement;
        from = Math.min(span.end, end);
      }
      kept += text.slice(from - pos);
      if (kept) out.push({ ...inline, text: kept });
      pos = end;
    } else {
      out.push(inline);
      pos += 1;
    }
  }
  return out;
}

/** A document with every match replaced, and how many there were. Blocks without a match are kept as they are. */
export function replaceInBlocks(blocks: unknown[], query: FindQuery, replacement: string): { blocks: unknown[]; count: number } {
  let count = 0;
  const line = (content: unknown): unknown => {
    const inlines = inlinesOf(content);
    const spans = findSpans(lineOf(inlines), query);
    if (!spans.length) return content;
    count += spans.length;
    const next = replaceInlines(inlines, spans, replacement);
    return typeof content === 'string' ? next.map((i) => i.text).join('') : next;
  };
  const walk = (list: unknown[]): unknown[] =>
    (list as Block[]).map((block) => {
      const before = count;
      let content = block.content;
      if (isTable(content)) {
        content = { ...content, rows: content.rows.map((row) => ({ ...row, cells: row.cells.map((cell) => (isCell(cell) ? { ...cell, content: line(cell.content) } : line(cell))) })) };
      } else if (content) content = line(content);
      const children = Array.isArray(block.children) ? walk(block.children) : block.children;
      return count === before ? block : { ...block, content, ...(children ? { children } : {}) };
    });
  return { blocks: walk(blocks), count };
}
