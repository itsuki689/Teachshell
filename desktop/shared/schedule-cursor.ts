import { normalizeHex } from './appearance.ts';
export interface ScheduleCursorSettings {
  style: 'hidden' | 'line' | 'avatar';
  colorHex: string;
  /** Native's historical wire value means every minute. */
  refresh: 'tenMinutes' | 'onLaunch';
  avatarPNG?: string;
}
export const defaultCursor: ScheduleCursorSettings = {
  style: 'line',
  colorHex: '#D95763',
  refresh: 'tenMinutes',
};
export function validateCursor(value: unknown): ScheduleCursorSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('无效时间游标设置');
  const v = value as ScheduleCursorSettings;
  if (
    Object.keys(v).some((k) => !['style', 'colorHex', 'refresh', 'avatarPNG'].includes(k)) ||
    !['hidden', 'line', 'avatar'].includes(v.style) ||
    !['tenMinutes', 'onLaunch'].includes(v.refresh) ||
    !normalizeHex(v.colorHex)
  )
    throw new Error('无效时间游标设置');
  if (v.avatarPNG !== undefined) {
    if (
      typeof v.avatarPNG !== 'string' ||
      v.avatarPNG.length > 174764 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(v.avatarPNG)
    )
      throw new Error('头像必须是 128 KB 以内的 PNG');
    const bytes = atob(v.avatarPNG);
    if (
      bytes.length <= 8 ||
      bytes.length > 131072 ||
      ![137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => bytes.charCodeAt(i) === n)
    )
      throw new Error('头像必须是 PNG');
  }
  return { ...v, colorHex: normalizeHex(v.colorHex)! };
}
export function cursorSettings(value: unknown): ScheduleCursorSettings {
  try {
    return validateCursor(value);
  } catch {
    return { ...defaultCursor };
  }
}
export function cursorReading(
  now: number,
  launchedAt: number,
  refresh: ScheduleCursorSettings['refresh'],
) {
  const ms = refresh === 'onLaunch' ? launchedAt : Math.floor(now / 60000) * 60000;
  const local = new Date(ms + 8 * 3600000);
  return {
    ms,
    day: local.toISOString().slice(0, 10),
    minute: local.getUTCHours() * 60 + local.getUTCMinutes() + local.getUTCSeconds() / 60,
    label: local.toISOString().slice(11, 16),
  };
}
