import type { ChatConfiguration } from './chat.ts';
import { completionURL, readCompletion } from './stream.ts';
import { decodeToolArguments } from '../mcp/tools.ts';

const schema = {
  type: 'object',
  properties: { ok: { type: 'boolean' } },
  required: ['ok'],
  additionalProperties: false,
};

/** A disposable probe: never opens a library, executes a tool or saves chat/settings. */
export class AIConnectionTest {
  private controller?: AbortController;
  private readonly request: typeof fetch;
  private readonly timeoutMs: number;
  constructor(options: { fetch?: typeof fetch; timeoutMs?: number } = {}) {
    this.request = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 360000;
  }
  cancel() {
    this.controller?.abort(new Error('连接测试已取消'));
    this.controller = undefined;
  }
  async test(config: ChatConfiguration): Promise<{ message: string }> {
    this.cancel();
    const url = completionURL(config.baseURL);
    if (!config.model.trim()) throw new Error('请先填写模型名称');
    if (/[\r\n]/.test(config.apiKey) || Buffer.byteLength(config.apiKey) > 8192)
      throw new Error('API Key 格式无效');
    const controller = new AbortController();
    this.controller = controller;
    const timeout = setTimeout(
      () => controller.abort(new Error('连接测试超时，请检查模型服务状态')),
      this.timeoutMs,
    );
    try {
      const response = await this.request(url, {
        method: 'POST',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
        },
        body: JSON.stringify({
          model: config.model,
          messages: [{ role: 'user', content: 'Call connection_test with ok=true.' }],
          tools: [
            {
              type: 'function',
              function: {
                name: 'connection_test',
                description: 'Return ok true.',
                parameters: schema,
              },
            },
          ],
          tool_choice: { type: 'function', function: { name: 'connection_test' } },
          stream: false,
          ...(config.reasoningDisabled ? { reasoning_effort: 'none' } : {}),
        }),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`模型服务返回 HTTP ${response.status}，请检查地址、密钥和模型配置`);
      }
      const reply = await readCompletion(response, () => {}, controller.signal);
      controller.signal.throwIfAborted();
      const calls = reply.tool_calls ?? [];
      let valid = false;
      if (calls.length === 1 && calls[0].function.name === 'connection_test') {
        try {
          valid = decodeToolArguments(calls[0].function.arguments, schema).ok === true;
        } catch {}
      }
      if (!valid)
        throw new Error(
          '服务可以连接，但模型未正确调用工具。请换用支持工具调用的模型或调整服务配置。',
        );
      return { message: '连接成功，模型支持工具调用。' };
    } catch (error) {
      controller.signal.throwIfAborted();
      // Network errors must not echo provider bodies or the supplied credential.
      if (error instanceof TypeError)
        throw new Error('无法连接模型服务，请检查地址、网络及服务状态。');
      throw error;
    } finally {
      clearTimeout(timeout);
      if (this.controller === controller) this.controller = undefined;
    }
  }
}
