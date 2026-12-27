import { accentPresets } from '../../shared/appearance';
import { emptyLibrary, swiftNow } from '../../shared/model';
import { saveAdvancedPlan } from '../../shared/plan-mutations';
import {
  inferWeekOneMonday,
  shanghaiDay,
  shanghaiWeekday,
  undergraduateSectionTimes,
  type TimetableTerm,
} from '../../shared/timetable';

export const newID = () => crypto.randomUUID().toUpperCase();
const notes =
  '# 一周学习清单\n\n- 复习 **课堂笔记**\n- 完成课后练习\n\n## 课堂讨论\n\n如何选择合适的数据结构？';

function diagramURL() {
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 800;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#e9f2ef';
  ctx.fillRect(0, 0, 1200, 800);
  ctx.fillStyle = '#24594e';
  ctx.font = 'bold 48px sans-serif';
  ctx.fillText('图的遍历', 80, 100);
  const nodes = [
    [600, 210],
    [350, 410],
    [850, 410],
    [200, 630],
    [500, 630],
    [730, 630],
    [990, 630],
  ];
  ctx.strokeStyle = '#7daea0';
  ctx.lineWidth = 6;
  nodes.slice(1).forEach(([x, y], index) => {
    const parent = nodes[Math.floor(index / 2)];
    ctx.beginPath();
    ctx.moveTo(parent[0], parent[1]);
    ctx.lineTo(x, y);
    ctx.stroke();
  });
  ctx.textAlign = 'center';
  nodes.forEach(([x, y], i) => {
    ctx.beginPath();
    ctx.arc(x, y, 52, 0, Math.PI * 2);
    ctx.fillStyle = '#39786b';
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(String.fromCharCode(65 + i), x, y + 16);
  });
  return canvas.toDataURL();
}

export function sampleLibrary(empty: boolean) {
  const state = emptyLibrary();
  const files = new Map<string, string>();
  if (empty) return { state, files };
  const now = swiftNow(),
    day = shanghaiDay(now),
    weekday = shanghaiWeekday(now);
  const names = [
    '数据结构',
    '线性代数',
    '大学英语',
    '软件工程',
    '大学物理',
    '计算机网络',
    '高等数学',
    '概率论',
    '近代史',
    '编译原理',
    '离散数学',
    '程序设计',
    '数据库原理',
    '数值分析',
    '操作系统',
    '艺术史',
  ];
  state.courses = names.map((name, i) => ({
    id: newID(),
    name,
    semester: '示例学期',
    teacher: ['陈老师', '周老师', '林老师'][i % 3],
    colorHex: accentPresets[i % accentPresets.length][1],
    isArchived: false,
  }));
  state.sidebarCourseOrder = state.courses.map((c) => c.id);
  const term: TimetableTerm = {
    id: newID(),
    name: '示例学期',
    weekOneMonday: inferWeekOneMonday(day, 3),
    weekCount: 16,
    cancellations: [],
    reschedules: [],
    sectionTimes: [...undergraduateSectionTimes],
    meetings: state.courses.slice(0, 7).map((c, i) => ({
      id: newID(),
      courseID: c.id,
      courseCode: 'DEMO' + (i + 1),
      title: c.name,
      teacher: c.teacher,
      classroom: '教学楼 ' + (201 + i),
      weeks: [1, 2, 3, 4, 5, 6, 7, 8],
      weekday: ((weekday - 1 + i) % 7) + 1,
      startSection: 1 + (i % 3) * 2,
      sectionCount: 2,
      note: '',
    })),
  };
  state.timetableTerms = [term];
  const samples = [
    ['课堂笔记.md', notes],
    ['遍历示意图.png', diagramURL()],
    ['习题清单.md', '# 第三周习题\n\n1. 求矩阵的秩。\n2. 写出对应的基础解系。'],
    ['英语阅读.md', '# Reading log\n\n- Read chapter three.\n- Summarize the main argument.'],
  ];
  state.materials = samples.map(([name, source], i) => {
    const id = newID();
    files.set(id, source);
    return {
      id,
      courseID: state.courses[Math.max(0, i - 1)].id,
      title: name.split('.')[0],
      originalName: name,
      sourcePath: '',
      storedPath: 'files/' + name,
      isManaged: true,
      category: i === 2 ? '作业' : '课件',
      notes: '浏览器示例资料',
      tags: '课程',
      isFavorite: i === 1,
      size: source.startsWith('data:')
        ? atob(source.split(',')[1]).length
        : new TextEncoder().encode(source).length,
      addedAt: now - i * 60,
      lastOpenedAt: i === 0 ? now : undefined,
    };
  });
  saveAdvancedPlan(state, {
    title: '复习课堂笔记',
    courseID: state.courses[0].id,
    materialIDs: [state.materials[0].id],
    startsAt: day + 15 * 3600,
    endsAt: day + 16 * 3600,
    isAllDay: false,
    hasExecutionTime: true,
    showOnCalendar: true,
    completionRequired: true,
  });
  saveAdvancedPlan(state, {
    title: '提交习题',
    kind: '作业',
    courseID: state.courses[1].id,
    deadline: day + 20 * 3600,
    deadlineIsAllDay: false,
    hasExecutionTime: false,
  });
  return { state, files };
}
