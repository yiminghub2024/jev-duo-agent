const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('jev', {
  call,
  onChatEvent(listener) {
    const wrapped = (_event, data) => listener(data);
    ipcRenderer.on('chat:event', wrapped);
    return () => ipcRenderer.removeListener('chat:event', wrapped);
  },
  onUpdate(listener) {
    const wrapped = (_event, data) => listener(data);
    ipcRenderer.on('update:status', wrapped);
    return () => ipcRenderer.removeListener('update:status', wrapped);
  },
  // Dropped files carry a path only through webUtils under context isolation.
  pathForFile: (file) => webUtils.getPathForFile(file),
  platform: process.platform,
});
