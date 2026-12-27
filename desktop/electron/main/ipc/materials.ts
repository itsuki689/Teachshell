import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { clipboard, ClipboardItem, dialog, nativeImage, net, protocol, shell } from 'electron';
import { z } from 'zod';
import { exportMaterialZip } from '../../services/resource/zip-export.ts';
import { copyWindowsFiles, fileClipboardFormats } from '../../services/resource/clipboard-files.ts';
import { exportMaterials } from '../../services/resource/export.ts';
import { PreviewTokens } from '../../services/resource/preview-tokens.ts';
import { readMarkdownPreview } from '../../services/resource/markdown-preview.ts';
import { MaterialThumbnails } from '../../services/resource/thumbnails.ts';
import { canOpenDocument } from '../../services/resource/openable.ts';
import { safePath, folderDirectory } from '../../services/filesystem/paths.ts';
import { swiftNow } from '../../../shared/model.ts';
import { installMaterialVersionIPC } from '../material-version-ipc.ts';
import { materialPatch, folderInput, folderPatch, importInput, schemas } from '../validation.ts';
import { oneID, optionalID, workspaceGuard, type IPCContext } from './context.ts';

const mimeTypes: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.txt': 'text/plain',
  '.md': 'text/plain',
  '.csv': 'text/plain',
};
async function validatePreviewFile(file: string, mime: string) {
  if (mime !== 'application/pdf') return;
  const handle = await fs.open(file, 'r');
  try {
    const signature = Buffer.alloc(5);
    const { bytesRead } = await handle.read(signature, 0, signature.length, 0);
    if (bytesRead !== 5 || signature.toString('ascii') !== '%PDF-')
      throw new Error('文件内容不是有效的 PDF，无法预览');
  } finally {
    await handle.close();
  }
}

export function registerMaterialIPC(ctx: IPCContext) {
  const { handle, guarded, getRepository, mainWindow, chooseDirectory, isUnavailable } = ctx;
  const clearVersions = installMaterialVersionIPC({ handle, repository: getRepository });
  const previews = new PreviewTokens();
  const thumbnails = new MaterialThumbnails(getRepository, async (file) => {
    if (!['darwin', 'win32'].includes(process.platform)) return null;
    const image = await nativeImage.createThumbnailFromPath(file, { width: 420, height: 560 });
    return image.isEmpty() ? null : image.toDataURL();
  });
  handle('thumbnailMaterial', z.tuple([schemas.id, z.string().min(1).max(32768)]), (id, root) =>
    thumbnails.get(id, root),
  );
  handle('quickLookMaterial', z.tuple([schemas.id, workspaceGuard]), async (id, guard) => {
    if (process.platform !== 'darwin') return false;
    return guarded(guard, (repo) =>
      repo.withWorkspace(async () => {
        const file = await repo.resolveMaterial(id);
        if (!canOpenDocument(file)) throw new Error('该格式无法快速查看');
        if (repo !== getRepository()) throw new Error('资料库已切换，请重试');
        if (isUnavailable()) throw new Error('资料库正在切换或关闭');
        mainWindow.previewFile(file, repo.materialOriginalName(id));
        return true;
      }),
    );
  });
  handle(
    'reorderMaterials',
    z.tuple([schemas.ids, optionalID, workspaceGuard]),
    (ids, beforeID, guard) => guarded(guard, (repo) => repo.reorderMaterials(ids, beforeID)),
  );
  handle('relinkMaterial', z.tuple([schemas.id, workspaceGuard]), async (id, guard) => {
    const active = getRepository();
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '重新关联资料文件',
      properties: ['openFile'],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    if (active !== getRepository()) throw new Error('资料库已切换，请重试');
    return guarded(guard, (repo) => repo.relinkMaterial(id, result.filePaths[0]));
  });
  handle('revealFolder', oneID, async (id) => {
    const repo = getRepository();
    await repo.withWorkspace(async (state) => {
      const folder = state.materialFolders.find((item) => item.id === id);
      if (!folder) throw new Error('文件夹不存在');
      const file = await safePath(repo.root, folderDirectory(state, folder));
      if (!(await fs.stat(file)).isDirectory()) throw new Error('文件夹不存在');
      shell.showItemInFolder(file);
    });
  });
  handle('exportMaterials', z.tuple([schemas.ids]), async (ids) => {
    const repo = getRepository();
    const selected = await chooseDirectory('选择导出资料副本的文件夹');
    if (!selected) return null;
    if (repo !== getRepository()) throw new Error('资料库已切换，请重试');
    return exportMaterials(repo, ids, selected);
  });
  handle('importFiles', z.tuple([importInput]), async (input) => {
    const repo = getRepository();
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '导入资料',
      properties:
        process.platform === 'darwin'
          ? ['openFile', 'openDirectory', 'multiSelections']
          : ['openFile', 'multiSelections'],
    });
    if (result.canceled) return { imported: 0, skipped: 0, errors: [] };
    if (repo !== getRepository()) throw new Error('资料库已切换，请重试');
    return repo.importFiles(result.filePaths, input);
  });
  handle(
    'importDropped',
    z.tuple([z.array(z.string().min(1).max(32768)).max(5000), importInput]),
    (paths, input) => getRepository().importFiles(paths, input),
  );
  handle(
    'updateMaterial',
    z.tuple([schemas.id, materialPatch, materialPatch.optional()]),
    (id, patch, expected) =>
      getRepository().withMutationGuard(
        (state) => {
          const current = state.materials.find((m) => m.id === id);
          if (!current) throw new Error('资料不存在');
          for (const [key, value] of Object.entries(expected ?? {})) {
            const actual = key === 'filename' ? current.originalName : current[key];
            if (actual !== value) throw new Error('资料已被其他操作更新，请还原并重新编辑');
          }
        },
        () => getRepository().updateMaterial(id, patch),
      ),
  );
  handle(
    'moveMaterials',
    z.tuple([schemas.ids, optionalID, optionalID]),
    (ids, courseID, folderID) => getRepository().moveMaterials(ids, courseID, folderID),
  );
  handle('removeMaterials', z.tuple([schemas.ids]), (ids) => getRepository().removeMaterials(ids));
  handle('createFolder', z.tuple([folderInput]), (input) => getRepository().createFolder(input));
  handle('updateFolder', z.tuple([schemas.id, folderPatch]), (id, patch) =>
    getRepository().updateFolder(id, patch),
  );
  handle('dissolveFolder', oneID, (id) => getRepository().dissolveFolder(id));
  handle('openMaterial', oneID, async (id) => {
    const repo = getRepository();
    const file = await repo.resolveMaterial(id);
    if (repo !== getRepository()) throw new Error('资料库已切换，请重试');
    if (!canOpenDocument(file))
      throw new Error('不从资料管理器执行程序或脚本，请使用“显示文件位置”');
    const error = await shell.openPath(file);
    if (error) throw new Error(error);
    if (repo !== getRepository()) throw new Error('资料库已切换，请重试');
    await repo.updateMaterial(id, { lastOpenedAt: swiftNow() });
  });
  handle('revealMaterial', oneID, async (id) =>
    shell.showItemInFolder(await getRepository().resolveMaterial(id)),
  );
  handle('previewMaterial', oneID, async (id) => {
    const repo = getRepository();
    const workspaceID = repo.workspaceID;
    const file = await repo.resolveMaterial(id);
    if (repo !== getRepository() || workspaceID !== repo.workspaceID)
      throw new Error('资料库已切换，请重试');
    const extension = path.extname(file).toLowerCase();
    const mime = mimeTypes[extension];
    if (!mime) throw new Error('该格式请使用系统应用打开');
    await validatePreviewFile(file, mime);
    const markdown = extension === '.md' ? await readMarkdownPreview(file) : undefined;
    if (markdown !== undefined && (await repo.resolveMaterial(id)) !== file)
      throw new Error('资料已移动，请重新预览');
    if (repo !== getRepository() || workspaceID !== repo.workspaceID)
      throw new Error('资料库已切换，请重试');
    const name = repo.materialOriginalName(id);
    if (name === undefined) throw new Error('资料不存在');
    const token = previews.issue({ id, root: repo.root, mime });
    return {
      url: 'shelf-preview://' + token + '/content',
      mime,
      name,
      markdown,
    };
  });
  let exportingZip = false;
  handle('copyMaterialFiles', z.tuple([schemas.ids, workspaceGuard]), async (ids, guard) => {
    const active = getRepository();
    const files = await guarded(guard, (repo) =>
      repo.withWorkspace(async () =>
        Promise.all(ids.map((id: string) => repo.resolveMaterial(id))),
      ),
    );
    if (active !== getRepository()) throw new Error('资料库已切换，请重试');
    if (process.platform === 'win32') await copyWindowsFiles(files);
    else
      await clipboard.write(
        fileClipboardFormats(files, process.platform).map(
          (formats) =>
            new ClipboardItem(
              Object.fromEntries(
                Object.entries(formats).map(([format, value]) => [format, new Blob([value])]),
              ),
            ),
        ),
      );
    return files.length;
  });
  handle('exportMaterialZip', z.tuple([schemas.ids, workspaceGuard]), async (ids, guard) => {
    if (exportingZip) throw new Error('ZIP 导出正在进行，请稍候');
    const active = getRepository();
    if (active.root !== guard.root || active.revision !== guard.revision)
      throw new Error('资料库已变化，请重新选择资料');
    exportingZip = true;
    try {
      const target = await dialog.showSaveDialog(mainWindow, {
        title: '导出为 ZIP',
        defaultPath: '课程资料.zip',
        filters: [{ name: 'ZIP 压缩文件', extensions: ['zip'] }],
        message: '保留课程及文件夹分组；请选择新的文件名，已有 ZIP 不会被覆盖。',
      });
      if (target.canceled || !target.filePath) return null;
      if (active !== getRepository()) throw new Error('资料库已切换，请重试');
      return await guarded(guard, (repo) => exportMaterialZip(repo, ids, target.filePath!));
    } finally {
      exportingZip = false;
    }
  });
  protocol.handle('shelf-preview', async (request) => {
    try {
      const url = new URL(request.url);
      const repo = getRepository();
      const item = url.pathname === '/content' && previews.resolve(url.hostname, repo.root);
      if (!item) return new Response('Not found', { status: 404 });
      const file = await repo.resolveMaterial(item.id);
      await validatePreviewFile(file, item.mime);
      const response = await net.fetch(pathToFileURL(file).href, { headers: request.headers });
      if (repo !== getRepository() || previews.resolve(url.hostname, repo.root) !== item) {
        await response.body?.cancel();
        return new Response('Not found', { status: 404 });
      }
      const headers = new Headers(response.headers);
      headers.set(
        'Content-Type',
        item.mime === 'text/plain' ? 'text/plain; charset=utf-8' : item.mime,
      );
      // Chromium's PDF viewer cannot load inside an HTML sandbox. It remains
      // isolated by Chromium, the preview origin and the main-process IPC gate.
      headers.set(
        'Content-Security-Policy',
        item.mime === 'application/pdf' ? "default-src 'none'" : "default-src 'none'; sandbox",
      );
      headers.set('X-Content-Type-Options', 'nosniff');
      headers.set(
        'Content-Disposition',
        "inline; filename*=UTF-8''" +
          encodeURIComponent(repo.materialOriginalName(item.id) ?? path.basename(file)),
      );
      return new Response(response.body, { status: response.status, headers });
    } catch {
      return new Response('File unavailable', { status: 404 });
    }
  });
  return () => {
    previews.clear();
    clearVersions();
    thumbnails.clear();
  };
}
