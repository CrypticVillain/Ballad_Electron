/**
 * blocks.ts — reading a scene's BlockNote document: its plain text (for search,
 * previews and the word count) and the entries it mentions (@ and #). Here so that
 * a scene sync merged (shared/sync/merge.ts) is read the same way.
 *
 * Blocks are { content?: inline[], children?: block[] }; inline content is
 * { type: 'text', text } or { type: 'mention', props: { entryId, name } }
 * (components/editor/schema.tsx).
 */

type Inline = { type?: string; text?: string; props?: { entryId?: string; name?: string } };
type Block = { content?: unknown; children?: unknown[] };

function inlines(block: Block): Inline[] {
  return Array.isArray(block.content) ? (block.content as Inline[]) : [];
}

function walk(blocks: unknown[], visit: (block: Block) => void) {
  for (const raw of blocks) {
    const block = raw as Block;
    visit(block);
    if (Array.isArray(block.children)) walk(block.children, visit);
  }
}

/** The document as plain text, one line per block. Mentions read as the name. */
export function blocksToText(blocks: unknown[]): string {
  const lines: string[] = [];
  walk(blocks, (block) => {
    lines.push(inlines(block).map((i) => (i.type === 'mention' ? (i.props?.name ?? '') : (i.text ?? ''))).join(''));
  });
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** The entries the document mentions, each once, in order. */
export function blocksLinks(blocks: unknown[]): string[] {
  const ids = new Set<string>();
  walk(blocks, (block) => {
    for (const i of inlines(block)) if (i.type === 'mention' && i.props?.entryId) ids.add(i.props.entryId);
  });
  return [...ids];
}

/** Words, the way a writer counts them: runs of letters or digits (apostrophes and hyphens stay inside words). */
export function wordCount(text: string): number {
  return text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
}
