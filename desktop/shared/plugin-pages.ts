export interface PluginPageChoice {
  pluginID: string;
  pluginName: string;
  packageDigest: string;
  sessionVersion: number;
  pageID: string;
  title: string;
}
export interface PluginPageBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface PluginPageAppearance {
  background: string;
  surface: string;
  text: string;
  accent: string;
  colorScheme: 'light' | 'dark';
  reducedMotion: boolean;
}
export interface PluginPageRequest {
  instanceID: string;
  workspaceID: string;
  pluginID: string;
  packageDigest: string;
  sessionVersion: number;
  pageID: string;
  bounds: PluginPageBounds;
  appearance: PluginPageAppearance;
}
