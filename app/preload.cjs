const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('desktop', {
  info: () => ipcRenderer.invoke('info'),
  openWeb: (url) => ipcRenderer.invoke('open-web', url),
  openData: () => ipcRenderer.invoke('open-data'),
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  pickMpv: () => ipcRenderer.invoke('pick-mpv'),
  playMpv: (video) => ipcRenderer.invoke('play-mpv', video),
  onMpv: (fn) => {
    const listener = (_e, state) => fn(state)
    ipcRenderer.on('mpv', listener)
    return () => ipcRenderer.off('mpv', listener)
  },
})
