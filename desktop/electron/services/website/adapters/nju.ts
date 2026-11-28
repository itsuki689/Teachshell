import type { WebsiteAdapter } from './registry.ts';

export const njuTeaching: WebsiteAdapter = {
  id: 'nju-teaching',
  kind: 'teaching',
  legacyKind: 'teaching',
  name: '南京大学教学平台',
  entryURL: 'https://selearning.nju.edu.cn/',
  allowedHosts: ['selearning.nju.edu.cn', 'authserver.nju.edu.cn'],
  description: '在独立窗口访问教学平台并登录，查看课程与作业。',
  notice: '教学网页在隔离窗口中运行。网站课程、作业和附件不会导入或同步到本地资料库。',
};

export const njuTimetable: WebsiteAdapter = {
  id: 'nju-undergraduate-timetable',
  kind: 'timetable',
  legacyKind: 'timetable',
  name: '南京大学课表',
  entryURL: 'https://ehallapp.nju.edu.cn/jwapp/sys/wdkb/*default/index.do',
  allowedHosts: ['ehallapp.nju.edu.cn', 'authserver.nju.edu.cn', 'ehall.nju.edu.cn'],
  parser: 'timetable.js',
  description: '在独立窗口登录教务系统，打开本科课表列表后读取课表。',
  notice:
    '课表读取仅用于导入上课安排。当前网页适配南京大学本科教务；其他学校可在计划页导入兼容格式的课表 JSON。',
};
