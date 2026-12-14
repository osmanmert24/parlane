const { contextBridge, ipcRenderer } = require("electron");

// contextBridge: renderer'a Node.js'in tamamını değil, sadece bu iki
// fonksiyonu açar. Kanal isimleri ve payload tipleri types.ts'teki
// IpcCommands / IpcEvents'te tanımlanır — burada uydurulmaz.
contextBridge.exposeInMainWorld("api", {
  invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
  on: (channel, listener) => {
    const handler = (_event, payload) => listener(payload);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.removeListener(channel, handler);
  },
});
