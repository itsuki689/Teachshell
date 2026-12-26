import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import lockfile from 'proper-lockfile';
import type { Snapshot } from '../../../shared/api.ts';
import { decodeLibrary, emptyLibrary, type LibraryState } from '../../../shared/model.ts';
import { scanLibraryFiles, type Entry, type Observation } from '../filesystem/library-scan.ts';
import { exists, safePath } from '../filesystem/paths.ts';
import {
  atomicWrite,
  commitTransaction,
  digest,
  recoverTransaction,
  type FileOp,
} from './atomic.ts';
import { recoverBackupRestore, restoreBackupTransaction } from './backup-restore.ts';
import { copyLibrary, desktopMarker } from './copy-library.ts';
import { collectObservations, reconcileIndex } from './file-index.ts';
import { assertNativeLibrarySettled } from './native-transactions.ts';
import { prepareMigration } from './operations/migration.ts';
import {
  assertNotPendingBackup,
  inspectRestoreSource,
  type RestoreSource,
} from './upgrade-backup.ts';

export interface OpenOptions {
  create?: boolean;
  initial?: LibraryState;
  beforeLoad?: (root: string, existing: boolean) => Promise<void>;
}

// Returning false skips the write. A callback updates session-only state immediately
// after a successful commit, before observers can see the new snapshot.
type MutationResult = void | false | (() => void);
type FileChange = (next: LibraryState, ops: FileOp[]) => MutationResult | Promise<MutationResult>;
type MetadataChange = (next: LibraryState) => MutationResult;

/** Only the engine owns live state, locks, journals, and the writer queue. */
export interface OperationStore {
  readonly root: string;
  revision(): string;
  withWorkspace<T>(action: (state: LibraryState) => Promise<T>): Promise<T>;
  mutate(change: FileChange): Promise<Snapshot>;
  mutateMetadata(change: MetadataChange, requireFiles?: boolean): Promise<Snapshot>;
  rememberRemoved(ids: string[]): Promise<void>;
}

let snapshotSequence = 0;
export abstract class StorageEngine {
  protected abstract undoState(
    state: LibraryState,
  ): Pick<Snapshot, 'canUndoPlan' | 'canUndoTimetable'>;
  protected abstract resetUndo(): void;
  readonly root: string;
  private workspaceIdentity = randomUUID();
  get workspaceID() {
    return this.workspaceIdentity;
  }
  // The public revision hashes the canonical model. The on-disk digest also
  // detects changes in the interval between validation and starting a transaction.
  private stateValue!: LibraryState;
  private stateRevision!: string;
  private indexDigest!: string;
  private publish(state: LibraryState, indexDigest: string) {
    this.stateValue = state;
    this.stateRevision = digest(JSON.stringify(state));
    this.indexDigest = indexDigest;
  }
  private async loadIndex() {
    const bytes = await fs.readFile(await safePath(this.root, 'library.json', true));
    this.publish(decodeLibrary(JSON.parse(bytes.toString('utf8'))), digest(bytes));
  }
  get revision() {
    return this.stateRevision;
  }

  protected get current(): Readonly<LibraryState> {
    return this.stateValue;
  }
  private release?: () => Promise<void>;
  private closing?: Promise<void>;
  private queue: Promise<unknown> = Promise.resolve();
  private observations: Record<string, Observation> = {};
  private removed = new Set<string>();
  warnings: string[] = [];
  private requestWorkspace = new AsyncLocalStorage<string>();
  withRequestWorkspace<T>(action: () => Promise<T>): Promise<T> {
    return this.requestWorkspace.run(this.workspaceID, action);
  }
  private mutationGuard = new AsyncLocalStorage<{ check: () => void; requireFiles: boolean }>();
  withRevisionGuard<T>(guard: () => void, action: () => Promise<T>): Promise<T> {
    return this.mutationGuard.run({ check: guard, requireFiles: false }, action);
  }
  withMutationGuard<T>(guard: (state: LibraryState) => void, action: () => Promise<T>): Promise<T> {
    return this.mutationGuard.run({ check: () => guard(this.state), requireFiles: true }, action);
  }
  withWorkspace<T>(action: (state: LibraryState) => Promise<T>): Promise<T> {
    return this.serial(async () => {
      await this.synchronize();
      this.mutationGuard.getStore()?.check();
      return action(this.state);
    });
  }
  onChanged?: (s: Snapshot) => void;
  protected constructor(root: string) {
    this.root = root;
  }

  protected operationStore(): OperationStore {
    return {
      root: this.root,
      revision: () => this.revision,
      withWorkspace: (action) => this.withWorkspace(action),
      mutate: (change) => this.mutate(change),
      mutateMetadata: (change, requireFiles) => this.mutateMetadata(change, requireFiles),
      rememberRemoved: async (ids) => {
        for (const id of ids) {
          const observation = this.observations['file:' + id];
          if (observation) this.removed.add(observation.identity);
        }
        await atomicWrite(this.root, '.desktop-removed.json', JSON.stringify([...this.removed]));
      },
    };
  }

  protected static async openStorage<T extends StorageEngine>(
    input: string,
    instantiate: (root: string) => T,
    { create = false, initial, beforeLoad }: OpenOptions = {},
  ): Promise<T> {
    await fs.mkdir(input, { recursive: true });
    const root = await fs.realpath(input);
    await assertNotPendingBackup(root);
    await assertNativeLibrarySettled(root);
    const repo = instantiate(root);
    const index = await safePath(root, 'library.json', true);
    const existing = await exists(index);
    const mark = await safePath(root, desktopMarker, true);
    if ((await exists(index)) && !(await exists(mark)))
      throw new Error('这是原生资料库。请使用“复制导入资料库”，原库将保持不变。');
    if (!(await exists(index)) && !create) throw new Error('找不到资料库索引');
    repo.release = await lockfile.lock(root, {
      realpath: false,
      lockfilePath: path.join(root, '.desktop-writer.lock'),
      stale: 15000,
      retries: 0,
      onCompromised: (error) => {
        repo.warnings.push(error.message);
        repo.release = undefined;
      },
    });
    try {
      await assertNativeLibrarySettled(root);
      if (!(await exists(index))) {
        if (await exists(await safePath(root, 'library.json.bak', true)))
          throw new Error('主索引丢失但存在备份，拒绝创建空资料库');
        await atomicWrite(
          root,
          'library.json',
          JSON.stringify(initial ?? emptyLibrary(), null, 2) + '\n',
        );
        await atomicWrite(root, desktopMarker, JSON.stringify({ version: 1 }));
      }
      await recoverBackupRestore(root);
      await recoverTransaction(root);
      await repo.loadIndex();
      await beforeLoad?.(root, existing);
      await fs.mkdir(await safePath(root, 'files', true), { recursive: true });
      const obs = await safePath(root, '.desktop-observations.json', true);
      if (await exists(obs)) repo.observations = JSON.parse(await fs.readFile(obs, 'utf8'));
      const removed = await safePath(root, '.desktop-removed.json', true);
      if (await exists(removed))
        repo.removed = new Set(JSON.parse(await fs.readFile(removed, 'utf8')));
      const next = repo.state;
      const migration = await prepareMigration(root, next);
      if (migration) {
        const hash = await commitTransaction(
          root,
          next,
          migration.ops,
          undefined,
          undefined,
          repo.indexDigest,
        );
        repo.publish(next, hash);
        repo.warnings.push(...migration.warnings);
      }
      await repo.synchronize();
      return repo;
    } catch (e) {
      await repo.close();
      throw e;
    }
  }
  close(): Promise<void> {
    // Stop accepting work immediately, then drain everything already queued.
    // Concurrent callers share the same release rather than releasing twice.
    this.closing ??= (async () => {
      await this.queue;
      if (this.release) {
        await this.release();
        this.release = undefined;
      }
    })();
    return this.closing;
  }
  get state() {
    return structuredClone(this.stateValue);
  }
  snapshot(): Snapshot {
    return {
      root: this.root,
      workspaceID: this.workspaceID,
      sequence: ++snapshotSequence,
      state: this.state,
      revision: this.revision,
      warnings: [...this.warnings],
      ...this.undoState(this.stateValue),
    };
  }
  private serial<T>(action: () => Promise<T>): Promise<T> {
    if (this.closing) return Promise.reject(new Error('资料库正在关闭或已关闭'));
    const workspace = this.requestWorkspace.getStore() ?? this.workspaceID;
    const p = this.queue.then(async () => {
      if (!this.release) throw new Error('资料库已关闭或写入锁失效');
      if (workspace !== this.workspaceID) throw new Error('资料库已还原，请重新操作');
      await this.assertRestoreSettled();
      return action();
    });
    this.queue = p.catch(() => {});
    return p;
  }
  private async verifyIndex() {
    const bytes = await fs.readFile(await safePath(this.root, 'library.json', true));
    const hash = digest(bytes);
    if (hash === this.indexDigest) return;
    // Accept formatting-only changes and legacy normalization, never an external edit.
    const current = decodeLibrary(JSON.parse(bytes.toString('utf8')));
    if (digest(JSON.stringify(current)) !== this.revision)
      throw new Error('索引被另一程序修改，请重新打开资料库，防止覆盖');
    this.indexDigest = hash;
  }
  // A title or preference edit does not resolve files. Leave observations intact
  // for the watcher/next sync, including identities of files moved during this edit.
  private mutateMetadata(change: MetadataChange, requireFiles = false) {
    return this.transact({ metadata: true, requireFiles, change });
  }

  private mutate(change: FileChange) {
    return this.transact({ metadata: false, requireFiles: true, change });
  }

  private transact(
    transaction:
      | { metadata: true; requireFiles: boolean; change: MetadataChange }
      | { metadata: false; requireFiles: true; change: FileChange },
  ) {
    return this.serial(async () => {
      const guard = this.mutationGuard.getStore();
      await this.synchronize(transaction.requireFiles || guard?.requireFiles === true);
      guard?.check();
      const next = this.state;
      const ops: FileOp[] = [];
      const result = transaction.metadata
        ? transaction.change(next)
        : await transaction.change(next, ops);
      if (result === false) return this.snapshot();
      return this.write(next, transaction.metadata ? undefined : ops, result || undefined);
    });
  }
  private async write(next: LibraryState, ops?: FileOp[], didCommit?: () => void) {
    const validated = decodeLibrary(next);
    const hash = await commitTransaction(
      this.root,
      validated,
      ops ?? [],
      undefined,
      this.mutationGuard.getStore()?.check,
      this.indexDigest,
    );
    this.publish(validated, hash);
    // Publish session metadata in the same turn as the committed state. Read-only
    // snapshots may arrive while a write is waiting for filesystem operations.
    didCommit?.();
    if (ops) await this.refreshObservations();
    this.onChanged?.(this.snapshot());
    return this.snapshot();
  }
  private scan() {
    return scanLibraryFiles(this.root);
  }
  private async refreshObservations(entries?: ReadonlyMap<string, Entry>) {
    const next = await collectObservations(this.root, this.stateValue, this.observations, entries);
    const data = JSON.stringify(next);
    if (data === JSON.stringify(this.observations)) return;
    await atomicWrite(this.root, '.desktop-observations.json', data);
    this.observations = next;
  }
  async sync() {
    return this.serial(async () => {
      await this.synchronize();
      return this.snapshot();
    });
  }
  private async assertRestoreSettled() {
    if (await exists(await safePath(this.root, '.desktop-restore.json', true)))
      throw new Error('备份恢复尚未完成，已暂停资料库写入，请退出后重新打开');
  }
  private async synchronize(requireFiles = true) {
    await this.assertRestoreSettled();
    const recovered = await recoverTransaction(this.root);
    await this.verifyIndex();
    // Recovery can move files even if the caller only asked to edit a title.
    if (!requireFiles && !recovered) return;
    const entries = await this.scan();
    const s = this.state;
    await reconcileIndex(s, entries, this.observations);
    if (digest(JSON.stringify(s)) !== this.revision) {
      const validated = decodeLibrary(s);
      const data = JSON.stringify(validated, null, 2) + '\n';
      await this.verifyIndex();
      await atomicWrite(this.root, 'library.json', data, true);
      this.publish(validated, digest(data));
      this.onChanged?.(this.snapshot());
    }
    await this.refreshObservations(entries);
  }
  async backup(destination: string) {
    return this.serial(async () => {
      await this.synchronize();
      await copyLibrary(this.root, destination, true);
      return destination;
    });
  }

  protected async restore(
    source: string | RestoreSource,
    openStaged: (path: string) => Promise<StorageEngine>,
  ) {
    return this.serial(async () => {
      await this.synchronize();
      this.mutationGuard.getStore()?.check();
      const expected = this.revision;
      const confirmed = typeof source === 'string' ? await inspectRestoreSource(source) : source;
      await restoreBackupTransaction(this.root, confirmed.path, {
        prepare: async (from, stage) => {
          if (from !== confirmed.path) throw new Error('备份路径已变化，请重新选择');
          await copyLibrary(confirmed, stage);
          const prepared = await openStaged(stage);
          await prepared.close();
        },
        guard: async () => {
          this.mutationGuard.getStore()?.check();
          const disk = decodeLibrary(
            JSON.parse(await fs.readFile(path.join(this.root, 'library.json'), 'utf8')),
          );
          if (digest(JSON.stringify(disk)) !== expected)
            throw new Error('资料库在恢复期间发生变化，请重新确认');
        },
      });
      await this.loadIndex();
      this.workspaceIdentity = randomUUID();
      this.resetUndo();
      this.observations = {};
      const removed = await safePath(this.root, '.desktop-removed.json', true);
      this.removed = new Set(
        (await exists(removed)) ? JSON.parse(await fs.readFile(removed, 'utf8')) : [],
      );
      await this.refreshObservations();
      this.onChanged?.(this.snapshot());
      return this.snapshot();
    });
  }
}
