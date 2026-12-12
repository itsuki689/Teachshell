import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { materialPath, materialRoot } from '../electron/services/filesystem/paths.ts';
import { Repository } from '../electron/services/storage/repository.ts';

export const sizes = [0, 1000, 3000, 10000];
export const saveSamples = 20;
export const warmups = 2;

// Build the fixture outside the timed region, with no active repository writer.
export async function seed(root, size) {
  const blank = await Repository.open(root, { create: true });
  let state;
  try {
    state = (await blank.savePlan({ title: '学习计划', hasExecutionTime: false })).state;
  } finally {
    await blank.close();
  }
  await fs.mkdir(path.join(root, materialRoot(state)), { recursive: true });
  for (let start = 0; start < size; start += 32) {
    const writes = [];
    for (let i = start; i < Math.min(start + 32, size); i++) {
      const title = '讲义-' + String(i).padStart(5, '0');
      const material = {
        id: randomUUID().toUpperCase(),
        title,
        originalName: title + '.txt',
        sourcePath: path.join(root, 'source', title + '.txt'),
        isManaged: true,
        category: '课件',
        tags: '',
        notes: '',
        isFavorite: false,
        size: 1,
        addedAt: '2026-09-01T08:00:00+08:00',
      };
      material.storedPath = materialPath(state, material);
      state.materials.push(material);
      writes.push(fs.writeFile(path.join(root, material.storedPath), 'x'));
    }
    await Promise.all(writes);
  }
  await fs.writeFile(path.join(root, 'library.json'), JSON.stringify(state, null, 2) + '\n');
  return state.tasks[0].id;
}

export function summarize(durations) {
  const count = durations.length;
  durations.sort((a, b) => a - b);
  const median = (durations[Math.floor((count - 1) / 2)] + durations[Math.floor(count / 2)]) / 2;
  const p95 = durations[Math.ceil(count * 0.95) - 1];
  return { medianMs: +median.toFixed(4), p95Ms: +p95.toFixed(4) };
}
