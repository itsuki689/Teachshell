import { createRequire } from 'node:module';
import path from 'node:path';
import type { BrowserWindow } from 'electron';
import type { NativeScrollSample } from '../../shared/scroll-contact.ts';

export function observeScrollContact(window: BrowserWindow, packaged: boolean, directory: string) {
  if (process.platform !== 'darwin') return;
  const require = createRequire(path.join(directory, 'main.cjs'));
  const bridge = require(
    path.join(packaged ? process.resourcesPath : directory, 'scroll-contact.node'),
  ) as {
    start(handle: Buffer, callback: (sample: NativeScrollSample) => void): void;
    stop(): void;
  };
  bridge.start(window.getNativeWindowHandle(), (sample) => {
    if (!window.isDestroyed() && !window.webContents.isDestroyed())
      window.webContents.send('teachshelf:scroll-contact', sample);
  });
  window.once('closed', () => bridge.stop());
}
