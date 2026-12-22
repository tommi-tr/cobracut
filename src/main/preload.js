'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');
const call = (ch, ...a) => ipcRenderer.invoke(ch, ...a).then((r) => { if (r?.error) throw new Error(r.error); return r?.value; });
contextBridge.exposeInMainWorld('api', {
  engine: (method, ...args) => call('engine', method, args),
  app: (method, ...args) => call('app', method, args),
  pathOf: (file) => webUtils.getPathForFile(file),
  on: (fn) => ipcRenderer.on('event', (_e, name, data) => fn(name, data)),
  platform: process.platform,
});
