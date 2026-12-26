import { validateAppearancePatch, type AppearancePatch } from '../../../../shared/appearance.ts';
import { readReminderSettings } from '../../../../shared/reminders.ts';
import { readToolbarActions } from '../../../../shared/toolbar.ts';
import type { OperationStore } from '../storage-engine.ts';

export function preferenceOperations(store: Pick<OperationStore, 'revision' | 'mutateMetadata'>) {
  return {
    saveAppearance(input: AppearancePatch, expected?: string) {
      const patch = validateAppearancePatch(input);
      return store.mutateMetadata((state) => {
        if (expected !== undefined && store.revision() !== expected)
          throw new Error('资料库已变化，请重新调整外观');
        const transition = patch.appearanceTransition;
        const previous = state.appearanceTransition as Record<string, unknown> | undefined;
        Object.assign(state, patch);
        if (transition) state.appearanceTransition = { ...previous, ...transition };
      });
    },
    saveReminders(input: unknown) {
      const value = readReminderSettings(input);
      return store.mutateMetadata((state) => {
        state.reminders = value;
      });
    },
    saveQuickPlanCreation(enabled: boolean) {
      if (typeof enabled !== 'boolean') throw new Error('无效快捷添加设置');
      return store.mutateMetadata((state) => {
        state.allowQuickPlans = enabled;
      });
    },
    saveToolbarSettings(actions: string[], expected?: string) {
      return store.mutateMetadata((state) => {
        if (expected !== undefined && store.revision() !== expected)
          throw new Error('资料库已变化，请重新调整顶栏');
        state.toolbarSettings = {
          ...(state.toolbarSettings as Record<string, unknown> | undefined),
          actions: readToolbarActions({ actions }),
        };
      });
    },
  };
}
