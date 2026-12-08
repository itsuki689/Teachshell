// SPDX-License-Identifier: MIT
// A sandbox script, not a Node module. The host owns network access and import confirmation.
/** @type {import('../../external.ts').ExternalPlugin} */
globalThis.teachshellPlugin = {
  async activate(context) {
    if (!context.permissions?.includes('storage')) return;
    const count = await context.storage.get('activations');
    await context.storage.set('activations', typeof count === 'number' ? count + 1 : 1);
  },
  parseTimetable({ html, url }) {
    if (new URL(url).hostname !== 'portal.example.edu') throw new Error('不是示例学校门户');
    const document = new DOMParser().parseFromString(html, 'text/html');
    const data = document.querySelector('[data-timetable]')?.getAttribute('data-timetable');
    if (!data) throw new Error('页面没有 data-timetable 课表数据');
    return JSON.parse(data);
  },
};
