import { assertID, dateMs, type SwiftDate } from '../../../../shared/model.ts';
import type { PlanChange } from '../../storage/model-comparison.ts';

export type Args = Record<string, unknown>;
export interface Change extends PlanChange {
  id: string;
}
export function uuid(value: unknown): string {
  assertID(value);
  return value.toUpperCase();
}
export const same = (a: string | undefined, b: string | undefined) =>
  a?.toUpperCase() === b?.toUpperCase();
export function lookup<T extends { id: string }>(items: T[], value: unknown, label: string): T {
  const id = uuid(value),
    item = items.find((v) => same(v.id, id));
  if (!item) throw new Error(`${label}不存在，请重新查询`);
  return item;
}
export function optionalID(value: unknown): string | undefined {
  return value === null || value === undefined ? undefined : uuid(value);
}
export function hex(value: unknown): string {
  if (typeof value !== 'string' || !/^#?[0-9a-f]{6}$/i.test(value))
    throw new Error('颜色必须是六位 HEX');
  return '#' + value.replace(/^#/, '').toUpperCase();
}
export const iso = (date: SwiftDate | undefined) =>
  date === undefined || date === null ? null : new Date(dateMs(date)).toISOString();
export function civil(date: SwiftDate): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(dateMs(date)));
}
