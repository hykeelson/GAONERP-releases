import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {startDesktopUpdater as start,registerStartup,createUpdateMemory,updaterEnabled,updateFeed,updateSetupURL,UPDATE_AT_START_MS,UPDATE_FIRST_CHECK_MS,UPDATE_INTERVAL_MS,UPDATE_RETRY_MS,UPDATE_OFFLINE_MS} from '../desktop-updater.mjs';

function fakeUpdater(){
 const handlers={},calls={check:0,install:[]};
 return {calls,handlers,on(name,fn){handlers[name]=fn;},checkForUpdates(){calls.check++;return Promise.resolve({});},quitAndInstall(...args){calls.install.push(args);}};
}
function fakeTimers(){
 const queue=[];
 return {queue,setTimeout(fn,ms){queue.push({fn,ms,kind:'timeout'});return queue.length;},setInterval(fn,ms){queue.push({fn,ms,kind:'interval'});return queue.length;},clearTimeout(){},clearInterval(){}};
}
const quiet={warn(){}};
const fakeMemory=(value={})=>({value,read(){return this.value;},write(next){this.value=next;return true;}});
const startDesktopUpdater=options=>start({memory:fakeMemory(),...options});

test('업데이트는 윈도우 설치본에서만 켜진다',()=>{
 assert.equal(updaterEnabled({isPackaged:true,platform:'win32'}),true);
 assert.equal(updaterEnabled({isPackaged:false,platform:'win32'}),false,'개발 실행은 끔');
 assert.equal(updaterEnabled({isPackaged:true,platform:'darwin'}),false,'맥은 서명 준비 후');
 assert.equal(updaterEnabled({isPackaged:true,platform:'win32',env:{GAON_DISABLE_UPDATES:'1'}}),false,'관리자가 끌 수 있음');
 const off=startDesktopUpdater({app:{isPackaged:false},platform:'win32',updater:fakeUpdater(),timers:fakeTimers()});
 assert.equal(off.enabled,false);
});

test('시작 10초 뒤와 4시간마다 확인하고, 받은 뒤에는 한 번만 묻는다',async()=>{
 const updater=fakeUpdater(),timers=fakeTimers(),asked=[];
 const dialog={showMessageBox:async(...args)=>{asked.push(args.at(-1));return {response:0};}};
 const handle=startDesktopUpdater({app:{isPackaged:true},platform:'win32',env:{},updater,timers,dialog,getWindow:()=>null,log:quiet});
 assert.equal(handle.enabled,true);
 assert.equal(updater.autoDownload,true);assert.equal(updater.autoInstallOnAppQuit,true);assert.equal(updater.allowPrerelease,false);assert.equal(updater.allowDowngrade,false);
 assert.deepEqual(timers.queue.map(t=>[t.kind,t.ms]),[['timeout',UPDATE_FIRST_CHECK_MS],['interval',UPDATE_INTERVAL_MS]]);
 await timers.queue[0].fn();assert.equal(updater.calls.check,1);
 await updater.handlers['update-downloaded']({version:'0.3.1'});
 await updater.handlers['update-downloaded']({version:'0.3.1'});
 assert.equal(asked.length,1,'같은 버전은 다시 묻지 않음');
 assert.match(asked[0].message,/새 버전이 준비됐어요 \(0\.3\.1\)/);
 assert.deepEqual(asked[0].buttons,['지금 다시 시작','나중에']);
 timers.queue.at(-1).fn();
 assert.deepEqual(updater.calls.install,[[true,true]],'지금 다시 시작 → 설치 창 없이 바꾸고 다시 연다');
});

test('「나중에」를 고르면 바로 설치하지 않고 앱을 끌 때 바뀐다',async()=>{
 const updater=fakeUpdater(),timers=fakeTimers();
 startDesktopUpdater({app:{isPackaged:true},platform:'win32',env:{},updater,timers,dialog:{showMessageBox:async()=>({response:1})},getWindow:()=>null,log:quiet});
 await updater.handlers['update-downloaded']({version:'0.3.2'});
 assert.equal(updater.calls.install.length,0);assert.equal(updater.autoInstallOnAppQuit,true);
});

test('「나중에」를 누르고 윈도우를 끈 PC는 다음에 켤 때 묻지 않고 설치한다',async()=>{
 const memory=fakeMemory(),asked=[],told=[],dialog={showMessageBox:async(...a)=>{asked.push(a.at(-1));return {response:1};}};
 const day=(version,at=0)=>{const updater=fakeUpdater(),timers=fakeTimers();let clock=0;start({app:{isPackaged:true,getVersion:()=>version},platform:'win32',env:{},updater,timers,dialog,memory,now:()=>clock,notify:(...a)=>told.push(a),getWindow:()=>null,log:quiet});return {updater,timers,later:ms=>{clock=ms;}};};
 // 첫날: 받았다고 묻고, 「나중에」를 눌렀다. 종료 신호 없이 꺼진다.
 let d=day('0.3.26');assert.equal(d.timers.queue[0].ms,UPDATE_FIRST_CHECK_MS);
 await d.updater.handlers['update-downloaded']({version:'0.3.27'});
 assert.equal(asked.length,1);assert.deepEqual(d.updater.calls.install,[]);assert.deepEqual(memory.value,{ready:'0.3.27'});
 // 다음 날: 켜자마자 확인하고, 묻지 않고 설치한다.
 d=day('0.3.26');assert.equal(d.timers.queue[0].ms,0);d.later(3000);
 await d.updater.handlers['update-downloaded']({version:'0.3.27'});d.timers.queue.at(-1).fn();
 assert.equal(asked.length,1,'다시 묻지 않음');assert.equal(told.length,1);assert.deepEqual(d.updater.calls.install,[[true,true]]);
 assert.deepEqual(memory.value,{ready:'0.3.27',tried:'0.3.27'});
 // 새 버전으로 켜지면 적어 둔 것을 지운다.
 d=day('0.3.27');assert.deepEqual(memory.value,{});assert.equal(d.timers.queue[0].ms,UPDATE_FIRST_CHECK_MS);assert.equal(d.timers.queue.length,2);
});

test('켠 지 오래된 뒤에 내려받기가 끝나면 일하는 중일 수 있어 저절로 끄지 않고 묻는다',async()=>{
 const memory=fakeMemory({ready:'0.3.27'}),updater=fakeUpdater(),timers=fakeTimers();let clock=0,asked=0;
 start({app:{isPackaged:true,getVersion:()=>'0.3.26'},platform:'win32',env:{},updater,timers,memory,now:()=>clock,dialog:{showMessageBox:async()=>{asked++;return {response:1};}},getWindow:()=>null,log:quiet});
 clock=UPDATE_AT_START_MS;await updater.handlers['update-downloaded']({version:'0.3.27'});
 assert.equal(asked,1);assert.deepEqual(updater.calls.install,[]);
});

test('설치가 막혀 옛 버전으로 다시 켜지면 한 번만 알리고 저절로 되풀이하지 않는다',async()=>{
 const memory=fakeMemory({ready:'0.3.27',tried:'0.3.27'}),shown=[],opened=[];
 const day=()=>{const updater=fakeUpdater(),timers=fakeTimers();start({app:{isPackaged:true,getVersion:()=>'0.3.26'},platform:'win32',env:{},updater,timers,memory,now:()=>0,openURL:async url=>opened.push(url),dialog:{showMessageBox:async o=>{shown.push(o);return {response:o.buttons[0]==='설치 파일 받기'?0:1};}},getWindow:()=>null,log:quiet});return {updater,timers};};
 let d=day();assert.equal(d.timers.queue[0].ms,UPDATE_FIRST_CHECK_MS);
 await d.timers.queue[2].fn();await new Promise(r=>setImmediate(r));
 assert.match(shown[0].message,/설치하지 못했어요/);assert.deepEqual(opened,[updateSetupURL]);
 await d.updater.handlers['update-downloaded']({version:'0.3.27'});
 assert.deepEqual(d.updater.calls.install,[],'같은 버전을 묻지 않고 또 설치하지 않음');assert.equal(shown.length,1,'방금 알린 버전을 곧바로 또 묻지 않음');
 d=day();assert.equal(d.timers.queue.length,2,'두 번째부터는 알리지 않음');
 await d.updater.handlers['update-downloaded']({version:'0.3.27'});
 assert.match(shown[1].message,/새 버전이 준비됐어요/);assert.match(shown[1].detail,/지난번에는 설치하지 못했어요/);assert.doesNotMatch(shown[1].detail,/저절로 설치/);assert.deepEqual(d.updater.calls.install,[]);
 // 그다음 버전이 나오면 처음부터 다시 한다.
 await d.updater.handlers['update-downloaded']({version:'0.3.28'});assert.deepEqual(memory.value,{ready:'0.3.28'});
});

test('받아 둔 파일이 지워졌으면 프로그램을 끄지 않고 알린다',async()=>{
 for(const here of [false,true]){
  const updater=fakeUpdater(),timers=fakeTimers(),shown=[];
  start({app:{isPackaged:true,getVersion:()=>'0.3.26'},platform:'win32',env:{},updater,timers,memory:fakeMemory(),now:()=>0,exists:()=>here,dialog:{showMessageBox:async o=>{shown.push(o.message);return {response:o.buttons?.[0]==='지금 다시 시작'?0:1};}},getWindow:()=>null,log:quiet});
  await updater.handlers['update-downloaded']({version:'0.3.27',downloadedFile:'C:/x/GAON-ERP-Setup-x64.exe'});timers.queue.at(-1).fn();await new Promise(r=>setImmediate(r));
  assert.deepEqual(updater.calls.install,here?[[true,true]]:[]);assert.equal(shown.some(m=>/설치하지 못했어요/.test(m)),!here);
 }
});

test('받아 둔 파일이 없어져 설치가 시작되지 않으면 알리고 다시 누를 수 있다',async()=>{
 const updater=fakeUpdater(),timers=fakeTimers(),shown=[];
 const handle=start({app:{isPackaged:true,getVersion:()=>'0.3.26'},platform:'win32',env:{},updater,timers,memory:fakeMemory(),now:()=>0,dialog:{showMessageBox:async o=>{shown.push(o.message);return {response:o.buttons?.[0]==='지금 다시 시작'?0:1};}},getWindow:()=>null,log:quiet});
 await updater.handlers['update-downloaded']({version:'0.3.27'});timers.queue.at(-1).fn();timers.queue.at(-1).fn();await new Promise(r=>setImmediate(r));
 assert.match(shown.at(-1),/설치하지 못했어요/);
 updater.checkForUpdates=async()=>({isUpdateAvailable:true,downloadPromise:Promise.resolve().then(()=>updater.handlers['update-downloaded']({version:'0.3.27'}))});
 await handle.checkManually();assert.match(shown.at(-1),/새 버전이 준비됐어요/);
});

test('자동 실행이 옛 폴더의 프로그램을 가리키면 설치본이 넘겨받고, 사람이 지우거나 끈 것은 그대로 둔다',async()=>{
 const name='studio.keelson.gaon.erp',execPath='C:\\Users\\a\\AppData\\Local\\Programs\\GAON ERP\\GAON ERP.exe';
 const run=async({seen=null,installed=true,entry='',approved=''})=>{const set=[],asked=[];let marker=seen;
  await registerStartup({app:{setLoginItemSettings:v=>set.push(v)},name,execPath,installed,read:async()=>marker,write:async v=>{marker=v;},query:async(key,value)=>{assert.equal(value,name);asked.push(key.split('\\').at(-2));return key.includes('StartupApproved')?approved:entry;}});
  return {set,marker,asked};};
 const old='    '+name+'    REG_SZ    "C:\\Users\\a\\Downloads\\GAON-ERP\\GAON ERP.exe"',on='    REG_BINARY    020000000000000000000000',off='    REG_BINARY    0300000012AB34CD56EF7801';
 assert.deepEqual(await run({}),{set:[{openAtLogin:true}],marker:execPath,asked:[]},'처음 한 번은 켠다');
 for(const approved of ['',on])assert.deepEqual((await run({seen:'2026-10-28T01:00:00.000Z',entry:old,approved})).set,[{openAtLogin:true,enabled:true}]);
 assert.deepEqual((await run({seen:'2026-10-28T01:00:00.000Z',entry:old,approved:off})).set,[{openAtLogin:true,enabled:false}],'작업 관리자에서 꺼 둔 것은 꺼 둔 채로');
 const gone=await run({seen:'2026-10-28T01:00:00.000Z'});assert.deepEqual([gone.set,gone.marker],[[],execPath],'사람이 지운 PC에는 다시 넣지 않는다');
 const mute=await run({seen:'2026-10-28T01:00:00.000Z',entry:null});assert.deepEqual([mute.set,mute.marker],[[],'2026-10-28T01:00:00.000Z'],'묻지 못하면 다음에 다시 본다');
 const half=await run({seen:'2026-10-28T01:00:00.000Z',entry:old,approved:null});assert.deepEqual([half.set,half.marker],[[],'2026-10-28T01:00:00.000Z'],'꺼 두었는지 모르면 켜지 않는다');
 assert.deepEqual((await run({seen:execPath,entry:old})).asked,[],'이미 넘겨받았으면 다시 묻지 않는다');
 assert.deepEqual((await run({seen:'2026-10-28T01:00:00.000Z',installed:false,entry:old})).set,[],'압축을 풀어 쓰는 판은 넘겨받지 않는다');
});

test('윈도우를 켠 직후 인터넷이 늦게 붙어도 그 자리에서 다시 확인해 설치한다',async()=>{
 const memory=fakeMemory({ready:'0.3.27'}),updater=fakeUpdater(),timers=fakeTimers();let clock=0,asked=0,online=false;
 updater.checkForUpdates=async()=>{updater.calls.check=(updater.calls.check||0)+1;if(!online)throw Error('net::ERR_INTERNET_DISCONNECTED');await updater.handlers['update-downloaded']({version:'0.3.27'});return {isUpdateAvailable:true};};
 start({app:{isPackaged:true,getVersion:()=>'0.3.26'},platform:'win32',env:{},updater,timers,memory,now:()=>clock,dialog:{showMessageBox:async()=>{asked++;return {response:1};}},getWindow:()=>null,log:quiet});
 await timers.queue[0].fn();assert.equal(timers.queue.at(-1).ms,UPDATE_RETRY_MS);
 clock=UPDATE_RETRY_MS;online=true;await timers.queue.at(-1).fn();timers.queue.at(-1).fn();
 assert.deepEqual(updater.calls.install,[[true,true]]);assert.equal(asked,0);
 // 끝내 붙지 않으면 정한 시간 안에서만 되풀이한다.
 const off=fakeUpdater(),late=fakeTimers();clock=0;off.checkForUpdates=async()=>{throw Error('offline');};
 start({app:{isPackaged:true,getVersion:()=>'0.3.26'},platform:'win32',env:{},updater:off,timers:late,memory:fakeMemory({ready:'0.3.27'}),now:()=>clock,dialog:{},getWindow:()=>null,log:quiet});
 await late.queue[0].fn();for(let i=0;i<20;i++){const next=late.queue.at(-1);if(next.ms!==UPDATE_RETRY_MS||next.done)break;next.done=true;clock+=next.ms;await next.fn();}
 assert.ok(clock<UPDATE_AT_START_MS);assert.ok(late.queue.filter(q=>q.ms===UPDATE_RETRY_MS).length<=6);
 // 그 뒤에는 5분마다 확인하고, 확인이 되면 멈춘다. 처음 받는 PC도 같다.
 assert.equal(late.queue.at(-1).ms,UPDATE_OFFLINE_MS);
 const fresh=fakeUpdater(),mine=fakeTimers();let on=false;fresh.checkForUpdates=async()=>{if(!on)throw Error('offline');return {isUpdateAvailable:false};};
 start({app:{isPackaged:true,getVersion:()=>'0.3.26'},platform:'win32',env:{},updater:fresh,timers:mine,memory:fakeMemory(),now:()=>12_000,dialog:{},getWindow:()=>null,log:quiet});
 await mine.queue[0].fn();assert.equal(mine.queue.at(-1).ms,UPDATE_OFFLINE_MS);on=true;const before=mine.queue.length;await mine.queue.at(-1).fn();assert.equal(mine.queue.length,before);
});

test('설치를 시작했다고 적지 못하는 PC에서는 저절로 설치하지 않고 묻는다',async()=>{
 const updater=fakeUpdater(),timers=fakeTimers(),memory={read:()=>({ready:'0.3.27'}),write:()=>false},shown=[];
 start({app:{isPackaged:true,getVersion:()=>'0.3.26'},platform:'win32',env:{},updater,timers,memory,now:()=>0,dialog:{showMessageBox:async o=>{shown.push(o);return {response:1};}},getWindow:()=>null,log:quiet});
 await updater.handlers['update-downloaded']({version:'0.3.27'});
 assert.deepEqual(updater.calls.install,[]);assert.match(shown[0].message,/새 버전이 준비됐어요/);assert.doesNotMatch(shown[0].detail,/지난번에는/);
});

test('막혔던 버전보다 새 버전을 직접 설치했으면 설치하지 못했다고 하지 않는다',()=>{
 for(const [version,left] of [['0.3.28',{}],['0.4.0',{}],['0.3.26',{ready:'0.3.27',tried:'0.3.27'}],['0.3.9',{ready:'0.3.27',tried:'0.3.27'}]]){
  const memory=fakeMemory({ready:'0.3.27',tried:'0.3.27'}),timers=fakeTimers();
  start({app:{isPackaged:true,getVersion:()=>version},platform:'win32',env:{},updater:fakeUpdater(),timers,memory,now:()=>0,dialog:{},getWindow:()=>null,log:quiet});
  assert.deepEqual(memory.value,left,version);assert.equal(timers.queue.length,left.ready?3:2,version);
 }
});

test('닫아 둔 창에는 안내를 붙이지 않는다',async()=>{
 const updater=fakeUpdater(),where=[],window={isDestroyed:()=>false,isVisible:()=>false};
 startDesktopUpdater({app:{isPackaged:true},platform:'win32',env:{},updater,timers:fakeTimers(),dialog:{showMessageBox:async(...a)=>{where.push(a.length);return {response:1};}},getWindow:()=>window,log:quiet});
 await updater.handlers['update-downloaded']({version:'1.0.1'});window.isVisible=()=>true;await updater.handlers['update-downloaded']({version:'1.0.2'});
 assert.deepEqual(where,[1,2]);
});

test('적어 둔 파일이 없거나 깨져도 프로그램은 열린다',()=>{
 const files={},io={read:f=>{if(!(f in files))throw Error('ENOENT');return files[f];},write:(f,v)=>{files[f]=v;}},m=createUpdateMemory('u.json',io);
 assert.deepEqual(m.read(),{});m.write({ready:'1'});assert.deepEqual(m.read(),{ready:'1'});
 for(const bad of ['{','[]','null','3']){files['u.json']=bad;assert.deepEqual(m.read(),{});}
 assert.equal(createUpdateMemory('u.json',{...io,write(){throw Error('disk');}}).write({}),false);
});

test('확인 실패(인터넷 끊김 등)는 창을 띄우지 않는다',async()=>{
 const updater=fakeUpdater(),timers=fakeTimers(),warned=[];let dialogs=0;
 updater.checkForUpdates=()=>Promise.reject(Error('offline'));
 const handle=startDesktopUpdater({app:{isPackaged:true},platform:'win32',env:{},updater,timers,dialog:{showMessageBox:async()=>{dialogs++;return {response:1};}},log:{warn:(...a)=>warned.push(a)}});
 assert.equal(await handle.check(),null);updater.handlers.error(Error('net'));
 assert.equal(dialogs,0);assert.equal(warned.length,2);
});

test('업데이트 주소는 공개 릴리즈 저장소 하나로 고정되고, 업데이트 코드는 이 파일에만 있다',async()=>{
 assert.deepEqual({...updateFeed},{provider:'github',owner:'hykeelson',repo:'GAONERP-releases'});
 // 로컬 ERP 저장소는 docs/ 견본, 공개 릴리즈 저장소는 맨 위 package.json
 const root=JSON.parse(await readFile(new URL('../../package.json',import.meta.url),'utf8'));
 const pkg=root.name==='gaon-erp-windows'?root:JSON.parse(await readFile(new URL('../../docs/windows-release.package.json',import.meta.url),'utf8'));
 assert.deepEqual(pkg.build.publish,[{provider:'github',owner:'hykeelson',repo:'GAONERP-releases',releaseType:'release'}]);
 assert.equal(pkg.dependencies['electron-updater'],'6.8.11');
 for(const file of ['../desktop-client-main.mjs','../desktop-client-policy.mjs']){
  const source=await readFile(new URL(file,import.meta.url),'utf8');
  assert.doesNotMatch(source,/\b(?:autoUpdater|checkForUpdates|setFeedURL)\b/,file+' 에는 업데이트 코드를 두지 않음');
 }
 assert.doesNotMatch(await readFile(new URL('../desktop-updater.mjs',import.meta.url),'utf8'),/setFeedURL/,'설치본 밖 주소로 바꾸지 않음');
});

test('수동 확인에서 설치 버전, 연결 실패, 재확인 및 나중에 받은 업데이트 설치를 구분한다',async()=>{
 const updater=fakeUpdater(),timers=fakeTimers(),messages=[];
 let choice=1;
 const handle=startDesktopUpdater({app:{isPackaged:true,getVersion:()=>'1.2.3'},platform:'win32',env:{},updater,timers,
  dialog:{showMessageBox:async options=>{messages.push(options);return {response:choice};}},log:quiet});
 updater.checkForUpdates=async()=>({isUpdateAvailable:false});
 await handle.checkManually();
 assert.match(messages.at(-1).message,/1\.2\.3.*최신/);
 updater.checkForUpdates=async()=>{throw Error('offline');};
 await handle.checkManually();assert.equal(messages.at(-1).type,'warning');
 updater.checkForUpdates=async()=>({isUpdateAvailable:true,downloadPromise:Promise.reject(Error('download failed'))});
 await handle.checkManually();assert.equal(messages.at(-1).type,'warning');
 updater.checkForUpdates=async()=>({isUpdateAvailable:true,downloadPromise:Promise.resolve().then(()=>updater.handlers['update-downloaded']({version:'1.2.4'}))});
 await handle.checkManually();
 assert.match(messages.at(-1).message,/1\.2\.4/);
 assert.equal(updater.calls.install.length,0);
 choice=0;
 await handle.checkManually();timers.queue.at(-1).fn();
 assert.deepEqual(updater.calls.install,[[true,true]]);
});
