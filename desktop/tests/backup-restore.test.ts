import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Repository, copyLibrary } from '../electron/services/storage/repository.ts';
import {
  recoverBackupRestore,
  restoreBackupTransaction,
  RestoreInterruption,
} from '../electron/services/storage/backup-restore.ts';
import { digest } from '../electron/services/storage/atomic.ts';

async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-restore-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const live = await Repository.open(path.join(root, 'live'), { create: true });
  const source = await Repository.open(path.join(root, 'source'), { create: true });
  t.after(() => live.close());
  t.after(() => source.close());
  await live.createCourse({ name: '当前课程' });
  await source.createCourse({ name: '备份课程' });
  const current = path.join(root, '当前资料.txt'),
    previous = path.join(root, '备份资料.txt');
  await fs.writeFile(current, 'current bytes');
  await fs.writeFile(previous, 'backup bytes');
  await live.importFiles([current], { courseID: live.state.courses[0].id });
  await source.importFiles([previous], { courseID: source.state.courses[0].id });
  await fs.writeFile(path.join(live.root, 'files/旧孤立文件.bin'), 'orphan bytes');
  await fs.writeFile(path.join(source.root, 'files/备份孤立文件.bin'), 'backup orphan bytes');
  await fs.mkdir(path.join(live.root, 'History/older'), { recursive: true });
  await fs.writeFile(path.join(live.root, 'History/older/sentinel'), 'keep older history');
  await fs.mkdir(path.join(source.root, 'History/source'), { recursive: true });
  await fs.writeFile(path.join(source.root, 'History/source/sentinel'), 'backup older history');
  await fs.writeFile(path.join(live.root, '.desktop-chat.json'), 'current chat');
  await fs.writeFile(
    path.join(source.root, '.desktop-chat.json'),
    JSON.stringify({
      version: 1,
      messages: [{ id: 'backup', role: 'user', content: 'backup chat', createdAt: 1 }],
      wire: [],
    }),
  );
  await live.sync();
  await source.sync();
  const backup = path.join(root, 'backup');
  await source.backup(backup);
  return { root, live, source, backup };
}
async function prepare(source: string, stage: string) {
  await copyLibrary(source, stage);
  const repo = await Repository.open(stage);
  await repo.close();
}
const index = (root: string) => fs.readFile(path.join(root, 'library.json'), 'utf8');
async function archives(root: string) {
  return (await fs.readdir(path.join(root, 'History'))).filter((n) => n.startsWith('Restore-'));
}

test('restore replaces active data in place, archives old files and chat, preserves both histories and source', async (t) => {
  const { live, backup } = await fixture(t);
  const old = live.state,
    oldWorkspace = live.workspaceID,
    before = await index(backup);
  await live.savePlan({ title: '待撤销计划' });
  const result = await live.restoreBackup(backup);
  assert.equal(live.revision, digest(JSON.stringify(result.state)));
  assert.equal(live.revision, result.revision);
  assert.equal(result.root, live.root);
  assert.notEqual(result.workspaceID, oldWorkspace);
  assert.equal(result.canUndoPlan, false);
  assert.equal(live.state.courses[0].name, '备份课程');
  assert.equal(
    await fs.readFile(path.join(live.root, live.state.materials[0].storedPath), 'utf8'),
    'backup bytes',
  );
  const [archive] = await archives(live.root);
  assert.ok(archive);
  assert.equal(
    await fs.readFile(
      path.join(live.root, 'History', archive, old.materials[0].storedPath),
      'utf8',
    ),
    'current bytes',
  );
  assert.equal(
    await fs.readFile(path.join(live.root, 'History', archive, 'files/旧孤立文件.bin'), 'utf8'),
    'orphan bytes',
  );
  assert.equal(
    await fs.readFile(path.join(live.root, 'History', archive, '.desktop-chat.json'), 'utf8'),
    'current chat',
  );
  assert.equal(
    await fs.readFile(path.join(live.root, '.desktop-chat.json'), 'utf8'),
    JSON.stringify({
      version: 1,
      messages: [{ id: 'backup', role: 'user', content: 'backup chat', createdAt: 1 }],
      wire: [],
    }),
  );
  assert.equal(
    await fs.readFile(path.join(live.root, 'History/older/sentinel'), 'utf8'),
    'keep older history',
  );
  assert.equal(
    await fs.readFile(
      path.join(live.root, 'History', archive, 'BackupHistory/source/sentinel'),
      'utf8',
    ),
    'backup older history',
  );
  assert.equal(await index(backup), before);
  await live.close();
  const reopened = await Repository.open(live.root);
  t.after(() => reopened.close());
  assert.equal(reopened.state.courses[0].name, '备份课程');
  assert.equal(reopened.state.materials.length, 1);
});

test('restore rejects source containment, pending native transactions, missing files and symlinks without touching live data', async (t) => {
  const { live, backup, root } = await fixture(t);
  const before = await index(live.root);
  await assert.rejects(live.restoreBackup(live.root), /以外/);
  await fs.writeFile(path.join(backup, '.backup-restore.json'), 'invalid');
  await assert.rejects(live.restoreBackup(backup), /原生事务/);
  await fs.unlink(path.join(backup, '.backup-restore.json'));
  await fs.symlink(root, path.join(backup, 'link'));
  await assert.rejects(live.restoreBackup(backup), /符号链接/);
  await fs.unlink(path.join(backup, 'link'));
  const state = JSON.parse(await index(backup));
  await fs.unlink(path.join(backup, state.materials[0].storedPath));
  await assert.rejects(live.restoreBackup(backup), /缺失/);
  assert.equal(await index(live.root), before);
  assert.equal(live.state.courses[0].name, '当前课程');
  assert.equal(
    (await fs.readdir(live.root)).some((n) => n.startsWith('.desktop-restore')),
    false,
  );
});

test('stale restore guards reject before a selected backup can replace newer work', async (t) => {
  const { live, backup } = await fixture(t);
  const expected = live.snapshot().revision;
  await live.createCourse({ name: '后来添加' });
  await assert.rejects(
    live.withMutationGuard(
      (state) => {
        if (digest(JSON.stringify(state)) !== expected) throw new Error('过期');
      },
      () => live.restoreBackup(backup),
    ),
    /过期/,
  );
  assert.equal(live.state.courses.length, 2);
  assert.equal((await archives(live.root)).length, 0);
});

for (const point of ['prepared', 'old:files', 'new:files', 'new:.desktop-chat.json', 'index']) {
  test('restart settles interrupted restore at ' + point, async (t) => {
    const { live, backup } = await fixture(t);
    const original = live.state;
    await live.close();
    await assert.rejects(
      restoreBackupTransaction(live.root, backup, {
        prepare,
        fault: (p) => {
          if (p === point) throw new RestoreInterruption('process death');
        },
      }),
      /process death/,
    );
    const reopened = await Repository.open(live.root);
    t.after(() => reopened.close());
    assert.equal(reopened.state.courses[0].name, point === 'index' ? '备份课程' : '当前课程');
    assert.equal(
      await fs.readFile(path.join(reopened.root, reopened.state.materials[0].storedPath), 'utf8'),
      point === 'index' ? 'backup bytes' : 'current bytes',
    );
    if (point !== 'index') assert.deepEqual(reopened.state, JSON.parse(JSON.stringify(original)));
    assert.equal(
      (await fs.readdir(live.root)).some((n) => n.startsWith('.desktop-restore')),
      false,
    );
  });
}

test('restore recovery rejects a replaced sidecar even when its bytes match', async (t) => {
  const { live, backup } = await fixture(t);
  await live.close();
  await assert.rejects(
    restoreBackupTransaction(live.root, backup, {
      prepare,
      fault: (point) => {
        if (point === 'index') throw new RestoreInterruption('stop');
      },
    }),
    /stop/,
  );
  const sidecar = path.join(live.root, '.desktop-chat.json');
  const preserved = path.join(live.root, 'preserved-chat.json');
  const before = await index(live.root);
  await fs.rename(sidecar, preserved);
  await fs.copyFile(preserved, sidecar);
  const journal = await fs.readFile(path.join(live.root, '.desktop-restore.json'), 'utf8');
  await assert.rejects(recoverBackupRestore(live.root), /已恢复目录不完整/);
  assert.equal(await index(live.root), before);
  assert.equal(await fs.readFile(path.join(live.root, '.desktop-restore.json'), 'utf8'), journal);
  assert.deepEqual(await fs.readFile(sidecar), await fs.readFile(preserved));
});

test('ordinary file-install failure rolls back old bytes immediately', async (t) => {
  const { live, backup } = await fixture(t);
  const before = await index(live.root);
  await live.close();
  await assert.rejects(
    restoreBackupTransaction(live.root, backup, {
      prepare,
      fault: (p) => {
        if (p === 'new:files') throw new Error('disk failure');
      },
    }),
    /disk failure/,
  );
  assert.equal(await index(live.root), before);
  assert.equal(
    await fs.readFile(path.join(live.root, '.desktop-chat.json'), 'utf8'),
    'current chat',
  );
  assert.equal((await fs.readdir(live.root)).includes('.desktop-restore.json'), false);
});

test('tampered restore paths or directory identities block recovery without changing any content', async (t) => {
  const { live, backup } = await fixture(t);
  await live.close();
  await assert.rejects(
    restoreBackupTransaction(live.root, backup, {
      prepare,
      fault: (p) => {
        if (p === 'prepared') throw new RestoreInterruption('stop');
      },
    }),
  );
  const journal = path.join(live.root, '.desktop-restore.json'),
    raw = await fs.readFile(journal, 'utf8'),
    j = JSON.parse(raw),
    before = await index(live.root);
  await fs.writeFile(journal, JSON.stringify({ ...j, archive: '../escape' }));
  await assert.rejects(recoverBackupRestore(live.root), /日志无效/);
  await fs.writeFile(journal, raw);
  await fs.rename(path.join(live.root, j.stage), path.join(live.root, j.stage + '-preserved'));
  await fs.mkdir(path.join(live.root, j.stage));
  await assert.rejects(recoverBackupRestore(live.root), /身份不匹配/);
  assert.equal(await index(live.root), before);
});

test('restore preserves future backup sidecars and does not modify external references or mounted folders', async (t) => {
  const { live, source, root } = await fixture(t);
  const external = path.join(root, 'external.txt'),
    mount = path.join(root, 'external-homework');
  await fs.writeFile(external, 'external unchanged');
  await fs.mkdir(mount);
  await fs.writeFile(path.join(mount, 'work.txt'), 'mounted unchanged');
  await source.importFiles([external], { copy: false });
  await source.setHomeworkFolder(source.state.courses[0].id, mount);
  await fs.writeFile(path.join(source.root, 'future-business.json'), 'future backup bytes');
  await fs.writeFile(path.join(live.root, 'future-business.json'), 'current future bytes');
  const backup = path.join(root, 'with-external');
  await source.backup(backup);
  await live.restoreBackup(backup);
  assert.equal(await fs.readFile(external, 'utf8'), 'external unchanged');
  assert.equal(await fs.readFile(path.join(mount, 'work.txt'), 'utf8'), 'mounted unchanged');
  assert.equal(live.state.courses[0].homeworkFolder, mount);
  assert.equal(live.state.materials.find((m) => !m.isManaged)?.sourcePath, external);
  assert.equal(
    await fs.readFile(path.join(live.root, 'future-business.json'), 'utf8'),
    'current future bytes',
  );
  const [archive] = await archives(live.root);
  const backupHistory = path.join(live.root, 'History', archive, 'BackupHistory');
  const metadata = (await fs.readdir(backupHistory)).find((n) => n.startsWith('BackupMetadata-'))!;
  assert.equal(
    await fs.readFile(path.join(backupHistory, metadata, 'future-business.json'), 'utf8'),
    'future backup bytes',
  );
});

test('corrupted backup chat is rejected before replacing current library', async (t) => {
  const { live, backup } = await fixture(t);
  const before = await index(live.root);
  await fs.writeFile(path.join(backup, '.desktop-chat.json'), 'not JSON');
  await assert.rejects(live.restoreBackup(backup), /聊天历史损坏/);
  assert.equal(await index(live.root), before);
});

test('failed restore rollback blocks every later queued write until restart recovery', async (t) => {
  const { live, backup } = await fixture(t);
  const before = await index(live.root);
  const rename = fs.rename.bind(fs);
  let installing = true;
  const injected = t.mock.method(fs, 'rename', async (from, to) => {
    const source = String(from),
      target = String(to);
    if (source === path.join(live.root, 'files') && !installing)
      throw new Error('rollback I/O failure');
    await rename(from, to);
    if (target === path.join(live.root, 'files') && source.includes('.desktop-restore-')) {
      installing = false;
      throw new Error('install I/O failure');
    }
  });
  await assert.rejects(live.restoreBackup(backup), /rollback I\/O failure/);
  injected.mock.restore();
  await assert.rejects(live.createCourse({ name: '不得写入' }), /恢复尚未完成/);
  await assert.rejects(live.sync(), /恢复尚未完成/);
  assert.equal(await index(live.root), before);
  assert.equal((await fs.readdir(live.root)).includes('.desktop-restore.json'), true);
  await live.close();
  const reopened = await Repository.open(live.root);
  t.after(() => reopened.close());
  assert.equal(reopened.state.courses[0].name, '当前课程');
  assert.equal(await index(live.root), before);
  await reopened.createCourse({ name: '恢复后可写' });
});

test('overlapping restore and ordinary file transaction journals preserve the entire recovery scene', async (t) => {
  const { live, backup } = await fixture(t);
  await live.close();
  await assert.rejects(
    restoreBackupTransaction(live.root, backup, {
      prepare,
      fault: (point) => {
        if (point === 'prepared') throw new RestoreInterruption('stop');
      },
    }),
    /stop/,
  );
  const current = await index(live.root);
  const other = JSON.stringify({
    version: 1,
    before: digest(current),
    after: digest('next'),
    ops: [],
  });
  await fs.writeFile(path.join(live.root, '.desktop-transaction.json'), other);
  const restore = await fs.readFile(path.join(live.root, '.desktop-restore.json'), 'utf8');
  await assert.rejects(Repository.open(live.root), /事务重叠/);
  assert.equal(await index(live.root), current);
  assert.equal(await fs.readFile(path.join(live.root, '.desktop-transaction.json'), 'utf8'), other);
  assert.equal(await fs.readFile(path.join(live.root, '.desktop-restore.json'), 'utf8'), restore);
});

test('restore rejects both previously queued mutations and late operations from an older IPC workspace', async (t) => {
  const { live, backup } = await fixture(t);
  let resume!: () => void;
  const dialog = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const late = assert.rejects(
    live.withRequestWorkspace(async () => {
      await dialog;
      return live.createCourse({ name: '迟到的选择' });
    }),
    /已还原/,
  );
  const restoring = live.restoreBackup(backup);
  const queued = assert.rejects(live.createCourse({ name: '旧排队操作' }), /已还原/);
  await restoring;
  resume();
  await Promise.all([late, queued]);
  assert.deepEqual(
    live.state.courses.map((c) => c.name),
    ['备份课程'],
  );
  await live.createCourse({ name: '新操作' });
  assert.equal(live.state.courses.length, 2);
});

test('a source restore beginning during copy rejects publication without changing live contents', async (t) => {
  const { live, backup } = await fixture(t);
  const before = await index(live.root),
    copy = fs.copyFile.bind(fs);
  let injected = false;
  const mock = t.mock.method(fs, 'copyFile', async (from, to, mode) => {
    await copy(from, to, mode);
    if (!injected && String(from).startsWith(backup + path.sep)) {
      injected = true;
      await fs.writeFile(path.join(backup, '.desktop-restore.json'), '{}');
    }
  });
  await assert.rejects(live.restoreBackup(backup), /未完成事务/);
  mock.mock.restore();
  assert.equal(await index(live.root), before);
  assert.equal(
    (await fs.readdir(live.root)).some((n) => n.startsWith('.desktop-restore')),
    false,
  );
  await live.createCourse({ name: '仍可保存' });
});

test('journal publication followed by an I/O error keeps the recovery stage intact on restart', async (t) => {
  const { live, backup } = await fixture(t);
  const original = await index(live.root);
  const journal = path.join(live.root, '.desktop-restore.json');
  const rename = fs.rename.bind(fs);
  const injected = t.mock.method(fs, 'rename', async (from, to) => {
    await rename(from, to);
    if (to === journal) throw new Error('directory sync failed after rename');
  });
  await assert.rejects(live.restoreBackup(backup), /directory sync failed/);
  injected.mock.restore();
  await live.close();
  const reopened = await Repository.open(live.root);
  t.after(() => reopened.close());
  assert.equal(await index(live.root), original);
  assert.equal(
    await fs.readFile(path.join(live.root, reopened.state.materials[0].storedPath), 'utf8'),
    'current bytes',
  );
  await assert.rejects(fs.stat(journal), { code: 'ENOENT' });
  await reopened.createCourse({ name: '恢复后可写' });
});

test('an error after verified restore journal removal cannot leave the repository showing old data', async (t) => {
  const { live, backup } = await fixture(t);
  const workspace = live.workspaceID;
  const journal = path.join(live.root, '.desktop-restore.json');
  const unlink = fs.unlink.bind(fs);
  const injected = t.mock.method(fs, 'unlink', async (file) => {
    await unlink(file);
    if (file === journal) throw new Error('cleanup sync failed after unlink');
  });
  await live.restoreBackup(backup);
  injected.mock.restore();
  assert.notEqual(live.workspaceID, workspace);
  assert.equal(live.state.courses[0].name, '备份课程');
  assert.equal(
    await fs.readFile(path.join(live.root, live.state.materials[0].storedPath), 'utf8'),
    'backup bytes',
  );
  assert.equal((await archives(live.root)).length, 1);
  await live.createCourse({ name: '新内容可写' });
  await live.close();
  const reopened = await Repository.open(live.root);
  t.after(() => reopened.close());
  assert.equal(reopened.state.courses.length, 2);
});
