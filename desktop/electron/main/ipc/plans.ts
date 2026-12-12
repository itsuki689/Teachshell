import { assignmentProgressValues } from '../../../shared/model.ts';
import type { DesktopAPI } from '../../../shared/api.ts';
import fs from 'node:fs/promises';
import { clipboard, ClipboardItem, dialog, nativeImage } from 'electron';
import { z } from 'zod';
import { schemas, taskInput } from '../validation.ts';
import { scheduleDate, workspaceGuard, type IPCContext } from './context.ts';

const scheduleLaunchedAt = Date.now();

export function registerPlanIPC({ handle, guarded, getRepository, mainWindow }: IPCContext) {
  handle(
    'copyWeekImage',
    z.tuple([
      z
        .object({
          x: z.number().int().min(0),
          y: z.number().int().min(0),
          width: z.number().int().min(1).max(10000),
          height: z.number().int().min(1).max(10000),
        })
        .strict(),
    ]),
    async (rect) => {
      const [width, height] = mainWindow.getContentSize();
      if (rect.x + rect.width > width || rect.y + rect.height > height)
        throw new Error('课表超出可见窗口，请调整窗口后重试');
      const image = await mainWindow.webContents.capturePage(rect);
      if (image.isEmpty()) throw new Error('无法拍摄当前周课表');
      await clipboard.write([
        new ClipboardItem({
          'image/png': new Blob([new Uint8Array(image.toPNG())], { type: 'image/png' }),
        }),
      ]);
      return image.getSize();
    },
  );
  handle('scheduleLaunchedAt', z.tuple([]), () => scheduleLaunchedAt);
  handle('chooseCursorAvatar', z.tuple([workspaceGuard]), async (guard) => {
    const active = getRepository();
    const chosen = await dialog.showOpenDialog(mainWindow, {
      title: '选择游标头像',
      properties: ['openFile'],
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
    });
    if (chosen.canceled || !chosen.filePaths[0]) return null;
    if (
      getRepository() !== active ||
      active.root !== guard.root ||
      active.revision !== guard.revision
    )
      throw new Error('资料库已变化，请重新打开设置');
    const file = chosen.filePaths[0];
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > 20 * 1024 * 1024) throw new Error('请选择 20 MB 以内的图片');
    const image = nativeImage.createFromBuffer(await fs.readFile(file));
    if (image.isEmpty()) throw new Error('无法读取这张图片');
    const size = image.getSize();
    const png = image
      .resize(
        size.width >= size.height
          ? { width: Math.min(128, size.width) }
          : { height: Math.min(128, size.height) },
      )
      .toPNG();
    if (png.length > 128 * 1024) throw new Error('头像太大，请选择更小的图片');
    return png.toString('base64');
  });
  handle('saveQuickPlanCreation', z.tuple([z.boolean(), workspaceGuard]), (enabled, guard) =>
    guarded(guard, (repo) => repo.saveQuickPlanCreation(enabled), true),
  );
  handle(
    'createQuickPlan',
    z.tuple([
      z
        .object({
          day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          range: z
            .object({
              start: z.number().int().min(0).max(1439),
              end: z.number().int().min(1).max(1440),
            })
            .strict(),
          title: z.string().min(1).max(500),
          location: z.string().max(10000),
          colorHex: z.string().regex(/^#[0-9a-fA-F]{6}$/),
          courseID: schemas.id.optional(),
        })
        .strict(),
      workspaceGuard,
    ]),
    (input, guard) => guarded(guard, (repo) => repo.createQuickPlan(input)),
  );
  handle('undoPlanChange', z.tuple([workspaceGuard]), (guard) =>
    guarded(guard, (repo) => repo.undoPlanChange()),
  );
  handle(
    'setPlanOccurrenceTime',
    z.tuple([
      schemas.id,
      scheduleDate,
      scheduleDate,
      z
        .object({
          start: z.number().int().min(0).max(1439),
          end: z.number().int().min(1).max(1440),
        })
        .strict()
        .refine((r) => r.start < r.end),
      workspaceGuard,
    ]),
    (id, original, day, range, guard) =>
      guarded(guard, (repo) => repo.setPlanOccurrenceTime(id, original, day, range)),
  );

  const planScope = z.enum(['all', 'thisOccurrence', 'thisAndFuture']);
  const advancedInput: z.ZodType<Parameters<DesktopAPI['savePlan']>[0]> = taskInput
    .omit({ completedAt: true, archivedAt: true, cancelledAt: true })
    .extend({
      courseID: schemas.id.nullish(),
      endsAt: scheduleDate.nullish(),
      deadline: scheduleDate.nullish(),
      colorHex: z
        .string()
        .regex(/^#[0-9a-fA-F]{6}$/)
        .nullish(),
      repeatRule: z
        .object({
          frequency: z.enum(['daily', 'weekly', 'monthly']),
          interval: z.number().int().min(1).max(366),
          until: scheduleDate.optional(),
        })
        .strict()
        .nullish(),
    })
    .strict();
  handle(
    'savePlan',
    z.tuple([
      advancedInput,
      planScope.optional(),
      scheduleDate.optional(),
      z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
    ]),
    (input, scope, date, expectedRevision) =>
      getRepository().withRevisionGuard(
        () => {
          if (expectedRevision && getRepository().revision !== expectedRevision)
            throw new Error('编辑期间资料库已更新，请关闭编辑器后重新打开，避免覆盖其他修改');
        },
        () => getRepository().savePlan(input, scope, date),
      ),
  );
  handle(
    'setPlanStatus',
    z.tuple([
      schemas.id,
      z.enum([
        'complete',
        'reopen',
        'cancel',
        'restore',
        'archive',
        'unarchive',
        'resetOccurrence',
        ...assignmentProgressValues,
      ]),
      planScope.optional(),
      scheduleDate.optional(),
      workspaceGuard.optional(),
    ]),
    (id, action, scope, date, guard) =>
      guarded(guard, (repo) => repo.setPlanStatus(id, action, scope, date)),
  );
  handle(
    'deletePlan',
    z.tuple([schemas.id, planScope.optional(), scheduleDate.optional()]),
    (id, scope, date) => getRepository().deletePlan(id, scope, date),
  );
  handle('saveTask', z.tuple([taskInput]), (task) => getRepository().saveTask(task));
  handle('deleteTasks', z.tuple([schemas.ids, workspaceGuard.optional()]), (ids, guard) =>
    guarded(guard, (repo) => repo.deleteTasks(ids)),
  );
}
