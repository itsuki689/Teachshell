// Browser plugin not available. Exercise real isolated media through Electron.
import { _electron } from 'playwright';
import electron from 'electron';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-media-'));
const evidence = process.env.TEACHSHELF_SCREENSHOT_DIR || root;
await fs.mkdir(evidence, { recursive: true });
await fs.writeFile(
  path.join(root, '测试图片.png'),
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aB1cAAAAASUVORK5CYII=',
    'base64',
  ),
);
const wav = Buffer.alloc(44 + 16000);
wav.write('RIFF');
wav.writeUInt32LE(wav.length - 8, 4);
wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(8000, 24);
wav.writeUInt32LE(16000, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write('data', 36);
wav.writeUInt32LE(16000, 40);
await fs.writeFile(path.join(root, '测试音频.wav'), wav);
const stream = 'BT /F1 24 Tf 30 150 Td (Teachshell PDF preview fixture) Tj ET';
const objs = [
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 250] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
];
let pdf = '%PDF-1.4\n',
  offsets = [0];
for (let i = 0; i < objs.length; i++) {
  offsets.push(Buffer.byteLength(pdf));
  pdf += `${i + 1} 0 obj\n${objs[i]}\nendobj\n`;
}
const start = Buffer.byteLength(pdf);
pdf +=
  'xref\n0 6\n0000000000 65535 f \n' +
  offsets
    .slice(1)
    .map((n) => String(n).padStart(10, '0') + ' 00000 n \n')
    .join('') +
  'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' +
  start +
  '\n%%EOF';
await fs.writeFile(path.join(root, '测试文档.pdf'), pdf);
const markdown =
  '# 课堂笔记\n\n- **作业** 截止时间\n- 复习资料\n\n<img src="https://example.invalid/lecture.png">';
await fs.writeFile(path.join(root, '测试讲义.md'), markdown);
const app = await _electron.launch({
  executablePath: process.env.TEACHSHELF_EXECUTABLE || electron,
  args: process.env.TEACHSHELF_EXECUTABLE ? [] : [desktop],
  cwd: desktop,
  env: { ...process.env, TEACHSHELF_TEST_ROOT: root },
});
try {
  const page = await app.firstWindow();
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.waitForSelector('.app-body');
  const filenames = ['测试图片.png', '测试音频.wav', '测试文档.pdf', '测试讲义.md'];
  await app.evaluate(
    ({ dialog }, paths) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: paths });
    },
    filenames.map((n) => path.join(root, n)),
  );
  await page.evaluate(() => window.teachshelf.importFiles({ copy: true }));
  const results = [];
  for (const filename of filenames) {
    const name = path.parse(filename).name;
    await page.getByRole('table').getByText(name, { exact: true }).click();
    await page.locator('.inspector').getByRole('button', { name: '预览', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: filename, exact: true });
    await dialog.waitFor();
    if (name === '测试图片') {
      await page.waitForFunction(
        () => document.querySelector('.preview-stage img')?.naturalWidth === 1,
      );
      const image = dialog.locator('.image-scroll img');
      const fit = (await image.boundingBox()).width;
      const zoom = (name) => dialog.getByRole('button', { name, exact: true }).click();
      await zoom('放大');
      assert.ok((await image.boundingBox()).width > fit);
      await zoom('缩小');
      assert.equal((await image.boundingBox()).width, fit);
      await zoom('原始大小');
      assert.equal((await image.boundingBox()).width, 1);
      await zoom('放大');
      await zoom('适应窗口');
      assert.equal((await image.boundingBox()).width, fit);
    }
    if (name === '测试音频')
      await page.waitForFunction(
        () => document.querySelector('.preview-stage audio')?.readyState === 4,
      );
    if (name === '测试讲义') {
      await dialog.getByRole('heading', { name: '课堂笔记', exact: true }).waitFor();
      assert.equal(await dialog.locator('li').count(), 2);
      assert.equal(await dialog.locator('img,iframe').count(), 0);
      await dialog.getByRole('button', { name: '查看源码' }).click();
      assert.equal(await dialog.locator('pre').textContent(), markdown);
      await dialog.getByRole('button', { name: '阅读模式' }).click();
    }
    if (name === '测试文档') {
      for (
        let i = 0;
        i < 100 && !page.frames().some((f) => f.url().startsWith('chrome-extension://'));
        i++
      )
        await page.waitForTimeout(50);
      const viewer = page.frames().find((f) => f.url().startsWith('chrome-extension://'));
      assert.ok(viewer, 'PDF must load the real Chromium viewer, not chrome-error');
      await viewer.waitForFunction(
        () =>
          document.querySelector('pdf-viewer')?.shadowRoot?.querySelector('viewer-toolbar')
            ?.docLength === 1,
      );
      await viewer.getByText('测试文档.pdf', { exact: true }).waitFor();
      const pdfFrame = page.frames().find((f) => f.url().startsWith('shelf-preview:'));
      assert.equal(await pdfFrame.evaluate(() => typeof window.teachshelf), 'undefined');
    }
    const state = await dialog.evaluate((el) => ({
      image: el.querySelector('img') ? { width: el.querySelector('img').naturalWidth } : null,
      audio: el.querySelector('audio')
        ? {
            ready: el.querySelector('audio').readyState,
            error: el.querySelector('audio').error?.message,
            duration: el.querySelector('audio').duration,
          }
        : null,
      iframe: el.querySelector('iframe')?.src,
    }));
    results.push({ name, state, frames: page.frames().map((f) => f.url()) });
    assert.ok(!page.frames().some((f) => f.url().startsWith('chrome-error:')));
    await page.screenshot({ path: path.join(evidence, 'media-' + name + '.png') });
    await dialog.getByRole('button', { name: '关闭', exact: true }).click();
  }
  // Request more than a full cache of URLs while one media stream is being read.
  const issue = (count) =>
    page.evaluate(async (count) => {
      const { materials } = (await window.teachshelf.snapshot()).state;
      const { id } = materials.find((m) => m.originalName === '测试音频.wav');
      const urls = [];
      for (let i = 0; i < count; i++) urls.push((await window.teachshelf.previewMaterial(id)).url);
      return urls;
    }, count);
  const readRange = (url, start) =>
    app.evaluate(
      async ({ net }, { url, start }) => {
        const response = await net.fetch(url, {
          headers: { Range: 'bytes=' + start + '-' + (start + 3) },
        });
        const bytes = await response.arrayBuffer();
        // Chromium can serve file ranges with status 200. Check the exact slice.
        return response.ok ? Buffer.from(bytes).toString('ascii') : response.status;
      },
      { url, start },
    );
  const [playing, idle] = await issue(100);
  assert.equal(await readRange(playing, 0), 'RIFF');
  const [newest] = await issue(1);
  assert.equal(await readRange(playing, 8), 'WAVE');
  assert.equal(await readRange(idle, 0), 404);
  assert.equal(await readRange(newest, 0), 'RIFF');
  const disguised = path.join(root, '伪装文档.pdf');
  await fs.writeFile(disguised, '<html><script>window.previewExecuted=true</script></html>');
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  }, disguised);
  const rejected = await page.evaluate(async () => {
    await window.teachshelf.importFiles({ copy: true });
    const result = await window.teachshelf.snapshot();
    const file = result.state.materials.find((m) => m.originalName === '伪装文档.pdf');
    try {
      await window.teachshelf.previewMaterial(file.id);
      return false;
    } catch (e) {
      return String(e).includes('PDF');
    }
  });
  assert.equal(rejected, true);
  assert.deepEqual(errors, []);
  console.log(
    'PASS PDF viewer renders one page with no renderer API; image decodes; audio Range requests survive token eviction; disguised PDF rejected',
  );
  await fs.writeFile(
    path.join(evidence, 'media-preview-e2e.json'),
    JSON.stringify({ results, errors, disguisedPDFRejected: rejected }, null, 2),
  );
} finally {
  await app.close();
}
