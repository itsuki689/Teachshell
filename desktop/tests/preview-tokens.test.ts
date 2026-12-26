import assert from 'node:assert/strict';
import test from 'node:test';
import { PreviewTokens } from '../electron/services/resource/preview-tokens.ts';

const file = { id: 'movie', root: '/library', mime: 'video/mp4' };

test('preview cache evicts only the least recently read token, preserving range reads', () => {
  const tokens = new PreviewTokens();
  const issued = Array.from({ length: 100 }, () => tokens.issue(file));
  assert.equal(new Set(issued).size, 100);
  assert.equal(tokens.resolve(issued[0], file.root), file);
  assert.equal(tokens.resolve(issued[1], '/other'), undefined);
  const next = tokens.issue(file);
  assert.equal(tokens.resolve(issued[1], file.root), undefined);
  assert.equal(tokens.resolve(next, file.root), file);
  for (const token of [issued[0], ...issued.slice(2)])
    assert.equal(tokens.resolve(token, file.root), file);
});

test('switching libraries invalidates even a recently accessed preview and in-flight reads', () => {
  const tokens = new PreviewTokens();
  const token = tokens.issue(file);
  assert.equal(tokens.resolve(token, file.root), file);
  tokens.clear();
  tokens.issue(file);
  assert.equal(tokens.resolve(token, file.root), undefined);
});
