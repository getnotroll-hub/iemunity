import { contextBridge, ipcRenderer } from 'electron'

// Pendengar hanya satu kali setiap saluran; mengembalikan fungsi nyahdaftar supaya React tak menumpuk pendengar
const listen = (channel, cb) => {
  const h = (_e, data) => cb(data)
  ipcRenderer.on(channel, h)
  return () => ipcRenderer.removeListener(channel, h)
}

contextBridge.exposeInMainWorld('api', {
  dbIndex: () => ipcRenderer.invoke('db-index'),
  dbMeasurements: (name, rig, source) => ipcRenderer.invoke('db-measurements', name, rig, source),
  dbTargets: () => ipcRenderer.invoke('db-targets'),
  dbRefresh: () => ipcRenderer.invoke('db-refresh'),
  dbClearMeasurementCache: () => ipcRenderer.invoke('db-clear-measurement-cache'),
  dbCacheInfo: () => ipcRenderer.invoke('db-cache-info'),
  dbStatus: () => ipcRenderer.invoke('db-status'),
  importFile: () => ipcRenderer.invoke('import-file'),
  importUrl: (url) => ipcRenderer.invoke('import-url', url),
  savePreset: (data) => ipcRenderer.invoke('save-preset', data),
  loadPreset: () => ipcRenderer.invoke('load-preset'),
  saveText: (defaultName, data) => ipcRenderer.invoke('save-text', defaultName, data),
  saveFiles: (folderName, files) => ipcRenderer.invoke('save-files', folderName, files),
  saveBinary: (defaultName, bytes) => ipcRenderer.invoke('save-binary', defaultName, bytes),
  squigSitesList: () => ipcRenderer.invoke('squig-sites-list'),
  squigSiteAdd: (url) => ipcRenderer.invoke('squig-site-add', url),
  squigSiteRemove: (name) => ipcRenderer.invoke('squig-site-remove', name),
  importSquig: (url) => ipcRenderer.invoke('import-squig', url),
  apoDetect: () => ipcRenderer.invoke('apo-detect'),
  apoApply: (text) => ipcRenderer.invoke('apo-apply', text),
  apoDisable: () => ipcRenderer.invoke('apo-disable'),
  savePdf: (png, name, landscape) => ipcRenderer.invoke('save-pdf', png, name, landscape),
  openAudioFile: () => ipcRenderer.invoke('open-audio-file'),
  updateCheck: () => ipcRenderer.invoke('update-check'),
  updateDownload: () => ipcRenderer.invoke('update-download'),
  updateInstall: () => ipcRenderer.invoke('update-install'),
  onUpdateProgress: (cb) => listen('update-progress', cb),
  deviceBackupSave: (name, text) => ipcRenderer.invoke('device-backup-save', name, text),
  deviceBackupList: () => ipcRenderer.invoke('device-backup-list'),
  deviceBackupRead: (file) => ipcRenderer.invoke('device-backup-read', file),
  deviceBackupFolder: () => ipcRenderer.invoke('device-backup-folder'),
  appInfo: () => ipcRenderer.invoke('app-info'),
  openReleases: () => ipcRenderer.invoke('open-releases'),
  settingsGet: () => ipcRenderer.invoke('settings-get'),
  settingsSet: (patch) => ipcRenderer.invoke('settings-set', patch),
  trayState: (state) => ipcRenderer.invoke('tray-state', state),
  onTrayAction: (cb) => listen('tray-action', cb)
})
