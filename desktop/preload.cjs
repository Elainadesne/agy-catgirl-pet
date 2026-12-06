'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('petDesktop', {
  serverUrl: process.env.PET_SERVER_URL || 'http://127.0.0.1:17342',
  setIgnore: (ignore) => ipcRenderer.send('pet:set-ignore', !!ignore),
  dragStart: (dx, dy) => ipcRenderer.send('pet:drag-start', { dx: Math.round(dx || 0), dy: Math.round(dy || 0) }),
  dragDelta: (dx, dy) => ipcRenderer.send('pet:drag-delta', { dx: Math.round(dx), dy: Math.round(dy) }),
  dragEnd: () => ipcRenderer.send('pet:drag-end'),
  openContextMenu: () => ipcRenderer.send('pet:open-context-menu'),
  notifyReady: () => ipcRenderer.send('pet:ready'),
  onDesktopCommand: (cb) => {
    const handler = (_e, cmd) => cb(cmd);
    ipcRenderer.on('pet:command', handler);
    return () => ipcRenderer.removeListener('pet:command', handler);
  },
  onCursorPoint: (cb) => {
    const handler = (_e, pt) => cb(pt);
    ipcRenderer.on('pet:cursor', handler);
    return () => ipcRenderer.removeListener('pet:cursor', handler);
  },
});
