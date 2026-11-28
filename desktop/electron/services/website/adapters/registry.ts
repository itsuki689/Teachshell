import type { WebsiteAdapterInfo, WebsiteKind } from '../../../../shared/website.ts';

/** Trusted, bundled adapters. Timetable parsers return URI-encoded canonical JSON. */
export interface WebsiteAdapter {
  readonly id: string;
  readonly kind: WebsiteKind;
  readonly name: string;
  readonly entryURL: string;
  readonly description: string;
  readonly notice: string;
  readonly allowedHosts: readonly string[];
  readonly parser?: string;
  /** Preserve the original in-memory partitions and IPC selectors for existing adapters. */
  readonly legacyKind?: WebsiteKind;
}

export function adapterURL(raw: string, adapter: WebsiteAdapter): URL {
  const url = new URL(raw);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    (url.port && url.port !== '443') ||
    !adapter.allowedHosts.includes(url.hostname)
  )
    throw new Error('只允许所选学校适配器的官方 HTTPS 教学与登录页面');
  return url;
}

/** Immutable startup registry; no runtime installation or renderer-provided scripts. */
export class WebsiteAdapterRegistry {
  private readonly adapters = new Map<string, WebsiteAdapter>();
  private readonly aliases = new Map<string, string>();

  constructor(definitions: readonly WebsiteAdapter[]) {
    for (const definition of definitions) {
      const adapter = Object.freeze({
        ...definition,
        allowedHosts: Object.freeze([...definition.allowedHosts]),
      });
      if (
        !/^[a-z][a-z0-9-]{1,79}$/.test(adapter.id) ||
        ['teaching', 'timetable'].includes(adapter.id) ||
        this.adapters.has(adapter.id)
      )
        throw new Error('适配器 ID 无效或重复');
      if (
        !['teaching', 'timetable'].includes(adapter.kind) ||
        !adapter.name.trim() ||
        !adapter.description.trim() ||
        !adapter.notice.trim()
      )
        throw new Error('适配器说明无效');
      if (
        !adapter.allowedHosts.length ||
        new Set(adapter.allowedHosts).size !== adapter.allowedHosts.length ||
        adapter.allowedHosts.some(
          (host) =>
            !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(host) ||
            new URL('https://' + host).hostname !== host,
        )
      )
        throw new Error('适配器必须声明精确 HTTPS 域名');
      adapterURL(adapter.entryURL, adapter);
      if (
        adapter.kind === 'timetable'
          ? !adapter.parser || !/^[a-z0-9][a-z0-9-]*\.js$/.test(adapter.parser)
          : adapter.parser !== undefined
      )
        throw new Error('课表解析器必须是随包分发的脚本文件');
      if (adapter.legacyKind) {
        if (adapter.legacyKind !== adapter.kind || this.aliases.has(adapter.legacyKind))
          throw new Error('旧版网站类型映射无效或重复');
        this.aliases.set(adapter.legacyKind, adapter.id);
      }
      this.adapters.set(adapter.id, adapter);
    }
  }

  resolve(selector: string): WebsiteAdapter {
    const adapter = this.adapters.get(this.aliases.get(selector) ?? selector);
    if (!adapter) throw new Error('未注册的网站适配器');
    return adapter;
  }

  all(): readonly WebsiteAdapter[] {
    return [...this.adapters.values()];
  }

  list(loginAdapterID: string): WebsiteAdapterInfo[] {
    return this.all().map(({ id, kind, name, entryURL, description, notice }) => ({
      id,
      kind,
      name,
      entryURL,
      description,
      notice,
      canRememberLogin: id === loginAdapterID,
    }));
  }

  partition(scope: string, selector: string): string {
    const adapter = this.resolve(selector);
    return 'teachshelf-' + scope + '-' + (adapter.legacyKind ?? adapter.id);
  }
}
