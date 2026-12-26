import type { StudyTask } from '../../../shared/model.ts';

// UI undo and MCP must agree on semantic changes. Key order and the order of
// overriddenFields are immaterial. File digests still use exact on-disk bytes.
export function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [
          k,
          k === 'overriddenFields' && Array.isArray(v) ? [...v].sort() : canonical(v),
        ]),
    );
  return value;
}

export interface PlanChange {
  before: StudyTask[];
  after: StudyTask[];
}

function samePlan(a?: StudyTask, b?: StudyTask) {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

export function planChangeMatches(tasks: StudyTask[], change: PlanChange) {
  const ids = new Set([...change.before, ...change.after].map((p) => p.id.toUpperCase()));
  return [...ids].every((id) =>
    samePlan(
      tasks.find((p) => p.id.toUpperCase() === id),
      change.after.find((p) => p.id.toUpperCase() === id),
    ),
  );
}

/** A future-series split creates two affected records in a single undo step. */
export function diffPlans(before: StudyTask[], after: StudyTask[]): PlanChange | undefined {
  const oldPlans = new Map(before.map((t) => [t.id, t]));
  const newPlans = new Map(after.map((t) => [t.id, t]));
  const ids = new Set([...oldPlans.keys(), ...newPlans.keys()]);
  const changed = new Set([...ids].filter((id) => !samePlan(oldPlans.get(id), newPlans.get(id))));
  if (!changed.size) return;
  return {
    before: before.filter((p) => changed.has(p.id)),
    after: structuredClone(after.filter((p) => changed.has(p.id))),
  };
}
