import type { SafeStorage } from 'electron';
import type { LoginSecretStore } from '../website/login-storage.ts';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { completionURL } from '../ai/stream.ts';
import { applyAIEndpoint } from './settings-policy.ts';
import { atomicWrite } from './atomic.ts';
import { resolvePortablePath, storePortablePath } from './portable.ts';
import { safePath, exists } from '../filesystem/paths.ts';
import type { Settings } from '../../../shared/api.ts';
export interface SettingsKeyOptions {
  crypto: Pick<
    SafeStorage,
    | 'decryptStringAsync'
    | 'encryptStringAsync'
    | 'isAsyncEncryptionAvailable'
    | 'getSelectedStorageBackend'
  >;
  platform: string;
  portableRoot?: string;
  secret?: (profile: string) => LoginSecretStore;
}
interface Stored {
  baseURL: string;
  model: string;
  reasoningDisabled: boolean;
  encryptedKey?: string;
  aiKeyProfile?: string;
  keyEndpoint?: string;
  mcpEnabled: boolean;
  mcpPort: number;
  mcpToken: string;
  theme: string;
  libraryPath?: string;
}
interface SettingsEffect {
  apply: (next: Settings) => Promise<void>;
  rollback: (previous: Settings) => Promise<void>;
}
export class SettingsService {
  warning = '';
  private root: string;
  private value: Stored = {
    baseURL: 'https://api.openai.com/v1',
    model: '',
    reasoningDisabled: false,
    mcpEnabled: false,
    mcpPort: 53142,
    mcpToken: randomBytes(32).toString('hex'),
    theme: 'system',
  };
  private key = '';
  private queue: Promise<unknown> = Promise.resolve();
  private options: SettingsKeyOptions;
  constructor(root: string, options: SettingsKeyOptions) {
    this.root = root;
    this.options = options;
  }

  async load() {
    await fs.mkdir(this.root, { recursive: true });
    const p = await safePath(this.root, 'desktop-settings.json', true);
    if (await exists(p)) {
      this.value = { ...this.value, ...JSON.parse(await fs.readFile(p, 'utf8')) };
      if (this.value.encryptedKey || this.value.aiKeyProfile) await this.restoreKey(false);
    }

    return this;
  }
  private async restoreKey(allowInteraction: boolean) {
    this.key = '';
    try {
      if (this.value.keyEndpoint && this.value.keyEndpoint !== completionURL(this.value.baseURL))
        throw new Error('密钥绑定地址不同');
      if (this.value.aiKeyProfile) {
        if (!this.options.secret || !this.value.keyEndpoint)
          throw new Error('密钥属于其他系统或地址');
        this.key =
          (await this.options.secret(this.value.aiKeyProfile).read(allowInteraction)) ?? '';
        if (!this.key) throw new Error('钥匙串中未找到密钥');
      } else if (this.value.encryptedKey) {
        if (!allowInteraction && ['darwin', 'linux'].includes(this.options.platform)) {
          this.warning =
            '已保留旧版加密密钥；请在 AI 设置中点击“解锁已有密钥”。启动时不会请求系统授权。' +
            (this.options.platform === 'darwin'
              ? '解锁后会转存系统钥匙串，供后续启动静默恢复。'
              : '');
          return;
        }
        this.key = (
          await this.options.crypto.decryptStringAsync(
            Buffer.from(this.value.encryptedKey, 'base64'),
          )
        ).result;
      }
      this.warning = '';
    } catch {
      this.warning =
        '系统密钥存储暂不可用或密钥绑定地址已变化；已保留配置，请解锁后重试。离线资料管理仍可使用。';
    }
  }
  unlockKey() {
    return this.serial(async () => {
      await this.restoreKey(true);
      if (!this.key) throw new Error(this.warning || '没有已保存的密钥');
      // The explicit unlock also authorizes upgrading legacy macOS storage.
      if (this.options.secret && this.value.encryptedKey && !this.value.aiKeyProfile)
        return this.updateNow({ apiKey: this.key });
      return this.view();
    });
  }
  view(value = this.value, key = this.key): Settings {
    return {
      ai: {
        baseURL: value.baseURL,
        model: value.model,
        reasoningDisabled: value.reasoningDisabled,
        hasKey: !!key,
        hasStoredKey: !!(value.encryptedKey || value.aiKeyProfile),
        needsUnlock: !key && !!(value.encryptedKey || value.aiKeyProfile),
        keyWarning: this.warning,
      },
      mcp: { enabled: value.mcpEnabled, port: value.mcpPort, token: value.mcpToken },
      theme: value.theme,
    };
  }
  ai() {
    return {
      baseURL: this.value.baseURL,
      model: this.value.model,
      apiKey: this.key,
      reasoningDisabled: this.value.reasoningDisabled,
    };
  }
  aiConnection(input: {
    baseURL: string;
    model: string;
    apiKey?: string;
    reasoningDisabled?: boolean;
  }) {
    const endpoint = applyAIEndpoint(this.value, this.key, input.baseURL);
    if (
      input.apiKey === undefined &&
      completionURL(input.baseURL) === completionURL(this.value.baseURL) &&
      this.view().ai.needsUnlock
    )
      throw new Error('请先解锁已有密钥，或输入本次测试使用的 API Key');
    return {
      baseURL: endpoint.value.baseURL,
      model: input.model,
      apiKey: input.apiKey ?? endpoint.apiKey,
      reasoningDisabled: input.reasoningDisabled ?? false,
    };
  }
  get libraryPath() {
    return this.value.libraryPath === undefined
      ? undefined
      : resolvePortablePath(this.value.libraryPath, this.options.portableRoot);
  }
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work);
    this.queue = result.catch(() => {});
    return result;
  }
  async setLibraryPath(libraryPath: string) {
    await this.serial(() =>
      this.save({
        ...this.value,
        libraryPath: storePortablePath(libraryPath, this.options.portableRoot),
      }),
    );
  }
  private async save(value: Stored) {
    await atomicWrite(
      this.root,
      'desktop-settings.json',
      JSON.stringify(value, null, 2) + '\n',
      true,
    );
    this.value = value;
  }
  update(
    input: {
      baseURL?: string;
      model?: string;
      apiKey?: string;
      reasoningDisabled?: boolean;
      mcpEnabled?: boolean;
      mcpPort?: number;
      mcpRotateToken?: boolean;
      theme?: string;
    },
    effect?: SettingsEffect,
  ) {
    return this.serial(() => this.updateNow(input, effect));
  }
  private async updateNow(
    input: {
      baseURL?: string;
      model?: string;
      apiKey?: string;
      reasoningDisabled?: boolean;
      mcpEnabled?: boolean;
      mcpPort?: number;
      mcpRotateToken?: boolean;
      theme?: string;
    },
    effect?: SettingsEffect,
  ) {
    const endpoint = applyAIEndpoint(this.value, this.key, input.baseURL),
      next = endpoint.value;
    let nextKey = endpoint.apiKey;
    if (!next.keyEndpoint) delete next.aiKeyProfile;
    let createdProfile: string | undefined;
    const oldProfile = this.value.aiKeyProfile;
    if (input.model !== undefined) next.model = input.model;
    if (input.reasoningDisabled !== undefined) next.reasoningDisabled = input.reasoningDisabled;
    if (input.mcpEnabled !== undefined) next.mcpEnabled = input.mcpEnabled;
    if (input.mcpPort !== undefined) next.mcpPort = input.mcpPort;
    if (input.mcpRotateToken) next.mcpToken = randomBytes(32).toString('hex');
    if (input.theme !== undefined) next.theme = input.theme;
    if (input.apiKey !== undefined) {
      if (input.apiKey) {
        if (this.options.secret) {
          createdProfile = randomUUID();
          try {
            await this.options.secret(createdProfile).write(input.apiKey, false, () => true);
          } catch (error) {
            await this.options
              .secret(createdProfile)
              .remove(false)
              .catch(() => {});
            throw error;
          }
          next.aiKeyProfile = createdProfile;
          delete next.encryptedKey;
        } else {
          if (
            !(await this.options.crypto.isAsyncEncryptionAvailable()) ||
            (this.options.platform === 'linux' &&
              this.options.crypto.getSelectedStorageBackend() === 'basic_text')
          )
            throw new Error('系统安全密钥存储不可用，请启用系统密钥环后保存；不会以明文保存');
          next.encryptedKey = (await this.options.crypto.encryptStringAsync(input.apiKey)).toString(
            'base64',
          );
        }
        next.keyEndpoint = completionURL(next.baseURL);
      } else {
        delete next.encryptedKey;
        delete next.keyEndpoint;
        delete next.aiKeyProfile;
      }
      nextKey = input.apiKey;
    }
    try {
      await effect?.apply(this.view(next, nextKey));
      await this.save(next);
    } catch (error) {
      if (createdProfile)
        await this.options.secret!(createdProfile)
          .remove(false)
          .catch(() => {});
      if (effect) {
        try {
          await effect.rollback(this.view());
        } catch (restoreError) {
          throw new Error('设置未保存，后台服务恢复失败：' + String(restoreError), {
            cause: error,
          });
        }
      }
      throw error;
    }
    this.key = nextKey;
    if (nextKey || !(next.aiKeyProfile || next.encryptedKey)) this.warning = '';
    if (oldProfile && oldProfile !== next.aiKeyProfile && this.options.secret) {
      try {
        await this.options.secret(oldProfile).remove(false);
      } catch {
        this.warning = '旧密钥已停止使用，系统钥匙串旧副本未能清除。';
      }
    }
    return this.view();
  }
}
