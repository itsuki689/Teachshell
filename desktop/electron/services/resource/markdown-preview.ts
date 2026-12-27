import { isUtf8 } from 'node:buffer';
import fs from 'node:fs/promises';

/** Only inline small UTF-8 notes. Other files retain the sandboxed text preview. */
export async function readMarkdownPreview(file: string) {
  const input = await fs.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const stat = await input.stat();
    if (!stat.isFile() || stat.size > 256 * 1024) return;
    // Avoid an unbounded read if an external editor appends while previewing.
    const buffer = Buffer.alloc(stat.size + 1);
    const { bytesRead } = await input.read(buffer);
    if (bytesRead !== stat.size) return;
    const text = buffer.subarray(0, bytesRead);
    if (text.includes(0) || !isUtf8(text)) return;
    return text.toString('utf8').replace(/^\uFEFF/, '');
  } finally {
    await input.close();
  }
}
