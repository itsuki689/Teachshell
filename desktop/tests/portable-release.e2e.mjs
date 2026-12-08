/** Launch the real NSIS portable wrapper, without overriding its directory or app data. */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

assert.equal(process.platform, 'win32', 'Run the portable launcher test on Windows');
const { version } = JSON.parse(await fs.readFile('package.json', 'utf8'));
const filename = `Teachshell-${version}-win-x64-portable.exe`;
const scratch = await fs.realpath(
  await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-portable-launch-')),
);
let directory = path.join(scratch, '便携 应用');
const host = path.join(scratch, 'isolated-host');
await fs.mkdir(directory);
await fs.mkdir(host);
await fs.copyFile(path.resolve('release', filename), path.join(directory, filename));
const env = { ...process.env, APPDATA: host, LOCALAPPDATA: host };
for (const key of Object.keys(env))
  if (
    key.startsWith('TEACHSHELF_TEST_') ||
    key.startsWith('PORTABLE_EXECUTABLE') ||
    key === 'ELECTRON_RUN_AS_NODE'
  )
    delete env[key];
let child, browser, page, exited;
const steps = [];
async function launch(name) {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  child = spawn(
    path.join(directory, name),
    [`--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1'],
    { env, cwd: scratch, stdio: 'ignore' },
  );
  exited = once(child, 'close').then(([code]) => code);
  let last;
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    assert.equal(child.exitCode, null, 'Portable wrapper exited before opening the app');
    try {
      // The wrapper runs on this host. Keep file inputs backed by native paths for importDropped.
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, {
        isLocal: true,
        timeout: 1500,
      });
      break;
    } catch (error) {
      last = error;
      await delay(250);
    }
  }
  assert.ok(browser, String(last));
  const context = browser.contexts()[0];
  page = context.pages()[0] ?? (await context.waitForEvent('page', { timeout: 30000 }));
  await page.waitForSelector('.app-body', { timeout: 30000 });
}
async function close() {
  await page.evaluate(() => window.close()).catch(() => {});
  let timer;
  try {
    const code = await Promise.race([
      exited,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Portable app did not close cleanly')), 30000);
      }),
    ]);
    assert.equal(code, 0);
  } finally {
    clearTimeout(timer);
  }
  await browser.close().catch(() => {});
  child = browser = page = undefined;
}
async function readSettings() {
  return JSON.parse(
    await fs.readFile(path.join(directory, 'TeachshellData/desktop-settings.json'), 'utf8'),
  );
}
async function renameAfterExit(from, to) {
  // Windows can briefly retain a sharing lock after the portable wrapper closes.
  const deadline = Date.now() + 30_000;
  for (;;) {
    try {
      return await fs.rename(from, to);
    } catch (error) {
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || Date.now() >= deadline) throw error;
      await delay(250);
    }
  }
}
try {
  await launch(filename);
  const courseID = await page.evaluate(async () => {
    const snapshot = await window.teachshelf.createCourse({ name: '移动后保留的课程' });
    await window.teachshelf.saveSettings({ theme: 'dark', model: 'portable-retained' });
    localStorage.setItem('portable-test-marker', 'retained');
    return snapshot.state.courses[0].id;
  });
  const source = path.join(scratch, '讲义.txt');
  await fs.writeFile(source, '便携文件内容');
  const input = await page.evaluateHandle(() => {
    const element = document.createElement('input');
    element.type = 'file';
    element.hidden = true;
    return document.body.appendChild(element);
  });
  await input.setInputFiles(source);
  const imported = await input.evaluate((element, id) => {
    const files = Array.from(element.files);
    element.remove();
    return window.teachshelf.importDropped(files, { courseID: id, copy: true });
  }, courseID);
  assert.deepEqual(imported, { imported: 1, skipped: 0, errors: [] });
  const before = await page.evaluate(() => window.teachshelf.snapshot());
  const material = before.state.materials.find(
    (item) => item.courseID === courseID && item.originalName === path.basename(source),
  );
  assert.ok(material?.isManaged, 'The running app must import the portable document before exit');
  const status = await page.evaluate(() => window.teachshelf.dataUpgradeStatus());
  assert.equal(status.libraryPath, path.join(directory, 'TeachshellData/Library'));
  assert.equal((await readSettings()).libraryPath, './TeachshellData/Library');
  await close();
  const token = (await readSettings()).mcpToken;
  steps.push('real launcher creates sibling data, settings, library and session storage');
  const moved = path.join(scratch, '移动后 另一个目录');
  await renameAfterExit(directory, moved);
  directory = moved;
  // A downloaded newer EXE can have a different filename; data folder identity is fixed.
  await renameAfterExit(
    path.join(directory, filename),
    path.join(directory, 'Teachshell-portable.exe'),
  );
  await launch('Teachshell-portable.exe');
  const snapshot = await page.evaluate(() => window.teachshelf.snapshot());
  assert.equal(snapshot.root, path.join(directory, 'TeachshellData/Library'));
  assert.equal(snapshot.state.courses[0].name, '移动后保留的课程');
  assert.ok(snapshot.state.materials.some((m) => m.id === material.id));
  assert.equal(
    await fs.readFile(path.join(directory, 'TeachshellData/Library', material.storedPath), 'utf8'),
    '便携文件内容',
  );
  assert.equal(
    (await page.evaluate(() => window.teachshelf.settings())).ai.model,
    'portable-retained',
  );
  assert.equal(await page.evaluate(() => localStorage.getItem('portable-test-marker')), 'retained');
  assert.equal((await readSettings()).mcpToken, token);
  const movedStatus = await page.evaluate(() => window.teachshelf.dataUpgradeStatus());
  assert.equal(movedStatus.state, 'reused');
  assert.equal(movedStatus.libraryPath, path.join(directory, 'TeachshellData/Library'));
  await close();
  assert.equal(
    await fs.stat(path.join(host, 'teachshelf-desktop/desktop-settings.json')).then(
      () => true,
      () => false,
    ),
    false,
  );
  steps.push(
    'moving directory and renaming EXE retains managed documents, settings, session and upgrade history',
  );
  for (const step of steps) console.log('PASS portable:', step);
  const evidence = process.env.TEACHSHELF_SCREENSHOT_DIR;
  if (evidence) {
    await fs.mkdir(evidence, { recursive: true });
    await fs.writeFile(
      path.join(evidence, 'portable-release.json'),
      JSON.stringify({ version, steps }, null, 2),
    );
  }
} finally {
  if (child && child.exitCode === null) {
    await page?.evaluate(() => window.close()).catch(() => {});
    // Only terminate the disposable test process tree if graceful cleanup failed.
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5000))]);
    if (child.exitCode === null) {
      const kill = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F']);
      await once(kill, 'exit');
    }
  }
  await browser?.close().catch(() => {});
  await fs.rm(scratch, { recursive: true, force: true, maxRetries: 8, retryDelay: 500 });
}
