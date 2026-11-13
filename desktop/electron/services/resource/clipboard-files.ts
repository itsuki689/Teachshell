import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
export const osFormat = (name: string) => `electron application/osclipboard;format="${name}"`;
const xml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!,
  );
/** Finder reads file URLs/filename property lists; Linux file managers use URI lists. */
export function fileClipboardFormats(files: string[], platform: string) {
  if (!files.length || files.some((file) => !path.isAbsolute(file) || /[\x00\r\n]/.test(file)))
    throw new Error('无效复制文件路径');
  const urls = files.map((file) => pathToFileURL(file).href);
  if (platform === 'darwin')
    return [
      {
        [osFormat('NSFilenamesPboardType')]:
          `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><array>${files.map((file) => `<string>${xml(file)}</string>`).join('')}</array></plist>`,
        [osFormat('public.file-url')]: urls[0],
      },
      ...urls.slice(1).map((url) => ({ [osFormat('public.file-url')]: url })),
    ];
  return [
    {
      [osFormat('text/uri-list')]: urls.join('\r\n') + '\r\n',
      [osFormat('x-special/gnome-copied-files')]: 'copy\n' + urls.join('\n'),
    },
  ];
}
/** A fixed STA helper asks Windows for the standard CF_HDROP, not a similarly
 * named registered custom format. Paths travel only over stdin, never as code. */
export function copyWindowsFiles(files: string[]) {
  const script = `$ErrorActionPreference='Stop'; [Console]::InputEncoding=[System.Text.UTF8Encoding]::new($false); Add-Type -AssemblyName System.Windows.Forms; $raw=[Console]::In.ReadToEnd(); $paths=ConvertFrom-Json $raw; $list=New-Object System.Collections.Specialized.StringCollection; foreach($p in $paths){[void]$list.Add([string]$p)}; [System.Windows.Forms.Clipboard]::SetFileDropList($list)`;
  const command = Buffer.from(script, 'utf16le').toString('base64');
  const systemRoot = process.env.SystemRoot || 'C:\\Windows';
  return new Promise<void>((resolve, reject) => {
    const child = spawn(
      path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', command],
      { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] },
    );
    let error = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('系统剪贴板忙，请重试'));
    }, 10000);
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      if (error.length < 4096) error += chunk;
    });
    child.on('error', (cause) => {
      clearTimeout(timer);
      reject(cause);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      code === 0 ? resolve() : reject(new Error('无法复制文件：' + error));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(files));
  });
}
