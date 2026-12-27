import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { h } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { readMarkdownPreview } from '../electron/services/resource/markdown-preview.ts';
import { renderMarkdown } from '../src/components/library/markdown.ts';

test('only bounded UTF-8 Markdown notes are returned inline', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-markdown-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, '离散数学.md');
  await fs.writeFile(file, '\uFEFF# 第一章');
  assert.equal(await readMarkdownPreview(file), '# 第一章');
  for (const value of [
    Buffer.alloc(256 * 1024 + 1, 65),
    Buffer.from([0xfe, 0xff]),
    Buffer.from('A\0B'),
  ]) {
    await fs.writeFile(file, value);
    assert.equal(await readMarkdownPreview(file), undefined);
  }
});

test('Markdown renders structure with literal code and no active resources or HTML', async () => {
  const source = [
    '# 课堂笔记',
    '',
    '请复习 **递归** 与 `sum`。',
    '- 练习一',
    '- 练习二',
    '',
    '3. 第三题',
    '> 附注',
    '```js',
    '# **literal**',
    '```',
    '<script>alert(1)</script>',
    '<img src="https://example.invalid/note">',
    '[链接](javascript:alert(1))',
    '![图](file:///tmp/lecture.png)',
  ].join('\r\n');
  const html = await renderToString(h('article', renderMarkdown(source)));
  assert.match(html, /<h1>课堂笔记<\/h1>/);
  assert.match(html, /<strong>递归<\/strong> 与 <code>sum<\/code>/);
  assert.match(html, /<ul><li>练习一<\/li><li>练习二<\/li><\/ul>/);
  assert.match(html, /<ol start="3">/);
  assert.match(html, /<blockquote>附注<\/blockquote>/);
  assert.match(html, /<pre><code># \*\*literal\*\*<\/code><\/pre>/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<(?:script|img|iframe|a)\b/);
});

test('dense notes fall back to source without a large DOM', () => {
  assert.equal(renderMarkdown('- item\n'.repeat(4001)), undefined);
  assert.equal(renderMarkdown('**a** '.repeat(4001)), undefined);
});
