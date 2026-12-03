import type { AppUpdate } from '../../../shared/update.ts';

export const releaseBase = 'https://github.com/itsuki689/Teachshell/releases';
const endpoint = 'https://api.github.com/repos/itsuki689/Teachshell/releases/latest';
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(v)) throw new Error('不支持的版本号');
    const values = v.split('.').map(Number);
    if (values.some((n) => !Number.isSafeInteger(n))) throw new Error('版本号过大');
    return values;
  };
  const left = parse(a),
    right = parse(b);
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return left[i] > right[i] ? 1 : -1;
  return 0;
}

export function parseRelease(
  raw: unknown,
  currentVersion: string,
  platform: string,
  arch: string,
  portable = false,
): AppUpdate {
  if (!raw || typeof raw !== 'object') throw new Error('更新信息格式错误');
  const value = raw as Record<string, unknown>;
  if (value.draft !== false || value.prerelease !== false || typeof value.tag_name !== 'string')
    throw new Error('更新信息不是正式发行版');
  const latestVersion = value.tag_name.replace(/^v/, '');
  const available = compareVersions(latestVersion, currentVersion) > 0;
  const releaseURL = `${releaseBase}/tag/v${latestVersion}`;
  if (value.tag_name !== `v${latestVersion}` || value.html_url !== releaseURL)
    throw new Error('更新来源不匹配');
  const fileName =
    platform === 'win32' && arch === 'x64'
      ? `Teachshell-${latestVersion}-win-x64${portable ? '-portable' : ''}.exe`
      : platform === 'darwin' && arch === 'arm64'
        ? `Teachshell-${latestVersion}-mac-arm64.dmg`
        : undefined;
  const result: AppUpdate = {
    currentVersion,
    latestVersion,
    available,
    releaseURL,
    checkedAt: new Date().toISOString(),
    platform: `${platform}-${arch}`,
  };
  if (fileName) {
    const assets = Array.isArray(value.assets) ? value.assets : [];
    const matches = assets.filter((a) => a && a.name === fileName);
    if (matches.length !== 1) throw new Error('该版本缺少唯一的当前平台安装包');
    const asset = matches[0];
    const downloadURL = `${releaseBase}/download/v${latestVersion}/${fileName}`;
    if (
      asset.state !== 'uploaded' ||
      asset.browser_download_url !== downloadURL ||
      !Number.isSafeInteger(asset.size) ||
      asset.size <= 0 ||
      typeof asset.digest !== 'string' ||
      !/^sha256:[a-f0-9]{64}$/.test(asset.digest)
    )
      throw new Error('安装包来源或校验信息无效');
    Object.assign(result, {
      fileName,
      downloadURL,
      size: asset.size,
      sha256: asset.digest.slice(7),
    });
  }
  return result;
}

export class ReleaseService {
  private running?: Promise<AppUpdate>;
  private checked?: AppUpdate;
  private options: {
    version: string;
    platform: string;
    arch: string;
    portable?: boolean;
    fetch?: typeof fetch;
  };
  constructor(options: {
    version: string;
    platform: string;
    arch: string;
    portable?: boolean;
    fetch?: typeof fetch;
  }) {
    this.options = options;
  }
  check(): Promise<AppUpdate> {
    return (this.running ??= this.read().finally(() => {
      this.running = undefined;
    }));
  }
  private async read(): Promise<AppUpdate> {
    this.checked = undefined;
    const response = await (this.options.fetch ?? fetch)(endpoint, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Teachshell' },
      signal: AbortSignal.timeout(15_000),
      redirect: 'error',
    });
    if (!response.ok) throw new Error(`更新检查失败（HTTP ${response.status}），请稍后重试`);
    const reader = response.body?.getReader();
    if (!reader) throw new Error('更新响应为空');
    let size = 0;
    const parts: Uint8Array[] = [];
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 1_000_000) throw new Error('更新响应过大');
        parts.push(value);
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    this.checked = parseRelease(
      JSON.parse(Buffer.concat(parts).toString('utf8')),
      this.options.version,
      this.options.platform,
      this.options.arch,
      this.options.portable,
    );
    return this.checked;
  }
  download(): AppUpdate {
    if (
      !this.checked?.available ||
      !this.checked.downloadURL ||
      Date.now() - Date.parse(this.checked.checkedAt) > 30 * 60_000
    )
      throw new Error('请先重新检查新版本');
    return { ...this.checked };
  }
}
