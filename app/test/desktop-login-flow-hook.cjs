// desktop-login-flow-smoke.mjs 전용. 서버·브라우저·저장소를 가짜로 바꾸고 실제 프로그램 화면의 버튼을 눌러 본다.
const {app,shell,session,safeStorage,BrowserWindow}=require('electron');
app.commandLine.appendSwitch('use-mock-keychain');
const opened=[],log=[];
shell.openExternal=async url=>{opened.push(url);};
safeStorage.isAsyncEncryptionAvailable=async()=>true;safeStorage.encryptStringAsync=async value=>Buffer.from('TEST:'+value);safeStorage.decryptStringAsync=async bytes=>({result:bytes.toString().slice(5)});
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check,label,limit=15000){const end=Date.now()+limit;let last;while(Date.now()<end){try{last=await check();if(last)return last;}catch(error){last=error.message;}await wait(100);}throw Error(label+' · '+JSON.stringify(last)+' · '+JSON.stringify(await screen().catch(()=>null)));}
const main=()=>BrowserWindow.getAllWindows().find(window=>!window.getParentWindow());
const screen=()=>main().webContents.executeJavaScript("(()=>{const s=document.getElementById('status'),l=document.getElementById('login'),p=document.getElementById('phone-login');return {url:location.href,text:s?.textContent,error:s?.classList.contains('is-error'),login:!!l&&!l.disabled&&!l.hidden,phone:!!p&&!p.disabled&&!p.hidden};})()");
const click=id=>main().webContents.executeJavaScript(`document.getElementById('${id}').click()`,true);
const attempt=url=>new URL(new URL(url).searchParams.get('redirect_to')).searchParams.get('attempt');
const back=query=>app.emit('second-instance',{},['studio.keelson.gaon://auth/callback?'+query]);
const ready=()=>until(async()=>{const now=await screen();return now.login&&now.phone&&now;},'로그인 버튼이 눌리는 상태');
app.whenReady().then(()=>{
 session.fromPartition('persist:gaon-erp-client').protocol.handle('https',request=>{
  const {pathname}=new URL(request.url),signed=request.headers.get('authorization');
  if(pathname.endsWith('/auth/status'))return Response.json(signed?{signedIn:true,role:'staff',actor:{id:'test-employee'}}:{signedIn:false,googleEnabled:true});
  if(pathname.endsWith('/auth/exchange'))return Response.json({accessToken:'TEST_ACCESS',refreshToken:'TEST_REFRESH',expiresAt:Date.now()+3600000});
  if(pathname.endsWith('/auth/logout'))return Response.json({signedOut:true});
  if(pathname==='/erp/home.html')return new Response('<!doctype html><title>test</title><p id="erp">ERP</p>',{headers:{'content-type':'text/html'}});
  return new Response('{}',{status:404});
 });
});
(async()=>{
 await app.whenReady();await until(()=>main()&&!main().webContents.isLoading(),'첫 화면');await ready();
 await click('login');await until(()=>opened.length===1,'브라우저 열기');
 const waiting=await until(async()=>{const now=await screen();return now.login&&now.phone&&/브라우저에서/.test(now.text)&&!now.error&&now;},'기다리는 동안 버튼이 살아 있음');log.push(['waiting',waiting.text]);
 await click('login');await until(()=>opened.length===2,'다시 누르면 새로 열림');log.push(['again',(await ready()).text]);
 back('error=not_staff&attempt='+attempt(opened[1]));const denied=await until(async()=>{const now=await screen();return now.error&&/이메일/.test(now.text)&&now.login&&now;},'거절 이유가 보임');log.push(['denied',denied.text]);
 await click('phone-login');
 const phone=await until(()=>BrowserWindow.getAllWindows().find(window=>window.getParentWindow()&&window.isVisible()),'휴대전화 창이 보임');
 await until(()=>phone.webContents.executeJavaScript("!!document.querySelector('input[name=phone]')&&document.querySelector('input[name=phone]').getBoundingClientRect().height>0"),'휴대전화 입력칸이 보임',30000);log.push(['phone',phone.isVisible(),phone.isModal()]);
 phone.close();const cancelled=await until(async()=>{const now=await screen();return /취소/.test(now.text)&&now.login&&now.phone&&now;},'휴대전화 창을 닫으면 다시 누를 수 있음');log.push(['cancelled',cancelled.text]);
 await click('login');await until(()=>opened.length===3,'구글 다시 열기');await ready();
 back('code=TEST-CODE-0001&attempt='+attempt(opened[2]));await until(()=>main().webContents.getURL().startsWith('https://gaon-erp-keelson.web.app/erp/home.html'),'업무 화면 열림');log.push(['opened',main().webContents.getURL()]);
 back('error=not_staff&attempt='+attempt(opened[0]));await wait(500);if(!main().webContents.getURL().includes('/erp/home.html'))throw Error('로그인한 뒤 온 예전 탭이 화면을 바꿨습니다.');
 // 2026-12-25 로그아웃하면 업무 화면이 스스로 새로 연다. 막기만 해서 「로그인 상태를 확인하고 있습니다」에 멈춰 있었다. 첫 로그인 화면으로 돌아와야 한다.
 await main().webContents.executeJavaScript("window.gaonDesktopCloud.request({path:'/api/gaon/auth/logout',method:'POST'}).then(()=>{location.reload();})",true).catch(()=>{});
 const out=await until(async()=>{const now=await screen();return now.login&&now.phone&&now.url.endsWith('/desktop-client-setup.html')&&/직원 계정으로 로그인/.test(now.text)&&now;},'로그아웃하면 로그인 단추가 있는 첫 화면');log.push(['signed-out',out.text]);
 process.stdout.write('__GAON_LOGIN_FLOW__'+JSON.stringify(log)+'\n');app.exit(0);
})().catch(error=>{process.stdout.write('__GAON_LOGIN_FLOW_FAIL__'+error.message+'\n');app.exit(3);});
