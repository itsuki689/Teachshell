// SPDX-License-Identifier: MIT
import { definePlugin } from '../index.ts';

/** Example only: not registered by the application and disabled until explicitly authorized. */
export const rememberLastImport = definePlugin({
  manifest: {
    id: 'example-import-history',
    name: '示例：最近激活时间',
    description: '授予存储权限后，将最近一次激活时间保存到插件私有设置。',
    version: '1.0.0',
    apiVersion: 1,
    permissions: ['storage'],
    allowedHosts: [],
  },
  async activate(context) {
    if (context.signal.aborted || !context.permissions?.includes('storage')) return;
    await context.storage.set('lastActivatedAt', new Date().toISOString());
  },
});
