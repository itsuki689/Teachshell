import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { DesktopAPI } from '../../shared/api';
const invoke = (method: string, ...args: unknown[]) =>
  ipcRenderer.invoke('teachshelf:' + method, ...args);
const subscribe = (channel: string, callback: (value: any) => void) => {
  const handler = (_event: Electron.IpcRendererEvent, value: unknown) => callback(value);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};
const api: DesktopAPI = {
  reminderStatus: () => invoke('reminderStatus'),
  saveReminders: (settings, guard) => invoke('saveReminders', settings, guard),
  testReminder: () => invoke('testReminder'),
  testReminderPython: (rule, guard) => invoke('testReminderPython', rule, guard),
  openNotificationSettings: () => invoke('openNotificationSettings'),
  appInfo: () => invoke('appInfo'),
  checkAppUpdate: () => invoke('checkAppUpdate'),
  downloadAppUpdate: () => invoke('downloadAppUpdate'),
  dataUpgradeStatus: () => invoke('dataUpgradeStatus'),
  revealUpgradeBackup: () => invoke('revealUpgradeBackup'),
  copyWeekImage: (rect) => invoke('copyWeekImage', rect),
  scheduleLaunchedAt: () => invoke('scheduleLaunchedAt'),
  onScrollPhase: (callback) => subscribe('teachshelf:scroll-phase', callback),
  onScrollContact: (callback) => subscribe('teachshelf:scroll-contact', callback),
  chooseCursorAvatar: (guard) => invoke('chooseCursorAvatar', guard),
  saveQuickPlanCreation: (enabled, guard) => invoke('saveQuickPlanCreation', enabled, guard),
  createQuickPlan: (input, guard) => invoke('createQuickPlan', input, guard),
  saveAppearance: (input, guard) => invoke('saveAppearance', input, guard),
  saveToolbarSettings: (actions, guard) => invoke('saveToolbarSettings', actions, guard),
  listMaterialVersions: (id) => invoke('listMaterialVersions', id),
  restoreMaterialVersion: (current, version, revision, proposalID) =>
    invoke('restoreMaterialVersion', current, version, revision, proposalID),
  listHomework: (cid, relative) => invoke('listHomework', cid, relative),
  createHomeworkFolder: (cid, relative, name) =>
    invoke('createHomeworkFolder', cid, relative, name),
  renameHomework: (cid, relative, name) => invoke('renameHomework', cid, relative, name),
  importHomework: (cid, relative, directories) =>
    invoke('importHomework', cid, relative, directories),
  importDroppedHomework: (files, cid, relative, guard) =>
    invoke(
      'importDroppedHomework',
      files.map((file) => webUtils.getPathForFile(file)).filter(Boolean),
      cid,
      relative,
      guard,
    ),
  copyHomeworkPaths: (cid, paths, guard) => invoke('copyHomeworkPaths', cid, paths, guard),
  openHomework: (cid, relative) => invoke('openHomework', cid, relative),
  revealHomework: (cid, relative) => invoke('revealHomework', cid, relative),
  mountHomework: (cid, reset) => invoke('mountHomework', cid, reset),
  copyMaterialFiles: (ids, guard) => invoke('copyMaterialFiles', ids, guard),
  exportMaterialZip: (ids, guard) => invoke('exportMaterialZip', ids, guard),
  exportMaterials: (ids) => invoke('exportMaterials', ids),
  snapshot: () => invoke('snapshot'),
  createCourse: (input) => invoke('createCourse', input),
  updateCourse: (id, patch) => invoke('updateCourse', id, patch),
  reorderCourse: (id, beforeID, visibleIDs, guard) =>
    invoke('reorderCourse', id, beforeID, visibleIDs, guard),
  deleteCourse: (id) => invoke('deleteCourse', id),
  importFiles: (input) => invoke('importFiles', input),
  importDropped: (files, input) =>
    invoke(
      'importDropped',
      files.map((file) => webUtils.getPathForFile(file)).filter(Boolean),
      input,
    ),
  updateMaterial: (id, patch, expected) => invoke('updateMaterial', id, patch, expected),
  moveMaterials: (ids, courseID, folderID) => invoke('moveMaterials', ids, courseID, folderID),
  removeMaterials: (ids) => invoke('removeMaterials', ids),
  createFolder: (input) => invoke('createFolder', input),
  updateFolder: (id, patch) => invoke('updateFolder', id, patch),
  dissolveFolder: (id) => invoke('dissolveFolder', id),
  openMaterial: (id) => invoke('openMaterial', id),
  revealMaterial: (id) => invoke('revealMaterial', id),
  revealFolder: (id) => invoke('revealFolder', id),
  revealLibrary: () => invoke('revealLibrary'),
  relinkMaterial: (id, guard) => invoke('relinkMaterial', id, guard),
  reorderMaterials: (ids, beforeID, guard) => invoke('reorderMaterials', ids, beforeID, guard),
  previewMaterial: (id) => invoke('previewMaterial', id),
  quickLookMaterial: (id, guard) => invoke('quickLookMaterial', id, guard),
  thumbnailMaterial: (id, root) => invoke('thumbnailMaterial', id, root),
  sync: () => invoke('sync'),
  importLibrary: () => invoke('importLibrary'),
  openLibrary: () => invoke('openLibrary'),
  listLibraries: () => invoke('listLibraries'),
  searchLibraries: (workspace, scope, request) =>
    invoke('searchLibraries', workspace, scope, request),
  createLibrary: (name, kind, workspace, setup) =>
    invoke('createLibrary', name, kind, workspace, setup),
  switchLibrary: (id, workspace) => invoke('switchLibrary', id, workspace),
  updateLibrary: (id, name, kind, workspace, status) =>
    invoke('updateLibrary', id, name, kind, workspace, status),
  forgetLibrary: (id, workspace) => invoke('forgetLibrary', id, workspace),
  backupLibrary: () => invoke('backupLibrary'),
  backupLibraries: (ids, workspace) => invoke('backupLibraries', ids, workspace),
  backupHistory: () => invoke('backupHistory'),
  previewBackup: (workspace) => invoke('previewBackup', workspace),
  restoreLibraryCopy: (token, name, kind, workspace) =>
    invoke('restoreLibraryCopy', token, name, kind, workspace),
  restoreLibrary: (guard) => invoke('restoreLibrary', guard),
  importTimetable: (proposalID) => invoke('importTimetable', proposalID),
  saveTimetableSettings: (id, input, guard) => invoke('saveTimetableSettings', id, input, guard),
  deleteTimetableTerm: (id, guard) => invoke('deleteTimetableTerm', id, guard),
  cancelTimetableClass: (id, mid, date, reason, guard) =>
    invoke('cancelTimetableClass', id, mid, date, reason, guard),
  restoreTimetableClass: (id, cid) => invoke('restoreTimetableClass', id, cid),
  rescheduleTimetableClass: (id, mid, date, input, guard) =>
    invoke('rescheduleTimetableClass', id, mid, date, input, guard),
  restoreTimetableMove: (id, rid, guard) => invoke('restoreTimetableMove', id, rid, guard),
  setPlanOccurrenceTime: (id, original, day, range, guard) =>
    invoke('setPlanOccurrenceTime', id, original, day, range, guard),
  setTimetableMeetingMonthVisible: (id, mid, visible, guard) =>
    invoke('setTimetableMeetingMonthVisible', id, mid, visible, guard),
  updateTimetableMeeting: (id, mid, input, guard) =>
    invoke('updateTimetableMeeting', id, mid, input, guard),
  setTimetableMeetingColor: (id, mid, hex, guard) =>
    invoke('setTimetableMeetingColor', id, mid, hex, guard),
  deleteTimetableMeeting: (id, mid, guard) => invoke('deleteTimetableMeeting', id, mid, guard),
  undoTimetableChange: (guard) => invoke('undoTimetableChange', guard),
  undoPlanChange: (guard) => invoke('undoPlanChange', guard),
  savePlan: (input, scope, originalDate, expectedRevision) =>
    invoke('savePlan', input, scope, originalDate, expectedRevision),
  setPlanStatus: (id, action, scope, date, guard) =>
    invoke('setPlanStatus', id, action, scope, date, guard),
  deletePlan: (id, scope, date) => invoke('deletePlan', id, scope, date),
  saveTask: (task) => invoke('saveTask', task),
  deleteTasks: (ids, guard) => invoke('deleteTasks', ids, guard),
  copyMCPConfiguration: (mode) => invoke('copyMCPConfiguration', mode),
  unlockAIKey: () => invoke('unlockAIKey'),
  testAIConnection: (input) => invoke('testAIConnection', input),
  cancelAIConnectionTest: () => invoke('cancelAIConnectionTest'),
  settings: () => invoke('settings'),
  saveSettings: (input) => invoke('saveSettings', input),
  chatHistory: () => invoke('chatHistory'),
  sendChat: (text) => invoke('sendChat', text),
  cancelChat: () => invoke('cancelChat'),
  confirmTool: (id, approved) => invoke('confirmTool', id, approved),
  clearChat: () => invoke('clearChat'),
  listPlugins: () => invoke('listPlugins'),
  listPluginPages: () => invoke('listPluginPages'),
  openPluginPage: (request) => invoke('openPluginPage', request),
  updatePluginPage: (instanceID, bounds, appearance) =>
    invoke('updatePluginPage', instanceID, bounds, appearance),
  focusPluginPage: (instanceID) => invoke('focusPluginPage', instanceID),
  closePluginPage: (instanceID) => invoke('closePluginPage', instanceID),
  listPluginActions: (target) => invoke('listPluginActions', target),
  runPluginAction: (request) => invoke('runPluginAction', request),
  installPlugin: () => invoke('installPlugin'),
  uninstallPlugin: (id) => invoke('uninstallPlugin', id),
  rollbackPlugin: (id) => invoke('rollbackPlugin', id),
  setPluginPolicy: (id, policy) => invoke('setPluginPolicy', id, policy),
  retryPlugin: (id) => invoke('retryPlugin', id),
  onPluginsChanged: (callback) => subscribe('teachshelf:plugins-changed', callback),
  listWebsiteAdapters: () => invoke('listWebsiteAdapters'),
  openWebsite: (url, adapterID) => invoke('openWebsite', url, adapterID),
  inspectWebsite: (adapterID) => invoke('inspectWebsite', adapterID),
  onChanged: (callback) => subscribe('teachshelf:changed', callback),
  websiteLoginStatus: () => invoke('websiteLoginStatus'),
  rememberWebsiteLogin: (enabled) => invoke('rememberWebsiteLogin', enabled),
  retryWebsiteLogin: () => invoke('retryWebsiteLogin'),
  onWebsiteLogin: (callback) => subscribe('teachshelf:website-login', callback),
  onChat: (callback) => subscribe('teachshelf:chat', callback),
  onMenu: (callback) => subscribe('teachshelf:menu', callback),
  onOpenReminder: (callback) => subscribe('teachshelf:open-reminder', callback),
};
contextBridge.exposeInMainWorld('teachshelf', api);
