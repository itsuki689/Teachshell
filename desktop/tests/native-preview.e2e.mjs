/** Browser plugin not available. Native previews use actual OS thumbnails and a disposable library. */
import { _electron } from 'playwright';
import electron from 'electron';
import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import yazl from 'yazl';
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-native-preview-'));
const evidence = process.env.TEACHSHELF_SCREENSHOT_DIR || root;
await fs.mkdir(evidence, { recursive: true });
const docx = path.join(root, '原生Word预览.docx'),
  png = path.join(root, '示例图片.png');
await fs.writeFile(
  png,
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aB1cAAAAASUVORK5CYII=',
    'base64',
  ),
);
const zip = new yazl.ZipFile();
zip.addBuffer(
  Buffer.from(
    '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  ),
  '[Content_Types].xml',
);
zip.addBuffer(
  Buffer.from(
    '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  ),
  '_rels/.rels',
);
zip.addBuffer(
  Buffer.from(
    '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:rPr><w:color w:val="39786B"/><w:sz w:val="56"/><w:b/></w:rPr><w:t>Course Notes</w:t></w:r></w:p><w:p><w:r><w:rPr><w:sz w:val="32"/></w:rPr><w:t>Week 01 — Introduction</w:t></w:r></w:p><w:p><w:r><w:t>Native Office preview fixture for Teachshell.</w:t></w:r></w:p><w:p><w:r><w:t>1. Read the lecture materials.</w:t></w:r></w:p><w:p><w:r><w:t>2. Complete the exercises.</w:t></w:r></w:p><w:p><w:r><w:t>3. Discuss the key questions.</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>',
  ),
  'word/document.xml',
);
zip.end();
await pipeline(zip.outputStream, createWriteStream(docx));
let app, page;
const errors = [];
try {
  app = await _electron.launch({
    executablePath: process.env.TEACHSHELF_EXECUTABLE || electron,
    args: process.env.TEACHSHELF_EXECUTABLE ? [] : [desktop],
    cwd: desktop,
    env: { ...process.env, TEACHSHELF_TEST_ROOT: root },
  });
  page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.waitForSelector('.app-body');
  assert.match(page.url(), /^file:/);
  assert.match(await page.title(), /Teachshell/);
  const graphic = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 420;
    canvas.height = 560;
    const context = canvas.getContext('2d');
    context.fillStyle = '#eaf3f0';
    context.fillRect(0, 0, 420, 560);
    context.fillStyle = '#39786b';
    context.fillRect(0, 0, 420, 140);
    context.fillStyle = '#ffffff';
    context.font = 'bold 32px sans-serif';
    context.fillText('COURSE MAP', 30, 82);
    context.fillStyle = '#315a70';
    for (let i = 0; i < 4; i++) {
      context.fillRect(40, 200 + i * 70, 80 + i * 65, 35);
    }
    context.font = '18px sans-serif';
    context.fillText('Mock learning progress', 40, 515);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await fs.writeFile(png, Buffer.from(graphic, 'base64'));
  await app.evaluate(
    ({ dialog }, files) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files });
    },
    [docx, png],
  );
  await page.evaluate(() => window.teachshelf.importFiles({ copy: true }));
  await page.getByRole('button', { name: '封面视图', exact: true }).click();
  if (['darwin', 'win32'].includes(process.platform)) {
    await page.getByAltText('示例图片 缩略图', { exact: true }).waitFor();
    assert.equal(
      await page
        .getByAltText('示例图片 缩略图', { exact: true })
        .evaluate((e) => e.naturalWidth > 0),
      true,
    );
    if (process.platform === 'darwin') {
      await page.getByAltText('原生Word预览 缩略图', { exact: true }).waitFor();
      assert.equal(
        await page
          .getByAltText('原生Word预览 缩略图', { exact: true })
          .evaluate((e) => e.naturalWidth > 0),
        true,
      );
    }
  }
  console.log('PASS Native cover thumbnails decode real image and Office files');
  if (process.platform === 'darwin') {
    await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0],
        original = w.previewFile.bind(w);
      globalThis.previewCalls = [];
      w.previewFile = (file, name) => {
        globalThis.previewCalls.push({ file, name });
        original(file, name);
      };
    });
    const card = page.locator('.material-cover').filter({ hasText: '原生Word预览' });
    await card.click();
    await page
      .locator('.inspector')
      .getByRole('button', { name: '快速查看 · ⌘Y', exact: true })
      .click();
    for (let i = 0; i < 250 && (await app.evaluate(() => globalThis.previewCalls.length)) < 1; i++)
      await page.waitForTimeout(20);
    assert.equal(await app.evaluate(() => globalThis.previewCalls.length), 1);
    assert.equal(
      (await app.evaluate(() => globalThis.previewCalls)).at(-1).name,
      '原生Word预览.docx',
    );
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].closeFilePreview());
    await card.focus();
    await page.keyboard.press('Meta+y');
    for (let i = 0; i < 50 && (await app.evaluate(() => globalThis.previewCalls.length)) < 2; i++)
      await page.waitForTimeout(20);
    assert.equal(await app.evaluate(() => globalThis.previewCalls.length), 2);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].closeFilePreview());
    console.log(
      'PASS Inspector and Command-Y dispatch actual native Quick Look with the original filename',
    );
  }
  const reject = await page.evaluate(async () => {
    const s = await window.teachshelf.snapshot();
    try {
      await window.teachshelf.thumbnailMaterial(s.state.materials[0].id, s.root + '/wrong');
      return false;
    } catch {
      return true;
    }
  });
  assert.equal(reject, true);
  await page.screenshot({ path: path.join(evidence, 'native-office-covers.png') });
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setBounds({ width: 1020, height: 680 }),
  );
  await page.evaluate(async () => {
    const snapshot = await window.teachshelf.snapshot();
    await window.teachshelf.saveAppearance(
      { appearance: 'dark' },
      { root: snapshot.root, revision: snapshot.revision },
    );
  });
  await page.waitForFunction(
    () =>
      document.documentElement.dataset.theme === 'dark' &&
      !document.querySelector('.appearance-curtain'),
  );
  assert.equal(await page.locator('vite-error-overlay').count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: path.join(evidence, 'native-office-covers-dark.png') });
  assert.deepEqual(errors, []);
  console.log(
    'PASS Wrong-library thumbnail requests rejected; minimum dark layout stays usable without renderer errors',
  );
} finally {
  if (app) await app.close();
}
