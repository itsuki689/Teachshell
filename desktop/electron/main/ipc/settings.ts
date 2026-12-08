import path from 'node:path';
import { app, clipboard } from 'electron';
import { z } from 'zod';
import { validateAppearancePatch } from '../../../shared/appearance.ts';
import type { Appearance, AppearancePatch } from '../../../shared/appearance.ts';
import type { Settings } from '../../../shared/api.ts';
import type { ChatService } from '../../services/ai/chat.ts';
import type { AIConnectionTest } from '../../services/ai/connection.ts';
import type { SettingsService } from '../../services/storage/settings.ts';
import { settingsInput, aiConnectionInput } from '../validation.ts';
import { none, workspaceGuard, type IPCContext } from './context.ts';

export function registerSettingsIPC(
  { handle, getRepository, guarded }: IPCContext,
  {
    settings,
    aiConnectionTest,
    getChat,
    mcpPort,
    startMCP,
  }: {
    settings: SettingsService;
    aiConnectionTest: AIConnectionTest;
    getChat(): ChatService;
    mcpPort(): number | undefined;
    startMCP(config: Settings['mcp']): Promise<void>;
  },
) {
  let settingsChanges: Promise<unknown> = Promise.resolve();
  function settingsView(): Settings {
    const value = settings.view();
    return {
      ...value,
      mcp: { ...value.mcp, running: value.mcp.enabled && mcpPort() === value.mcp.port },
      theme: getRepository().snapshot().state.appearance,
    };
  }
  handle(
    'saveAppearance',
    z.tuple([
      z.custom<AppearancePatch>((value) => {
        try {
          validateAppearancePatch(value);
          return true;
        } catch {
          return false;
        }
      }),
      workspaceGuard,
    ]),
    (input, guard) => {
      // Swift saves immediate preferences with last-choice-wins semantics.
      // Keep the root guard and durable queue, allowing unrelated file sync or
      // consecutive control changes. A modal accent preview keeps its revision guard.
      const immediate =
        Object.keys(input).length === 1 &&
        input.accentColor === undefined &&
        input.scheduleCursor === undefined;
      return guarded(
        guard,
        (repo) => repo.saveAppearance(input, immediate ? undefined : guard.revision),
        immediate,
      );
    },
  );
  handle(
    'saveToolbarSettings',
    z.tuple([z.array(z.string().max(30)).max(6), workspaceGuard]),
    (actions, guard) => guarded(guard, (repo) => repo.saveToolbarSettings(actions, guard.revision)),
  );
  handle('copyMCPConfiguration', z.tuple([z.enum(['http', 'stdio']).optional()]), (mode) => {
    const mcp = settings.view().mcp;
    const config =
      mode === 'stdio'
        ? {
            command: app.getPath('exe'),
            args: [
              path.join(app.isPackaged ? process.resourcesPath : __dirname, 'mcp-stdio.cjs'),
              '--config',
              path.join(app.getPath('userData'), 'desktop-settings.json'),
            ],
            env: { ELECTRON_RUN_AS_NODE: '1' },
          }
        : {
            url: `http://127.0.0.1:${mcp.port}/mcp`,
            headers: { Authorization: `Bearer ${mcp.token}` },
          };
    return clipboard.writeText(JSON.stringify({ mcpServers: { teachshelf: config } }, null, 2));
  });
  handle('settings', none, settingsView);
  handle('testAIConnection', z.tuple([aiConnectionInput]), (input) =>
    aiConnectionTest.test(settings.aiConnection(input)),
  );
  handle('cancelAIConnectionTest', none, () => aiConnectionTest.cancel());
  handle('unlockAIKey', none, async () => {
    await settings.unlockKey();
    return settingsView();
  });
  handle('saveSettings', z.tuple([settingsInput]), (input) => {
    const active = getRepository();
    const operation = settingsChanges.then(async () => {
      const previous = settings.view();
      const restart =
        input.mcpRotateToken === true ||
        (input.mcpEnabled !== undefined && input.mcpEnabled !== previous.mcp.enabled) ||
        (input.mcpPort !== undefined && input.mcpPort !== previous.mcp.port) ||
        ((input.mcpEnabled !== undefined || input.mcpPort !== undefined) &&
          previous.mcp.enabled &&
          mcpPort() !== previous.mcp.port);
      await settings.update(
        input,
        restart
          ? {
              apply: async (next) => {
                try {
                  await startMCP(next.mcp);
                } catch (error) {
                  throw new Error('MCP 启动失败，设置未保存：' + String(error));
                }
              },
              rollback: (old) => startMCP(old.mcp),
            }
          : undefined,
      );
      if (input.theme !== undefined)
        await active.saveAppearance({ appearance: input.theme as Appearance });
      return settingsView();
    });
    settingsChanges = operation.catch(() => {});
    return operation;
  });
  handle('chatHistory', none, () => getChat().history());
  handle('sendChat', z.tuple([z.string().min(1).max(20000)]), (text) => getChat().send(text));
  handle('cancelChat', none, () => getChat().cancel());
  handle('confirmTool', z.tuple([z.string().uuid(), z.boolean()]), (id, approved) =>
    getChat().confirm(id, approved),
  );
  handle('clearChat', none, () => getChat().clear());
  return () => settingsChanges;
}
