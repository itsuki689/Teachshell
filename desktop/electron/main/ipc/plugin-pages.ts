import { dialog, type BrowserWindow } from 'electron';
import { z } from 'zod';
import type {
  PluginPageAppearance,
  PluginPageBounds,
  PluginPageChoice,
} from '../../../shared/plugin-pages.ts';
import type {
  ExternalPluginRuntime,
  PluginPageInstance,
} from '../../services/plugins/external-runtime.ts';
import type { Repository } from '../../services/storage/repository.ts';
import type { PluginHost } from '../../services/plugins/host.ts';
import type { InstalledPluginPackage } from '../../services/plugins/packages.ts';
import { none, type IPCContext } from './context.ts';

const instanceID = z.string().uuid();
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const appearance = z
  .object({
    background: color,
    surface: color,
    text: color,
    accent: color,
    colorScheme: z.enum(['light', 'dark']),
    reducedMotion: z.boolean(),
  })
  .strict();
const bounds = z
  .object({
    x: z.number().int().min(-65536).max(65536),
    y: z.number().int().min(-65536).max(65536),
    width: z.number().int().min(1).max(65536),
    height: z.number().int().min(1).max(65536),
  })
  .strict();
const openRequest = z
  .object({
    instanceID,
    workspaceID: z.string().uuid(),
    pluginID: z.string().min(1).max(80),
    packageDigest: z.string().regex(/^[a-f0-9]{64}$/),
    sessionVersion: z.number().int().positive(),
    pageID: z.string().min(1).max(64),
    bounds,
    appearance,
  })
  .strict();
const planDraft = z
  .object({
    title: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .regex(/^[^\u0000-\u001f\u007f]*$/),
    content: z
      .string()
      .max(4000)
      .refine((value) => !value.includes('\0'))
      .optional(),
    startsAt: z.string().datetime({ offset: true }).optional(),
  })
  .strict();

interface OpenPage {
  instanceID: string;
  pluginID: string;
  controller: AbortController;
  bounds: PluginPageBounds | null;
  appearance: PluginPageAppearance;
  instance?: PluginPageInstance;
  confirmation?: AbortController;
}

function visibleBounds(win: BrowserWindow, box: PluginPageBounds | null) {
  if (!box || win.isDestroyed() || !win.isVisible() || win.isMinimized()) return null;
  const zoom = win.webContents.getZoomFactor(),
    [width, height] = win.getContentSize();
  const x = Math.max(0, Math.round(box.x * zoom)),
    y = Math.max(0, Math.round(box.y * zoom));
  const right = Math.min(width, Math.round((box.x + box.width) * zoom)),
    bottom = Math.min(height, Math.round((box.y + box.height) * zoom));
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}

async function confirmPlan(
  mainWindow: BrowserWindow,
  repo: Repository,
  pluginName: string,
  page: OpenPage,
  raw: unknown,
  checkPage: () => void,
): Promise<boolean> {
  checkPage();
  if (page.confirmation) throw new Error('请先处理当前计划确认');
  const draft = planDraft.parse(raw);
  const confirmation = new AbortController();
  page.confirmation = confirmation;
  try {
    const snapshot = await repo.sync();
    function guard() {
      checkPage();
      if (confirmation.signal.aborted || !visibleBounds(mainWindow, page.bounds))
        throw new Error('插件页面已隐藏或关闭');
      if (repo.snapshot().revision !== snapshot.revision)
        throw new Error('资料库已变化，请重新确认计划');
    }
    guard();
    const answer = await dialog.showMessageBox(mainWindow, {
      type: 'question',
      title: '创建学习计划',
      message: '允许此插件创建学习计划？',
      detail: [pluginName, draft.title, draft.startsAt ?? '未安排时间', draft.content]
        .filter(Boolean)
        .join('\n'),
      buttons: ['取消', '创建计划'],
      defaultId: 0,
      cancelId: 0,
      signal: confirmation.signal,
    });
    if (answer.response !== 1) return false;
    guard();
    await repo.withRequestWorkspace(() =>
      repo.withMutationGuard(guard, () =>
        repo.savePlan({
          ...draft,
          hasExecutionTime: !!draft.startsAt,
          isAllDay: false,
          showOnCalendar: !!draft.startsAt,
        }),
      ),
    );
    return true;
  } finally {
    page.confirmation = undefined;
  }
}

export function registerPluginPageIPC(
  { handle, mainWindow, getRepository, isUnavailable }: IPCContext,
  current: () => {
    host?: PluginHost;
    packages: ReadonlyMap<string, InstalledPluginPackage>;
    runtimes: ReadonlyMap<string, ExternalPluginRuntime>;
  },
) {
  let active: OpenPage | undefined;
  const versions = new WeakMap<ExternalPluginRuntime, number>();
  let lastVersion = 0;
  function versionOf(runtime: ExternalPluginRuntime) {
    let version = versions.get(runtime);
    if (version === undefined) versions.set(runtime, (version = ++lastVersion));
    return version;
  }
  function close() {
    const page = active;
    active = undefined;
    page?.controller.abort();
    page?.confirmation?.abort();
    return page?.instance?.close() ?? Promise.resolve();
  }
  function place() {
    if (!active) return;
    const box = visibleBounds(mainWindow, active.bounds);
    if (!box) active.confirmation?.abort();
    active.instance?.place(mainWindow, box);
  }
  const discard = () => {
    void close().catch(() => {});
  };
  mainWindow.once('closed', discard);
  mainWindow.webContents.on('render-process-gone', discard);
  // Material previews load subframes. Only replacing the host document retires its outlet.
  mainWindow.webContents.on('did-navigate', discard);
  mainWindow.on('show', place);
  // macOS can report a hidden window on blur before delivering the hide event.
  // A visible window losing focus to its confirmation dialog is still valid.
  mainWindow.on('blur', () => {
    if (active?.confirmation && !visibleBounds(mainWindow, active.bounds))
      active.confirmation.abort();
  });
  function suspend() {
    active?.confirmation?.abort();
    active?.instance?.place(mainWindow, null);
  }
  mainWindow.on('hide', suspend);
  mainWindow.on('minimize', suspend);
  mainWindow.on('restore', place);
  mainWindow.on('resize', place);

  handle('listPluginPages', none, () => {
    const { host, packages, runtimes } = current(),
      result: PluginPageChoice[] = [];
    if (!host) return result;
    for (const pkg of packages.values()) {
      const runtime = runtimes.get(pkg.manifest.id);
      if (!pkg.manifest.pages?.length || !runtime) continue;
      try {
        host.check(pkg.manifest.id, 'ui.pages');
      } catch {
        continue;
      }
      for (const page of pkg.manifest.pages)
        result.push({
          pluginID: pkg.manifest.id,
          pluginName: pkg.manifest.name,
          packageDigest: pkg.digest,
          sessionVersion: versionOf(runtime),
          pageID: page.id,
          title: page.title,
        });
    }
    return result;
  });
  handle('openPluginPage', z.tuple([openRequest]), async (request) => {
    const { host, packages, runtimes } = current(),
      repo = getRepository();
    const pkg = packages.get(request.pluginID),
      runtime = runtimes.get(request.pluginID);
    const declaration = pkg?.manifest.pages?.find((item) => item.id === request.pageID);
    if (
      !host ||
      !runtime ||
      versionOf(runtime) !== request.sessionVersion ||
      !pkg ||
      !declaration ||
      pkg.digest !== request.packageDigest ||
      repo.workspaceID !== request.workspaceID
    )
      throw new Error('插件页面或资料库已变化，请重新打开');
    host.check(request.pluginID, 'ui.pages');
    const retired = close();
    const page: OpenPage = {
      instanceID: request.instanceID,
      pluginID: request.pluginID,
      controller: new AbortController(),
      bounds: request.bounds,
      appearance: request.appearance,
    };
    active = page;
    function checkPage() {
      if (
        active !== page ||
        page.controller.signal.aborted ||
        isUnavailable() ||
        host !== current().host ||
        current().packages.get(request.pluginID)?.digest !== request.packageDigest ||
        repo !== getRepository() ||
        repo.workspaceID !== request.workspaceID ||
        mainWindow.isDestroyed()
      )
        throw new Error('插件页面会话已失效，请重新打开');
    }
    try {
      await retired;
      checkPage();
      await host.run(request.pluginID, 'ui.pages', async (lease) => {
        checkPage();
        page.instance = runtime.createPage(
          declaration.id,
          page.controller.signal,
          page.appearance,
          (raw) =>
            host.run(request.pluginID, 'plans.create', () =>
              confirmPlan(mainWindow, repo, pkg.manifest.name, page, raw, () => {
                checkPage();
                host.assertLease(lease, 'ui.pages');
                host.assertLease(lease, 'plans.create');
              }),
            ),
        );
        await page.instance.start();
        checkPage();
        host.assertLease(lease, 'ui.pages');
        place();
      });
    } catch (error) {
      if (active === page) await close();
      throw error;
    }
  });
  handle(
    'updatePluginPage',
    z.tuple([instanceID, bounds.nullable(), appearance.optional()]),
    (id, box, nextAppearance) => {
      if (active?.instanceID !== id) return;
      active.bounds = box;
      if (nextAppearance) {
        active.appearance = nextAppearance;
        active.instance?.setAppearance(nextAppearance);
      }
      place();
    },
  );
  handle('focusPluginPage', z.tuple([instanceID]), (id) => {
    if (active?.instanceID === id && visibleBounds(mainWindow, active.bounds))
      active.instance?.focus();
  });
  handle('closePluginPage', z.tuple([instanceID]), (id) => {
    if (active?.instanceID === id) return close();
  });
  return (id: string) => {
    const runtime = current().runtimes.get(id);
    if (runtime) versions.delete(runtime);
    return active?.pluginID === id ? close() : Promise.resolve();
  };
}
