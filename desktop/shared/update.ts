export interface AppUpdate {
  currentVersion: string;
  latestVersion: string;
  available: boolean;
  checkedAt: string;
  releaseURL: string;
  downloadURL?: string;
  fileName?: string;
  size?: number;
  sha256?: string;
  platform: string;
}

export interface DataUpgradeStatus {
  version: string;
  previousVersion?: string;
  libraryPath: string;
  state: 'new' | 'reused' | 'upgraded';
  backupPath?: string;
  completedAt: string;
}
