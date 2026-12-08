// SPDX-License-Identifier: MIT
/** @type {import('../../external.ts').ExternalPlugin} */
globalThis.teachshellPlugin = {
  runAction(input) {
    if (input.target === 'materials' && input.actionID === 'file-list') {
      return input.items
        .map((file) => `${file.originalName} · ${file.category} · ${file.size} B`)
        .join('\n');
    }
    if (input.target === 'plans' && input.actionID === 'study-list') {
      const labels = {
        active: '进行中',
        completed: '已完成',
        cancelled: '已取消',
        archived: '已归档',
      };
      return input.items
        .map(
          (plan) =>
            `[${labels[plan.status]}] ${plan.title}${plan.courseName ? ' · ' + plan.courseName : ''}`,
        )
        .join('\n');
    }
    throw new Error('未知的清单操作');
  },
};
