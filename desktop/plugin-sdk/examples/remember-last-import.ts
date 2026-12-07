// SPDX-License-Identifier: MIT
import { definePlugin } from '../index.ts';

/** Example only: not registered by the application and disabled until explicitly authorized. */
export const rememberLastImport = definePlugin({
  manifest: {
    id: 'example-import-history',
    name: '示例：导入历史设置',
    description: '演示独立 JSON 存储、激活信号和资源清理，不读取课程或用户凭据。',
    version: '1.0.0',
    apiVersion: 1,
    permissions: ['storage'],
    allowedHosts: [],
  },
  async activate(context) {
    const previous = await context.storage.get('lastActivatedAt');
    if (context.signal.aborted) return;
    await context.storage.set('lastActivatedAt', new Date().toISOString());
    // A UI/provider listener could be registered here. Cleanup must not write after revocation.
    const state = { previous };
    context.onDispose(() => {
      state.previous = undefined;
    });
  },
});
