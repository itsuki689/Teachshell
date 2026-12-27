import type { SearchPage, SearchRequest } from './workspace-search';
import type { QuickPlanInput } from './schedule-quick-add';
import type { NativeScrollSample } from './scroll-contact';
import type { WebsiteAdapterInfo } from './website';
import type { PluginActionTarget, PluginPolicy, PluginView } from './plugins';
import type { PluginActionChoice, PluginActionRequest } from './plugin-actions';
import type {
  PluginPageAppearance,
  PluginPageBounds,
  PluginPageChoice,
  PluginPageRequest,
} from './plugin-pages';
import type { AppearancePatch } from './appearance';
import type {
  ReminderRule,
  ReminderSettings,
  ReminderStatus,
  ReminderTarget,
  ReminderPythonResult,
} from './reminders';
import type { LoginStatus } from '../electron/services/website/login-session';
import type { MaterialVersions } from '../electron/services/resource/versions';
import type { PlanEditScope, PlanStatus } from './plans';
import type { SwiftDate } from './model';
import type {
  TimetableSettingsInput,
  TimetableImportSummary,
  TimetableRescheduleInput,
  TimetableMeetingInput,
} from './timetable';
import type { Course, LibraryState, Material, MaterialFolder, StudyTask } from './model';
import type { AppUpdate, DataUpgradeStatus } from './update.ts';
export type { LoginStatus } from '../electron/services/website/login-session';
export type { MaterialVersions, MaterialVersion } from '../electron/services/resource/versions';
export type LibraryKind = 'general' | 'semester';
export type SemesterStatus = 'normal' | 'current' | 'archived';
export interface SemesterSetup {
  current: boolean;
  monday?: string;
  weekCount: number;
  schedule: 'none' | 'undergraduate' | 'inherit';
  inheritPreferences: boolean;
}
/** Names and kinds are local catalog metadata. Neither changes the library on disk. */
export interface LibraryEntry {
  id: string;
  name: string;
  root: string;
  kind: LibraryKind;
  currentSemester?: boolean;
  archived?: boolean;
}
export interface BackupPreview {
  token: string;
  path: string;
  name: string;
  kind: LibraryKind;
  courses: number;
  materials: number;
  tasks: number;
  external: number;
  mounts: number;
  missing: number;
  createdAt?: string;
}
export interface BackupResult {
  id: string;
  name: string;
  path?: string;
  error?: string;
  external?: number;
  mounts?: number;
  missing?: number;
}
export interface Snapshot {
  root: string;
  /** Initial page hint on opening a workspace. Never persisted in library.json. */
  openedAs?: LibraryKind;
  /** Transient identity/order for IPC observations; never stored in library.json. */
  workspaceID: string;
  sequence: number;
  state: LibraryState;
  revision: string;
  warnings: string[];
  canUndoTimetable?: boolean;
  canUndoPlan?: boolean;
}
export interface WorkspaceGuard {
  root: string;
  revision: string;
}
export interface ImportResult {
  imported: number;
  skipped: number;
  errors: string[];
}
export interface MaterialPreview {
  url: string;
  mime: string;
  name: string;
  markdown?: string;
}
export interface Settings {
  ai: {
    baseURL: string;
    model: string;
    reasoningDisabled: boolean;
    hasKey: boolean;
    hasStoredKey?: boolean;
    needsUnlock?: boolean;
    keyWarning?: string;
  };
  mcp: { enabled: boolean; port: number; token?: string; running?: boolean };
  theme: string;
}
export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'tool';
  content: string;
  createdAt: number;
  toolName?: string;
}
export interface ChatEvent {
  type: 'delta' | 'done' | 'error' | 'confirmation';
  text?: string;
  requestID?: string;
  toolName?: string;
  arguments?: unknown;
}
export interface WebsiteResult {
  adapterID?: string;
  proposalID?: string;
  url: string;
  title: string;
  data: unknown;
}
export interface HomeworkEntry {
  name: string;
  relativePath: string;
  isDirectory: boolean;
  size: number;
  modifiedAt: number;
}
export interface HomeworkListing {
  courseID?: string;
  relative: string;
  root: string;
  mounted: boolean;
  entries: HomeworkEntry[];
}
export type { AppUpdate, DataUpgradeStatus } from './update.ts';
export interface AppInfo {
  name: string;
  version: string;
  commit: string;
  builtAt: string;
  executable: string;
  packaged: boolean;
}
export interface DesktopAPI {
  reminderStatus(): Promise<ReminderStatus>;
  saveReminders(settings: ReminderSettings, guard: WorkspaceGuard): Promise<Snapshot>;
  testReminder(): Promise<void>;
  testReminderPython(rule: ReminderRule, guard: WorkspaceGuard): Promise<ReminderPythonResult>;
  openNotificationSettings(): Promise<void>;
  copyWeekImage(rect: {
    x: number;
    y: number;
    width: number;
    height: number;
  }): Promise<{ width: number; height: number }>;
  scheduleLaunchedAt(): Promise<number>;
  onScrollPhase(callback: (phase: 'begin' | 'end') => void): () => void;
  onScrollContact(callback: (sample: NativeScrollSample) => void): () => void;
  chooseCursorAvatar(guard: WorkspaceGuard): Promise<string | null>;
  appInfo(): Promise<AppInfo>;
  checkAppUpdate(): Promise<AppUpdate>;
  downloadAppUpdate(): Promise<{ backupPath: string; fileName: string } | null>;
  dataUpgradeStatus(): Promise<DataUpgradeStatus | undefined>;
  revealUpgradeBackup(): Promise<void>;
  websiteLoginStatus(): Promise<LoginStatus>;
  rememberWebsiteLogin(enabled: boolean): Promise<LoginStatus>;
  retryWebsiteLogin(): Promise<LoginStatus>;
  onWebsiteLogin(callback: (status: LoginStatus) => void): () => void;
  saveAppearance(input: AppearancePatch, guard: WorkspaceGuard): Promise<Snapshot>;
  saveToolbarSettings(actions: string[], guard: WorkspaceGuard): Promise<Snapshot>;
  listMaterialVersions(
    materialID: string,
  ): Promise<MaterialVersions & { revision: string; proposalID: string }>;
  restoreMaterialVersion(
    currentID: string,
    versionID: string,
    expectedRevision: string,
    proposalID: string,
  ): Promise<{ snapshot: Snapshot; materialID: string; message: string }>;
  listHomework(courseID?: string, relative?: string): Promise<HomeworkListing>;
  createHomeworkFolder(
    courseID: string | undefined,
    relative: string,
    name: string,
  ): Promise<HomeworkEntry>;
  renameHomework(
    courseID: string | undefined,
    relativePath: string,
    name: string,
  ): Promise<HomeworkEntry>;
  importHomework(
    courseID?: string,
    relative?: string,
    directories?: boolean,
  ): Promise<ImportResult>;
  importDroppedHomework(
    files: File[],
    courseID: string | undefined,
    relative: string,
    guard: WorkspaceGuard,
  ): Promise<ImportResult>;
  copyHomeworkPaths(
    courseID: string | undefined,
    relativePaths: string[],
    guard: WorkspaceGuard,
  ): Promise<number>;
  openHomework(courseID: string | undefined, relativePath: string): Promise<void>;
  revealHomework(courseID: string | undefined, relativePath: string): Promise<void>;
  mountHomework(courseID: string, reset?: boolean): Promise<Snapshot | null>;
  copyMaterialFiles(ids: string[], guard: WorkspaceGuard): Promise<number>;
  exportMaterialZip(
    ids: string[],
    guard: WorkspaceGuard,
  ): Promise<{ exported: number; destination: string } | null>;
  exportMaterials(ids: string[]): Promise<{ exported: number; destination: string } | null>;
  snapshot(): Promise<Snapshot>;
  createCourse(input: {
    name: string;
    semester?: string;
    teacher?: string;
    colorHex?: string;
  }): Promise<Snapshot>;
  updateCourse(id: string, patch: Partial<Course>): Promise<Snapshot>;
  reorderCourse(
    id: string,
    beforeID: string | undefined,
    visibleIDs: string[],
    guard: WorkspaceGuard,
  ): Promise<Snapshot>;
  deleteCourse(id: string): Promise<Snapshot>;
  importFiles(input: {
    courseID?: string;
    folderID?: string;
    category?: string;
    copy?: boolean;
  }): Promise<ImportResult>;
  importDropped(
    files: File[],
    input: { courseID?: string; folderID?: string; category?: string; copy?: boolean },
  ): Promise<ImportResult>;
  updateMaterial(
    id: string,
    patch: Partial<Material> & { filename?: string },
    expected?: Partial<Material> & { filename?: string },
  ): Promise<Snapshot>;
  moveMaterials(ids: string[], courseID?: string, folderID?: string): Promise<Snapshot>;
  removeMaterials(ids: string[]): Promise<Snapshot>;
  createFolder(input: { name: string; courseID?: string; parentID?: string }): Promise<Snapshot>;
  updateFolder(id: string, patch: Partial<MaterialFolder>): Promise<Snapshot>;
  dissolveFolder(id: string): Promise<Snapshot>;
  openMaterial(id: string): Promise<void>;
  revealMaterial(id: string): Promise<void>;
  revealFolder(id: string): Promise<void>;
  revealLibrary(): Promise<void>;
  relinkMaterial(id: string, guard: WorkspaceGuard): Promise<Snapshot | null>;
  reorderMaterials(
    ids: string[],
    beforeID: string | undefined,
    guard: WorkspaceGuard,
  ): Promise<Snapshot>;
  quickLookMaterial(id: string, guard: WorkspaceGuard): Promise<boolean>;
  thumbnailMaterial(id: string, root: string): Promise<string | null>;
  previewMaterial(id: string): Promise<MaterialPreview>;
  sync(): Promise<Snapshot>;
  importLibrary(): Promise<Snapshot | null>;
  openLibrary(): Promise<Snapshot | null>;
  listLibraries(): Promise<LibraryEntry[]>;
  searchLibraries(workspaceID: string, scope: string, request: SearchRequest): Promise<SearchPage>;
  createLibrary(
    name: string,
    kind: LibraryKind,
    workspaceID: string,
    setup?: SemesterSetup,
  ): Promise<Snapshot>;
  switchLibrary(id: string, workspaceID: string): Promise<Snapshot>;
  updateLibrary(
    id: string,
    name: string,
    kind: LibraryKind,
    workspaceID: string,
    status?: SemesterStatus,
  ): Promise<LibraryEntry[]>;
  forgetLibrary(id: string, workspaceID: string): Promise<LibraryEntry[]>;
  backupLibrary(): Promise<string | null>;
  backupLibraries(ids: string[], workspaceID: string): Promise<BackupResult[] | null>;
  backupHistory(): Promise<Record<string, string>>;
  previewBackup(workspaceID: string): Promise<BackupPreview | null>;
  restoreLibraryCopy(
    token: string,
    name: string,
    kind: LibraryKind,
    workspaceID: string,
  ): Promise<Snapshot>;
  restoreLibrary(guard: WorkspaceGuard): Promise<Snapshot | null>;
  importTimetable(
    proposalID?: string,
  ): Promise<{ snapshot: Snapshot; summary: TimetableImportSummary } | null>;
  saveTimetableSettings(
    termID: string,
    input: TimetableSettingsInput,
    guard?: WorkspaceGuard,
  ): Promise<Snapshot>;
  deleteTimetableTerm(termID: string, guard: WorkspaceGuard): Promise<Snapshot>;
  cancelTimetableClass(
    termID: string,
    meetingID: string,
    date: number | string,
    reason?: string,
    guard?: WorkspaceGuard,
  ): Promise<Snapshot>;
  restoreTimetableClass(termID: string, cancellationID: string): Promise<Snapshot>;
  rescheduleTimetableClass(
    termID: string,
    meetingID: string,
    originalDate: number | string,
    input: TimetableRescheduleInput,
    guard?: WorkspaceGuard,
  ): Promise<Snapshot>;
  restoreTimetableMove(
    termID: string,
    rescheduleID: string,
    guard?: WorkspaceGuard,
  ): Promise<Snapshot>;
  setPlanOccurrenceTime(
    id: string,
    originalDate: SwiftDate,
    day: SwiftDate,
    range: { start: number; end: number },
    guard: WorkspaceGuard,
  ): Promise<Snapshot>;
  setTimetableMeetingMonthVisible(
    termID: string,
    meetingID: string,
    visible: boolean,
    guard?: WorkspaceGuard,
  ): Promise<Snapshot>;
  updateTimetableMeeting(
    termID: string,
    meetingID: string,
    input: TimetableMeetingInput,
    guard: WorkspaceGuard,
  ): Promise<Snapshot>;
  setTimetableMeetingColor(
    termID: string,
    meetingID: string,
    hex: string | null,
    guard: WorkspaceGuard,
  ): Promise<Snapshot>;
  deleteTimetableMeeting(
    termID: string,
    meetingID: string,
    guard: WorkspaceGuard,
  ): Promise<Snapshot>;
  undoTimetableChange(guard: WorkspaceGuard): Promise<Snapshot>;
  undoPlanChange(guard: WorkspaceGuard): Promise<Snapshot>;
  saveQuickPlanCreation(enabled: boolean, guard: WorkspaceGuard): Promise<Snapshot>;
  createQuickPlan(input: QuickPlanInput, guard: WorkspaceGuard): Promise<Snapshot>;
  savePlan(
    input: { id?: string; title: string; [key: string]: unknown },
    scope?: PlanEditScope,
    originalDate?: SwiftDate,
    expectedRevision?: string,
  ): Promise<Snapshot>;
  setPlanStatus(
    id: string,
    action: PlanStatus,
    scope?: PlanEditScope,
    originalDate?: SwiftDate,
    guard?: WorkspaceGuard,
  ): Promise<Snapshot>;
  deletePlan(id: string, scope?: PlanEditScope, originalDate?: SwiftDate): Promise<Snapshot>;
  saveTask(task: Partial<StudyTask> & { title: string }): Promise<Snapshot>;
  deleteTasks(ids: string[], guard?: WorkspaceGuard): Promise<Snapshot>;
  copyMCPConfiguration(mode?: 'http' | 'stdio'): Promise<void>;
  settings(): Promise<Settings>;
  unlockAIKey(): Promise<Settings>;
  testAIConnection(input: {
    baseURL: string;
    model: string;
    apiKey?: string;
    reasoningDisabled?: boolean;
  }): Promise<{ message: string }>;
  cancelAIConnectionTest(): Promise<void>;
  saveSettings(input: {
    baseURL?: string;
    model?: string;
    apiKey?: string;
    reasoningDisabled?: boolean;
    mcpEnabled?: boolean;
    mcpPort?: number;
    mcpRotateToken?: boolean;
    theme?: string;
  }): Promise<Settings>;
  chatHistory(): Promise<ChatMessage[]>;
  sendChat(text: string): Promise<void>;
  cancelChat(): Promise<void>;
  confirmTool(requestID: string, approved: boolean): Promise<void>;
  clearChat(): Promise<void>;
  listPlugins(): Promise<PluginView[]>;
  listPluginPages(): Promise<PluginPageChoice[]>;
  openPluginPage(request: PluginPageRequest): Promise<void>;
  updatePluginPage(
    instanceID: string,
    bounds: PluginPageBounds | null,
    appearance?: PluginPageAppearance,
  ): Promise<void>;
  focusPluginPage(instanceID: string): Promise<void>;
  closePluginPage(instanceID: string): Promise<void>;
  listPluginActions(target: PluginActionTarget): Promise<PluginActionChoice[]>;
  runPluginAction(request: PluginActionRequest): Promise<string>;
  installPlugin(): Promise<PluginView[] | null>;
  uninstallPlugin(id: string): Promise<PluginView[] | null>;
  rollbackPlugin(id: string): Promise<PluginView[] | null>;
  setPluginPolicy(id: string, policy: PluginPolicy): Promise<PluginView[]>;
  retryPlugin(id: string): Promise<PluginView[]>;
  onPluginsChanged(callback: () => void): () => void;
  listWebsiteAdapters(): Promise<WebsiteAdapterInfo[]>;
  /** Accepts registered IDs and the original teaching/timetable aliases. */
  openWebsite(url: string, adapterID: string): Promise<void>;
  inspectWebsite(adapterID: string): Promise<WebsiteResult>;
  onChanged(callback: (snapshot: Snapshot) => void): () => void;
  onChat(callback: (event: ChatEvent) => void): () => void;
  onMenu(callback: (action: string) => void): () => void;
  onOpenReminder(callback: (target: ReminderTarget) => void): () => void;
}
declare global {
  interface Window {
    teachshelf: DesktopAPI;
  }
}
