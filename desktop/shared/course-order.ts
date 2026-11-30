import type { Course, LibraryState } from './model.ts';
import { compareNames } from './ordering.ts';

export function orderedCourses(
  state: Pick<LibraryState, 'courses' | 'sidebarCourseOrder'>,
): Course[] {
  const remaining = new Map(state.courses.map((course) => [course.id, course]));
  const result: Course[] = [];
  for (const id of Array.isArray(state.sidebarCourseOrder) ? state.sidebarCourseOrder : []) {
    const course = remaining.get(String(id).toUpperCase());
    if (course) {
      result.push(course);
      remaining.delete(course.id);
    }
  }
  return [
    ...result,
    ...[...remaining.values()].sort(
      (a, b) => compareNames(a.name, b.name) || a.id.localeCompare(b.id),
    ),
  ];
}

export function reorderCourses(
  state: LibraryState,
  id: string,
  beforeID: string | undefined,
  visibleIDs: string[],
) {
  const order = orderedCourses(state).map((course) => course.id);
  if (!order.includes(id) || (beforeID && !order.includes(beforeID))) throw new Error('课程不存在');
  if (id === beforeID) return;
  const visible = new Set(visibleIDs);
  if (
    !visible.has(id) ||
    (beforeID && !visible.has(beforeID)) ||
    visibleIDs.some((value) => !order.includes(value))
  )
    throw new Error('课程筛选已变化');
  const remaining = order.filter((value) => visible.has(value) && value !== id);
  remaining.splice(beforeID ? remaining.indexOf(beforeID) : remaining.length, 0, id);
  let index = 0;
  state.sidebarCourseOrder = order.map((value) =>
    visible.has(value) ? remaining[index++] : value,
  );
}
