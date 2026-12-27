import { h, type VNode } from 'vue';

// A small reading view, deliberately without raw HTML, link targets or image
// loading. File content only enters Vue text nodes. Bound the number of nodes
// as well as the number of source bytes transferred from the main process.
export function renderMarkdown(source: string): VNode[] | undefined {
  const lines = source.split(/\r\n?|\n/, 4001);
  if (lines.length > 4000) return;
  const blocks: VNode[] = [];
  let remaining = 4000;
  function inline(text: string) {
    const parts: (VNode | string)[] = [];
    let offset = 0;
    for (const match of text.matchAll(/`([^`\n]+)`|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*/g)) {
      if (--remaining < 0) break;
      parts.push(text.slice(offset, match.index));
      parts.push(
        h(match[1] ? 'code' : match[2] ? 'strong' : 'em', match[1] ?? match[2] ?? match[3]),
      );
      offset = match.index + match[0].length;
    }
    parts.push(text.slice(offset));
    return parts;
  }
  let paragraph: string[] = [];
  function flush() {
    if (!paragraph.length) return;
    blocks.push(h('p', inline(paragraph.join('\n'))));
    paragraph = [];
  }
  const listPattern = /^ {0,3}(?:[-*+]|(\d{1,9})\.)\s+(.+)$/;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const heading = /^ {0,3}(#{1,6})\s+(.+)$/.exec(line);
    const fence = /^ {0,3}(```|~~~)/.exec(line);
    const item = listPattern.exec(line);
    const quote = /^ {0,3}> ?(.*)$/.exec(line);
    const separator = /^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line);
    if (!heading && !fence && !item && !quote && !separator && line.trim()) {
      paragraph.push(line);
      continue;
    }
    flush();
    if (fence) {
      const begin = i + 1;
      while (++i < lines.length && lines[i].trim() !== fence[1]) {
        /* preserve literal code */
      }
      blocks.push(h('pre', [h('code', lines.slice(begin, i).join('\n'))]));
    } else if (heading) {
      blocks.push(h('h' + heading[1].length, inline(heading[2])));
    } else if (item) {
      const items = [h('li', inline(item[2]))];
      while (i + 1 < lines.length) {
        const next = listPattern.exec(lines[i + 1]);
        if (!next || !!next[1] !== !!item[1]) break;
        items.push(h('li', inline(next[2])));
        i++;
      }
      blocks.push(item[1] ? h('ol', { start: Number(item[1]) }, items) : h('ul', items));
    } else if (quote) blocks.push(h('blockquote', inline(quote[1])));
    else if (separator) blocks.push(h('hr'));
  }
  flush();
  return remaining < 0 ? undefined : blocks;
}
