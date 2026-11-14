import fs from 'node:fs/promises';
import { canOpenDocument } from './openable.ts';
import type { Repository } from '../storage/repository.ts';

/** Bounded, lazy native previews; callers can only name records in the active library. */
export class MaterialThumbnails {
  private cache = new Map<string, string | null>();
  private pending = new Map<string, Promise<string | null>>();
  private tail: Promise<unknown> = Promise.resolve();
  private repository: () => Repository;
  private generate: (file: string) => Promise<string | null>;
  constructor(repository: () => Repository, generate: (file: string) => Promise<string | null>) {
    this.repository = repository;
    this.generate = generate;
  }
  clear() {
    this.cache.clear();
    this.pending.clear();
  }
  async get(id: string, root: string): Promise<string | null> {
    const repo = this.repository(),
      workspaceID = repo.workspaceID;
    if (repo.root !== root) throw new Error('资料库已切换，请重试');
    const file = await repo.resolveMaterial(id);
    if (!canOpenDocument(file)) return null;
    const stat = await fs.stat(file);
    const identity = (s: typeof stat) => `${s.dev}:${s.ino}:${s.size}:${s.mtimeMs}:${s.ctimeMs}`;
    const fingerprint = identity(stat),
      key = `${repo.workspaceID}:${id}:${fingerprint}`;
    if (repo !== this.repository() || workspaceID !== repo.workspaceID) return null;
    if (this.cache.has(key)) return this.cache.get(key)!;
    if (this.pending.has(key)) return this.pending.get(key)!;
    const work = this.tail
      .catch(() => {})
      .then(async () => {
        if (repo !== this.repository() || workspaceID !== repo.workspaceID) return null;
        let data: string | null = null;
        try {
          data = await this.generate(file);
        } catch {
          /* Unsupported OS formats retain the file badge. */
        }
        if (
          repo !== this.repository() ||
          workspaceID !== repo.workspaceID ||
          identity(await fs.stat(file)) !== fingerprint ||
          (await repo.resolveMaterial(id)) !== file
        )
          return null;
        if (data && (!data.startsWith('data:image/png;base64,') || data.length > 3_000_000))
          data = null;
        this.cache.set(key, data);
        while (this.cache.size > 80) this.cache.delete(this.cache.keys().next().value!);
        return data;
      })
      .finally(() => {
        this.pending.delete(key);
      });
    this.pending.set(key, work);
    this.tail = work;
    return work;
  }
}
