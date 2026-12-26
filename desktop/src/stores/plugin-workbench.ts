import { defineStore } from 'pinia';
import { computed, ref, shallowRef, watch } from 'vue';
import type { PluginPermission, PluginView } from '../../shared/plugins';
import type { PluginPageChoice } from '../../shared/plugin-pages';
import { useLibrary } from './library';

const permission = {
  theme: 'ui.theme',
  motion: 'ui.motion',
  layout: 'ui.layout',
} as const satisfies Record<string, PluginPermission>;
export type WorkbenchKind = keyof typeof permission;
const kinds = Object.keys(permission) as WorkbenchKind[];
type Choices = Partial<Record<WorkbenchKind, string>>;
export type ShortcutIcon = 'puzzle' | 'settings' | 'sliders';
export const workbenchRoute = 'plugin-workbench';
export const pageRoute = (page: Pick<PluginPageChoice, 'pluginID' | 'pageID'>) =>
  'plugin:' + page.pluginID + '/' + page.pageID;

function identity(plugin: PluginView) {
  return plugin.publisher && plugin.manifest.id + '/' + plugin.publisher.fingerprint;
}
function canContribute(plugin: PluginView, needed: PluginPermission) {
  return (
    !!identity(plugin) &&
    plugin.enabled &&
    !plugin.quarantined &&
    plugin.status !== 'error' &&
    plugin.status !== 'deactivating' &&
    plugin.permissions.includes(needed)
  );
}
function eligible(plugin: PluginView, kind: WorkbenchKind) {
  return canContribute(plugin, permission[kind]) && !!plugin.manifest[kind];
}

async function preferenceKey(root: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(root));
  const digest = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
  return 'teachshell.plugin-workbench.v1.' + digest;
}
function load(key: string) {
  const choices: Choices = {};
  const shortcutIcons: Record<string, ShortcutIcon> = {};
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? '{}');
    for (const kind of kinds) {
      if (typeof value?.[kind] === 'string') choices[kind] = value[kind];
    }
    for (const [owner, icon] of Object.entries(value?.shortcutIcons ?? {})) {
      if (icon === 'settings' || icon === 'sliders') shortcutIcons[owner] = icon;
    }
  } catch {
    /* Missing or malformed preferences use the built-in defaults. */
  }
  return { choices, shortcutIcons };
}

export const usePluginWorkbench = defineStore('plugin-workbench', () => {
  const store = useLibrary();
  const plugins = shallowRef<PluginView[]>([]),
    pages = shallowRef<PluginPageChoice[]>([]);
  const choices = ref<Choices>({});
  const shortcutIcons = ref<Record<string, ShortcutIcon>>({});
  const selected = (kind: WorkbenchKind) =>
    plugins.value.find((p) => identity(p) === choices.value[kind] && eligible(p, kind));
  const theme = computed(() => selected('theme')),
    motion = computed(() => selected('motion')),
    layout = computed(() => selected('layout'));
  const activePage = computed(() => pages.value.find((p) => pageRoute(p) === store.route));
  function shortcutIcon(plugin: PluginView): ShortcutIcon {
    const owner = identity(plugin);
    return (owner && shortcutIcons.value[owner]) || 'puzzle';
  }
  const pluginSettingsIcon = computed(() => {
    const provider = plugins.value.find(
      (p) =>
        p.manifest.navigation?.target === 'plugin-settings' && canContribute(p, 'ui.navigation'),
    );
    return provider && shortcutIcon(provider);
  });
  let scope:
    | { id: string; key: string; loaded: Promise<void>; initial: boolean; edited: boolean }
    | undefined;
  const actions = { layout: 0, motion: 0, theme: 0 };
  let request = 0;
  function save(next: Choices) {
    choices.value = next;
    if (!scope) return;
    scope.edited = true;
    if (!scope.key) return;
    try {
      localStorage.setItem(
        scope.key,
        JSON.stringify({ ...next, shortcutIcons: shortcutIcons.value }),
      );
    } catch {
      /* In-memory preferences still apply to the open library. */
    }
  }
  async function setShortcutIcon(plugin: PluginView, icon: ShortcutIcon) {
    const context = scope,
      owner = identity(plugin);
    if (!context || !owner || plugin.manifest.navigation?.target !== 'plugin-settings') return;
    await context.loaded;
    if (context !== scope) return;
    if (icon === 'puzzle') delete shortcutIcons.value[owner];
    else shortcutIcons.value[owner] = icon;
    save(choices.value);
  }
  function routes() {
    store.setPluginLocations([
      ...pages.value.map((p) => ({ route: pageRoute(p), title: p.title })),
      ...(layout.value ? [{ route: workbenchRoute, title: '插件工作台' }] : []),
    ]);
  }
  async function refresh() {
    const context = scope,
      serial = ++request;
    if (!context) return;
    const current = () =>
      context === scope && serial === request && store.workspaceID === context.id;
    try {
      await context.loaded;
      if (!current()) return;
      const [installed, availablePages] = await Promise.all([
        window.teachshelf.listPlugins(),
        window.teachshelf.listPluginPages(),
      ]);
      if (!current()) return;
      plugins.value = installed;
      pages.value = availablePages;
      const next = { ...choices.value };
      for (const kind of kinds) {
        if (
          next[kind] &&
          !installed.some(
            (p) =>
              identity(p) === next[kind] &&
              p.enabled &&
              !p.quarantined &&
              p.permissions.includes(permission[kind]) &&
              !!p.manifest[kind],
          )
        )
          delete next[kind];
      }
      if (Object.keys(next).length !== Object.keys(choices.value).length) save(next);
      routes();
      if (context.initial && layout.value && store.route === 'all')
        void store.navigate(workbenchRoute);
      context.initial = false;
    } catch {
      if (current()) {
        plugins.value = [];
        pages.value = [];
        routes();
      }
    }
  }
  function start() {
    const stop = watch(
      () => store.workspaceID,
      (id) => {
        scope = undefined;
        request++;
        plugins.value = [];
        pages.value = [];
        choices.value = {};
        shortcutIcons.value = {};
        routes();
        if (!id || !store.snapshot) return;
        const context = { id, key: '', loaded: Promise.resolve(), initial: true, edited: false };
        scope = context;
        context.loaded = preferenceKey(store.snapshot.root).then((key) => {
          if (scope !== context) return;
          context.key = key;
          const saved = load(key);
          shortcutIcons.value = saved.shortcutIcons;
          if (context.edited) save(choices.value);
          else choices.value = saved.choices;
        });
        void refresh();
      },
      { immediate: true, flush: 'sync' },
    );
    const off = window.teachshelf.onPluginsChanged(() => void refresh());
    return () => {
      stop();
      off();
      request++;
      scope = undefined;
    };
  }
  async function choose(kind: WorkbenchKind, plugin: PluginView) {
    const context = scope;
    if (!context || !eligible(plugin, kind)) return;
    const action = ++actions[kind],
      owner = identity(plugin);
    // Plugin settings may have just saved a new grant. Use the latest main-process catalog.
    await refresh();
    if (
      scope !== context ||
      actions[kind] !== action ||
      !plugins.value.some((p) => identity(p) === owner && eligible(p, kind))
    )
      return;
    save({ ...choices.value, [kind]: owner });
    routes();
    if (kind === 'layout') await store.navigate(workbenchRoute);
  }
  function clear(kind?: WorkbenchKind) {
    for (const target of kind ? [kind] : kinds) actions[target]++;
    const next = { ...choices.value };
    if (kind) {
      delete next[kind];
      save(next);
    } else save({});
    routes();
    if (!kind && store.route.startsWith('plugin:')) void store.navigate('all');
  }
  const isChosen = (plugin: PluginView, kind: WorkbenchKind) =>
    !!identity(plugin) && identity(plugin) === choices.value[kind];
  return {
    isChosen,
    pages,
    theme,
    motion,
    layout,
    activePage,
    pluginSettingsIcon,
    shortcutIcon,
    setShortcutIcon,
    choices,
    choose,
    clear,
    eligible,
    start,
  };
});
