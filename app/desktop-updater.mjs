// 윈도우 설치본 자동 업데이트 (2026-10-27 사용자 요청).
// 업데이트 파일은 공개 저장소 hykeelson/GAONERP-releases 의 GitHub Releases 에서만 받는다(주소는 설치본의 app-update.yml 에 고정).
// 맥은 애플 서명·공증이 준비되면 켠다. 개발 실행에서는 동작하지 않는다.
import {createRequire} from 'node:module';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';

export const updateFeed=Object.freeze({provider:'github',owner:'hykeelson',repo:'GAONERP-releases'});
export const UPDATE_FIRST_CHECK_MS=10_000;
export const UPDATE_INTERVAL_MS=4*60*60*1000;
// 지난번에 받아 둔 새 버전은 프로그램을 켜자마자 설치한다. 이 시간이 지나면 일을 시작했을 수 있어서 전처럼 묻는다.
export const UPDATE_AT_START_MS=30_000,UPDATE_RETRY_MS=5_000,UPDATE_OFFLINE_MS=5*60_000;
export const updateSetupURL='https://github.com/hykeelson/GAONERP-releases/releases/latest/download/GAON-ERP-Setup-x64.exe';

export function updaterEnabled({isPackaged,platform,env={}}){
 return !!isPackaged&&platform==='win32'&&env.GAON_DISABLE_UPDATES!=='1';
}

function loadUpdater(){return createRequire(import.meta.url)('electron-updater').autoUpdater;}

// 받아 둔 버전(ready)과 설치를 시작한 버전(tried)을 적어 둔다. 프로그램을 껐다 켜도 남아야 설치가 됐는지 안다.
export function createUpdateMemory(file,{read=readFileSync,write=writeFileSync}={}){
 return {
  read(){try{const v=JSON.parse(read(file,'utf8'));return v&&typeof v==='object'&&!Array.isArray(v)?v:{};}catch{return {};}},
  write(value){try{write(file,JSON.stringify(value));return true;}catch{return false;}}
 };
}

// 「컴퓨터 켤 때 자동 실행」을 처음 한 번 켠다. 옛 폴더의 프로그램(압축을 풀어 쓰던 것)이 자동 실행되던 PC는 업데이트해도 다음 날 옛 버전이 다시 켜지므로, 설치본이 켜지면 그 자리를 넘겨받는다.
// 사람이 지운 자동 실행은 다시 넣지 않고, 작업 관리자에서 꺼 둔 것은 꺼 둔 채로 넘겨받는다.
// Electron 의 getLoginItemSettings 는 지금 켠 프로그램의 항목만 알려 줘서 옛 폴더 항목을 볼 수 없다. 그래서 윈도우 등록 정보를 묻는다(query: 값이 있으면 글, 없으면 '', 묻지 못하면 null).
const RUN_KEY='HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run',APPROVED_KEY='HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run';
export async function registerStartup({app,name,execPath,installed,read,write,query}){
 const seen=await read();
 if(seen===null){app.setLoginItemSettings({openAtLogin:true});await write(execPath);return;}
 if(!installed||seen.trim()===execPath)return;
 const run=await query(RUN_KEY,name);if(run===null)return;
 if(run){const approved=await query(APPROVED_KEY,name);if(approved===null)return;app.setLoginItemSettings({openAtLogin:true,enabled:!/REG_BINARY\s+[0-9a-f][13579bdf]/i.test(approved)});}
 await write(execPath);
}
const older=(a,b)=>{const at=v=>String(v).split(/[.-]/).map(n=>Number(n)||0),[x,y]=[at(a),at(b)];for(let i=0;i<3;i++)if((x[i]||0)!==(y[i]||0))return (x[i]||0)<(y[i]||0);return false;};

export function startDesktopUpdater({app,dialog,getWindow,platform=process.platform,env=process.env,updater,load=loadUpdater,timers=globalThis,log=console,memory,now=()=>performance.now(),exists=existsSync,notify=()=>{},openURL=async()=>{}}={}){
 const off={enabled:false,stop(){},check:async()=>null};
 if(!updaterEnabled({isPackaged:app?.isPackaged,platform,env}))return off;
 // 2026-12-25: 설치 없이 쓰는 묶음(desktop-win-build.mjs)에는 업데이트 모듈이 없다. 그때도 앱은 열리고 업데이트만 끈다.
 let autoUpdater=updater;
 if(!autoUpdater)try{autoUpdater=load();}catch(error){if(error?.code!=='MODULE_NOT_FOUND')throw error;log.warn?.('GAON 자동 업데이트를 쓸 수 없는 묶음입니다.');return off;}
 autoUpdater.autoDownload=true;
 autoUpdater.autoInstallOnAppQuit=true;
 autoUpdater.allowPrerelease=false;
 autoUpdater.allowDowngrade=false;
 autoUpdater.logger=null;
 let downloaded='',file='',blocked='',stopped=false,asking=false,manual=false,installing=false;
 const startedAt=now(),store=memory||createUpdateMemory(path.join(app.getPath('userData'),'desktop-update.json')),version=app.getVersion?.()||'';
 let past=store.read();
 const remember=value=>{past=value;return store.write(value);};
 // 받아 둔 버전이나 그보다 새 버전으로 켜졌으면 끝난 일이다.
 if(version&&past.ready&&!older(version,past.ready))remember({});
 function show(options){
  const window=getWindow?.();
  // 창을 닫아 두고 쓰는 중이면 안내가 숨은 창에 붙어 보이지 않을 수 있어서 따로 띄운다.
  return window&&!window.isDestroyed?.()&&window.isVisible?.()!==false?dialog.showMessageBox(window,options):dialog.showMessageBox(options);
 }
 // 2026-12-28 설치 창 없이 바로 바꾸고 다시 연다. 전에는 「다음 · 설치 · 마침」을 더 눌러야 했고, 도중에 닫으면 말없이 옛 버전이 남았다.
 // 설치를 시작했다고 적지 못하면(원래대로 돌아갈 근거가 없으면) false. 저절로 하는 설치는 그때 하지 않는다. 켤 때마다 꺼지는 일을 막는다.
 function install({byItself=false}={}){
  const before=past,noted=remember({ready:downloaded,tried:downloaded});
  if(byItself&&!noted){past=before;return false;}
  installing=true;
  timers.setTimeout(()=>{
   if(stopped)return;
   const failed=()=>{if(stopped)return;installing=false;blocked=downloaded;downloaded='';installFailed().catch(()=>{});};
   // 받아 둔 파일이 없으면 프로그램만 꺼지고 다시 열리지 않는다. 끄기 전에 본다.
   if(file&&!exists(file))return failed();
   autoUpdater.quitAndInstall(true,true);
   timers.setTimeout(failed,15_000);
  },byItself?1_500:0);// 저절로 할 때는 알림이 보일 틈을 준다.
  return true;
 }
 async function installFailed(){
  remember({...past,told:true});
  const {response}=await show({type:'warning',title:'GAON ERP 업데이트',message:'새 버전을 설치하지 못했어요.',detail:'지금 버전으로 계속 쓸 수 있어요. 설치 파일을 새로 받아 한 번 실행하면 새 버전으로 바뀝니다. 백신 프로그램이 막으면 이 파일을 허용해 주세요.',buttons:['설치 파일 받기','나중에'],defaultId:0,cancelId:1,noLink:true});
  if(response===0)await openURL(updateSetupURL);
 }
 const check=()=>stopped?Promise.resolve(null):Promise.resolve().then(()=>autoUpdater.checkForUpdates()).catch(error=>{log.warn?.('GAON 업데이트 확인 실패:',error?.message||error);return null;});
 async function offerRestart(){
  if(!downloaded||asking||stopped||installing)return;
  asking=true;
  try{
   const {response}=await show({type:'info',title:'GAON ERP 업데이트',message:`새 버전이 준비됐어요 (${downloaded}).`,detail:past.tried===downloaded?'지난번에는 설치하지 못했어요. 열어 둔 작업을 저장한 뒤 다시 시작하면 한 번 더 해 봅니다.':'열어 둔 작업을 저장한 뒤 다시 시작하세요. 「나중에」를 누르면 다음에 프로그램을 켤 때 저절로 설치돼요.',buttons:['지금 다시 시작','나중에'],defaultId:0,cancelId:1,noLink:true});
   if(response===0&&!stopped)install();
  }finally{asking=false;}
 }
 autoUpdater.on('error',error=>log.warn?.('GAON 업데이트 오류:',error?.message||error));
 autoUpdater.on('update-downloaded',async info=>{
  if(stopped||!info?.version||downloaded===info.version)return;
  downloaded=info.version;file=info.downloadedFile||'';
  // 2026-12-28 지난번에 받아 두고 설치하지 않은 버전이면 묻지 않고 바로 설치한다. 「나중에」를 누르거나 안내를 그냥 두고 윈도우를 끄면 종료 신호가 오지 않아,
  // 날마다 다시 물을 뿐 옛 버전에 머물렀다. 한 번 해 보고 안 된 버전은 저절로 다시 하지 않는다.
  if(!manual&&past.ready===downloaded&&past.tried!==downloaded&&now()-startedAt<UPDATE_AT_START_MS&&install({byItself:true})){
   notify('새 버전을 설치하고 있어요','잠시 뒤 저절로 다시 열려요.');return;
  }
  if(past.ready!==downloaded)remember({ready:downloaded});
  // 설치하지 못했다고 방금 알린 버전을 곧바로 또 묻지 않는다.
  if(!manual&&blocked===downloaded)return;
  await offerRestart();
 });
 async function checkManually(){
  if(stopped||manual||installing)return;
  manual=true;
  try{
   if(downloaded)return await offerRestart();
   const result=await check();
   if(stopped||downloaded)return;
   if(!result)throw Error('check failed');
   if(result.downloadPromise){
    await result.downloadPromise;
   }else if(result.isUpdateAvailable===false){
    await show({type:'info',title:'GAON ERP 업데이트',message:`현재 버전 ${app.getVersion()}이 최신입니다.`});
   }else throw Error('missing update status');
  }catch{
   if(!stopped)await show({type:'warning',title:'GAON ERP 업데이트',message:'업데이트를 완료하지 못했습니다.',detail:'인터넷 연결을 확인하고 도움말 → 업데이트 확인을 다시 눌러 주세요.'});
  }finally{manual=false;}
 }
 // 받아 둔 버전이 있으면 바로 확인한다. 윈도우를 켠 직후에는 인터넷이 늦게 붙을 수 있어, 확인이 될 때까지 처음에는 5초마다 그 뒤에는 5분마다 다시 해 본다.
 const waiting=past.ready&&past.tried!==past.ready;
 let first;
 const early=async()=>{if(await check()===null&&!stopped&&!downloaded)first=timers.setTimeout(early,waiting&&now()-startedAt+UPDATE_RETRY_MS<UPDATE_AT_START_MS?UPDATE_RETRY_MS:UPDATE_OFFLINE_MS);};
 first=timers.setTimeout(early,waiting?0:UPDATE_FIRST_CHECK_MS);
 const every=timers.setInterval(check,UPDATE_INTERVAL_MS);
 // 설치를 시작했는데 아직 옛 버전이면 백신이나 권한 때문에 막힌 것이다. 전에는 아무 말 없이 옛 버전이 남았다. 그 버전에 한 번만 알린다. 창이 먼저 열리고 나서 알린다.
 if(past.tried&&!past.told){blocked=past.tried;timers.setTimeout(()=>{if(stopped||installing)return;installFailed().catch(()=>{});},5_000);}
 return {enabled:true,check,checkManually,stop(){stopped=true;timers.clearTimeout(first);timers.clearInterval(every);}};
}
