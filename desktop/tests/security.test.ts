import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canOpenDocument } from '../electron/services/resource/openable.ts';
import { applyAIEndpoint } from '../electron/services/storage/settings-policy.ts';
import { trustedSender, materialPatch, taskInput } from '../electron/main/validation.ts';

test('opening files permits documents but denies executable and script OS handlers', () => {
  for (const filename of [
    '中文课件.PDF',
    'slides.pptx',
    'audio.mp3',
    'C:\\课程\\讲义.docx',
    '/课程/笔记.txt',
  ])
    assert.equal(canOpenDocument(filename), true, filename);
  for (const ext of [
    'app',
    'exe',
    'command',
    'scpt',
    'applescript',
    'workflow',
    'terminal',
    'hta',
    'wsf',
    'jse',
    'vbe',
    'cpl',
    'msc',
    'reg',
    'desktop',
    'sh',
    'js',
    'ps1',
    'lnk',
    'url',
    'bat',
    'cmd',
    'scr',
  ])
    assert.equal(canOpenDocument('lecture.pdf.' + ext), false, ext);
  for (const filename of ['README', 'program', 'notes.pdf.exe', 'script.py', 'binary.so'])
    assert.equal(canOpenDocument(filename), false, filename);
});

test('API credentials remain bound to the exact normalized completion endpoint', () => {
  const settings = {
    baseURL: 'https://model.example/v1',
    encryptedKey: 'encrypted-fixture',
    keyEndpoint: 'https://model.example/v1/chat/completions',
    model: 'fixture',
  };
  const equivalent = applyAIEndpoint(
    settings,
    'secret-fixture',
    'https://MODEL.example:443/v1/chat/completions',
  );
  assert.equal(equivalent.apiKey, 'secret-fixture');
  assert.equal(equivalent.value.encryptedKey, 'encrypted-fixture');
  for (const target of [
    'https://other.example/v1',
    'https://model.example/another',
    'http://127.0.0.1:1234/v1',
  ]) {
    const changed = applyAIEndpoint(settings, 'secret-fixture', target);
    assert.equal(changed.apiKey, '');
    assert.equal(changed.value.encryptedKey, undefined);
    assert.equal(changed.value.keyEndpoint, undefined);
    assert.equal(changed.value.model, 'fixture');
  }
  assert.equal(settings.encryptedKey, 'encrypted-fixture');
  assert.equal(
    applyAIEndpoint(
      { ...settings, keyEndpoint: 'https://other.example/v1/chat/completions' },
      'secret-fixture',
    ).apiKey,
    '',
  );
  for (const target of [
    'http://remote.example/v1',
    'https://secret@model.example/v1',
    'https://model.example/v1?q=secret',
    'file:///etc/passwd',
  ])
    assert.throws(() => applyAIEndpoint(settings, 'secret-fixture', target));
});

test('IPC sender and strict patch validation deny embedded website and filesystem fields', () => {
  const expected = 'file:///app/dist/index.html';
  assert.equal(trustedSender(7, expected, true, 7, expected), true);
  for (const [sender, url, main] of [
    [8, expected, true],
    [7, expected, false],
    [7, 'https://selearning.nju.edu.cn', true],
    [7, expected + '?injected', true],
  ] as const)
    assert.equal(trustedSender(sender, url, main, 7, expected), false);
  assert.throws(() => materialPatch.parse({ storedPath: '/etc/passwd' }));
  assert.throws(() => materialPatch.parse({ sourcePath: '/home/private' }));
  assert.throws(() => materialPatch.parse({ isManaged: false }));
  assert.throws(() => taskInput.parse({ title: 'task', repeatRule: { frequency: 'daily' } }));
});
