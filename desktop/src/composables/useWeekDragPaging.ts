import { ref } from 'vue';

export const weekDragEdgeWidth = 24;
type Direction = -1 | 1;

/** Dwell to turn once, then page more slowly while the pointer stays at the same edge. */
export function useWeekDragPaging(turn: (direction: Direction) => boolean) {
  const edge = ref<Direction | 0>(0);
  let timer: ReturnType<typeof setTimeout> | undefined;

  function stop() {
    clearTimeout(timer);
    edge.value = 0;
  }
  function advance() {
    if (!edge.value || !turn(edge.value)) {
      stop();
      return;
    }
    timer = setTimeout(advance, 1100);
  }
  function track(x: number, grid: DOMRect | undefined) {
    let next: Direction | 0 = 0;
    if (grid && x >= grid.left && x < grid.right) {
      if (x < grid.left + weekDragEdgeWidth) next = -1;
      else if (x >= grid.right - weekDragEdgeWidth) next = 1;
    }
    if (next === edge.value) return;
    stop();
    edge.value = next;
    if (next) timer = setTimeout(advance, 550);
  }
  return { edge, stop, track };
}
