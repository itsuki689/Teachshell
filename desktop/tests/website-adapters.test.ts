import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {
  WebsiteAdapterRegistry,
  adapterURL,
} from '../electron/services/website/adapters/registry.ts';
import { njuTeaching, njuTimetable } from '../electron/services/website/adapters/nju.ts';
import { websiteAdapters, loginAdapterID } from '../electron/services/website/adapters/index.ts';

const otherSchool = {
  ...njuTimetable,
  id: 'example-timetable',
  legacyKind: undefined,
  name: '测试学校课表',
  entryURL: 'https://portal.example.edu/timetable',
  allowedHosts: ['portal.example.edu', 'login.example.edu'],
  parser: 'example.js',
};

test('built-in IDs retain legacy selectors, exact NJU URLs and session partitions', () => {
  assert.equal(websiteAdapters.resolve('timetable').id, 'nju-undergraduate-timetable');
  assert.equal(websiteAdapters.resolve('teaching').id, loginAdapterID);
  for (const kind of ['teaching', 'timetable']) {
    const adapter = websiteAdapters.resolve(kind);
    assert.equal(websiteAdapters.partition('library-a', kind), 'teachshelf-library-a-' + kind);
    assert.equal(
      websiteAdapters.partition('library-a', adapter.id),
      websiteAdapters.partition('library-a', kind),
    );
    assert.equal(adapterURL(adapter.entryURL, adapter).href, adapter.entryURL);
  }
  assert.equal(websiteAdapters.resolve('timetable').parser, 'timetable.js');
});

test('another school registers without changing dispatch and cannot share school/workspace sessions', () => {
  const registry = new WebsiteAdapterRegistry([njuTeaching, njuTimetable, otherSchool]);
  assert.equal(registry.list(loginAdapterID).length, 3);
  assert.equal(registry.resolve(otherSchool.id).parser, 'example.js');
  assert.notEqual(
    registry.partition('library-a', otherSchool.id),
    registry.partition('library-a', 'timetable'),
  );
  assert.notEqual(
    registry.partition('library-a', otherSchool.id),
    registry.partition('library-b', otherSchool.id),
  );
  assert.equal(
    adapterURL(otherSchool.entryURL, registry.resolve(otherSchool.id)).hostname,
    'portal.example.edu',
  );
  assert.throws(() => adapterURL(njuTimetable.entryURL, registry.resolve(otherSchool.id)), /HTTPS/);
  assert.throws(() => adapterURL(otherSchool.entryURL, registry.resolve('timetable')), /HTTPS/);
  assert.equal(registry.list(loginAdapterID).filter((item) => item.canRememberLogin).length, 1);
});

test('registered domains reject wildcard lookalikes, credentials, non-HTTPS and nonstandard ports', () => {
  for (const url of [
    'http://ehallapp.nju.edu.cn/',
    'https://ehallapp.nju.edu.cn.evil.example/',
    'https://sub.ehallapp.nju.edu.cn/',
    'https://ehallapp.nju.edu.cn@evil.example/',
    'https://user:password@ehallapp.nju.edu.cn/',
    'https://ehallapp.nju.edu.cn:8443/',
    'file:///etc/passwd',
  ])
    assert.throws(() => adapterURL(url, websiteAdapters.resolve('timetable')));
  assert.equal(
    adapterURL('https://authserver.nju.edu.cn:443/login', njuTimetable).hostname,
    'authserver.nju.edu.cn',
  );
  for (const id of ['unknown', '__proto__', '../timetable.js', 'https://evil.example/'])
    assert.throws(() => websiteAdapters.resolve(id), /未注册/);
});

test('registry rejects ambiguous identities, unsafe parser resources and invalid definitions', () => {
  assert.throws(() => new WebsiteAdapterRegistry([njuTimetable, njuTimetable]), /重复/);
  assert.throws(
    () => new WebsiteAdapterRegistry([njuTimetable, { ...otherSchool, legacyKind: 'timetable' }]),
    /重复/,
  );
  for (const patch of [
    { id: 'timetable' },
    { id: '../example' },
    { kind: 'unknown' },
    { allowedHosts: ['*.nju.edu.cn'] },
    { allowedHosts: ['ehallapp.nju.edu.cn/path'] },
    { allowedHosts: [] },
    { entryURL: 'https://evil.example/' },
    { parser: undefined },
    { parser: '../timetable.js' },
    { parser: '/tmp/timetable.js' },
    { parser: 'https://evil.example/script.js' },
    { kind: 'teaching', parser: 'timetable.js' },
    { legacyKind: 'teaching' },
  ])
    assert.throws(() => new WebsiteAdapterRegistry([{ ...njuTimetable, ...patch } as any]));
});

test('registry owns immutable policies and returns only detached public metadata', () => {
  const definition = { ...otherSchool, allowedHosts: [...otherSchool.allowedHosts] };
  const registry = new WebsiteAdapterRegistry([definition]);
  definition.allowedHosts.push('evil.example');
  definition.parser = 'evil.js';
  const adapter = registry.resolve(otherSchool.id);
  assert.equal(adapter.parser, 'example.js');
  assert.throws(() => adapterURL('https://evil.example/', adapter));
  assert.throws(() => (adapter.allowedHosts as string[]).push('evil.example'));
  const info = registry.list(loginAdapterID)[0];
  assert.equal('parser' in info, false);
  assert.equal('allowedHosts' in info, false);
  info.entryURL = 'https://evil.example/';
  assert.equal(registry.list(loginAdapterID)[0].entryURL, otherSchool.entryURL);
});

test('every bundled timetable adapter references a shipped parser and preserves its attribution', async () => {
  for (const adapter of websiteAdapters.all()) {
    if (!adapter.parser) continue;
    const script = await fs.readFile(
      new URL('../electron/services/website/scripts/' + adapter.parser, import.meta.url),
      'utf8',
    );
    assert.match(script, /Reads timetable DOM only/);
    assert.match(script, /Apache-2.0/);
  }
});
