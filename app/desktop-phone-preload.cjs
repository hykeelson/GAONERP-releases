const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('gaonPhoneLogin',Object.freeze({exchange:idToken=>ipcRenderer.invoke('gaon-phone:exchange',idToken)}));
