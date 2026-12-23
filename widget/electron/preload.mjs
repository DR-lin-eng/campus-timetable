import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('widget', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  loadSchedule: (query) => ipcRenderer.invoke('schedule:fetch', query),
  hideWindow: () => ipcRenderer.send('window:hide')
});
