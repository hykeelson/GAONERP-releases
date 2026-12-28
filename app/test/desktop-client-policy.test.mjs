import {createHash} from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {normalizeServerURL,clientURLAction,trustedClientHealth,trustedClientStatus,trustedClientDownload,clientWebPreferences} from '../desktop-client-policy.mjs';

const origin='https://erp.example.com';
const webApp='https://gaon-erp-keelson.web.app';
test('server setup accepts only a bare public HTTPS origin',()=>{
 assert.equal(normalizeServerURL('  https://erp.example.com/  '),origin);
 assert.equal(normalizeServerURL(webApp+'/'),webApp);
 for(const value of ['http://erp.example.com','https://user:pass@erp.example.com','https://erp.example.com:444','https://erp.example.com/erp/','https://erp.example.com/?next=x','https://localhost','https://studio.local','not a URL'])assert.throws(()=>normalizeServerURL(value));
});
test('web.app is a valid saved base but navigation keeps cloud auth and file URLs within its origin',()=>{
 assert.equal(clientURLAction(webApp+'/erp/home.html#today',webApp),'internal');
 assert.equal(clientURLAction(webApp+'/api/gaon/auth/login?returnTo=%2Ferp%2Fhome.html',webApp),'login');
 assert.equal(clientURLAction(webApp+'/api/gaon/statements?id=fake&format=pdf',webApp),'deny');
 assert.equal(clientURLAction('https://accounts.google.com/o/oauth2/v2/auth',webApp),'external');
 assert.equal(trustedClientDownload('blob:'+webApp+'/fixture',webApp),true);
 assert.equal(trustedClientDownload(webApp+'/api/gaon/integration-requests.xlsx',webApp),true);
});
test('top-level navigation stays within ERP pages and fixed auth handoffs',()=>{
 assert.equal(clientURLAction(origin+'/erp/home.html#today',origin),'internal');
 assert.equal(clientURLAction(origin+'/api/gaon/auth/login?desktop=x',origin),'login');
 assert.equal(clientURLAction(origin+'/api/gaon/drive/connect',origin),'drive');
 for(const url of [origin+'/api/gaon/payroll',origin+'/welcome.html','http://erp.example.com/erp/home.html','file:///etc/passwd','javascript:alert(1)','https://user:pass@outside.example'])assert.equal(clientURLAction(url,origin),'deny');
 assert.equal(clientURLAction('https://accounts.google.com/o/oauth2/auth',origin),'external');
});
test('server identity, staff status, downloads and renderer flags are narrow',()=>{
 assert.equal(trustedClientHealth({status:'ok',service:'gaon-erp',desktopProtocol:1}),true);
 assert.equal(trustedClientHealth({status:'ok',service:'other',desktopProtocol:1}),false);
 assert.equal(trustedClientStatus({signedIn:true,role:'staff'}),true);
 assert.equal(trustedClientStatus({signedIn:true}),false);
 assert.equal(trustedClientDownload(origin+'/api/export.xlsx',origin),true);
 assert.equal(trustedClientDownload('blob:'+origin+'/uuid',origin),true);
 assert.equal(trustedClientDownload('https://outside.example/a.xlsx',origin),false);
 assert.deepEqual({nodeIntegration:clientWebPreferences.nodeIntegration,contextIsolation:clientWebPreferences.contextIsolation,sandbox:clientWebPreferences.sandbox,webSecurity:clientWebPreferences.webSecurity},{nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true});
});

// Desktop public-cloud flows use synthetic credentials and in-memory storage only.
import {createDesktopCloudSession,createDesktopCredentialStore,desktopOAuthCallback,desktopLoginReturn,desktopLoginWaitMs,desktopCallback,desktopCloudPath,desktopCloudReply} from '../desktop-cloud-session.mjs';
const cloudFixture=()=>{
 let token=null,refreshes=0,exchanges=0,businessStatus=200,businessBody={saved:true},staffAllowed=true;
 const calls=[],store={read:async()=>token,write:async v=>{token=v;},remove:async()=>{token=null;}};
 const session={accessToken:'FAKE_ACCESS_ONLY',refreshToken:'FAKE_REFRESH_ONLY',expiresAt:Date.now()+3600000};
 const fetcher=async(url,options)=>{calls.push({url,options});if(url.endsWith('/auth/refresh')){refreshes++;return Response.json(session);}if(url.endsWith('/auth/exchange')){exchanges++;return Response.json(session);}if(url.endsWith('/auth/status'))return options.headers.Authorization?(staffAllowed?Response.json({signedIn:true,role:'staff',actor:{id:'fake-employee'}}):Response.json({error:'not admitted'},{status:403})):Response.json({signedIn:false,googleEnabled:true});return Response.json(businessBody,{status:businessStatus});};
 return {store,calls,fetcher,get token(){return token;},get refreshes(){return refreshes;},get exchanges(){return exchanges;},seed:v=>token=v,rejectStaff:()=>staffAllowed=false,reply:(status,body)=>{businessStatus=status;businessBody=body;}};
};
const attemptOf=raw=>new URL(new URL(raw).searchParams.get('redirect_to')).searchParams.get('attempt');
const returned=(raw,code='FAKE_CODE')=>desktopOAuthCallback+'?code='+code+'&attempt='+attemptOf(raw);
test('desktop OAuth uses PKCE/system-browser callback; renderer receives no session credential',async()=>{
 const f=cloudFixture(),auth=createDesktopCloudSession(f),raw=await auth.begin(),url=new URL(raw);assert.equal(url.searchParams.get('redirect_to'),desktopLoginReturn+'?attempt='+attemptOf(raw));assert.equal(url.searchParams.get('code_challenge_method'),'s256');assert.equal(url.searchParams.get('prompt'),'select_account');assert(!url.searchParams.has('code_verifier'));
 const status=await auth.complete(returned(raw));assert.equal(status.actor.id,'fake-employee');assert(!JSON.stringify(status).includes('FAKE_ACCESS_ONLY'));assert.equal(f.token,'FAKE_REFRESH_ONLY');await assert.rejects(auth.complete(returned(raw)));assert.equal(f.exchanges,1);
});
test('desktop login refuses unregistered staff before persisting refresh credentials',async()=>{
 const f=cloudFixture(),auth=createDesktopCloudSession(f),raw=await auth.begin();f.rejectStaff();await assert.rejects(auth.complete(returned(raw)),/직원/);assert.equal(f.token,null);
});
test('2026-12-22 로그인 버튼을 두 번 눌러도 먼저 연 탭에서 마칠 수 있고, 각 탭은 자기 확인값을 쓴다',async()=>{
 const f=cloudFixture(),auth=createDesktopCloudSession(f),first=await auth.begin(),second=await auth.begin();assert.notEqual(attemptOf(first),attemptOf(second));
 await auth.complete(returned(first));
 const sent=JSON.parse(f.calls.find(call=>call.url.endsWith('/auth/exchange')).options.body),challenge=createHash('sha256').update(sent.verifier).digest('base64url');
 assert.equal(challenge,new URL(first).searchParams.get('code_challenge'));assert.notEqual(challenge,new URL(second).searchParams.get('code_challenge'));
 await assert.rejects(auth.complete(returned(second)),/다시 눌러/);assert.equal(f.exchanges,1);assert.equal(f.token,'FAKE_REFRESH_ONLY');
});
test('2026-12-22 거절은 이유를 말하고, 다시 누르면 바로 새로 시작한다',async()=>{
 const f=cloudFixture(),auth=createDesktopCloudSession(f),first=await auth.begin();
 await assert.rejects(auth.complete(desktopOAuthCallback+'?error=not_staff&attempt='+attemptOf(first)),error=>error.code==='LOGIN_NOT_STAFF'&&/이메일/.test(error.message));
 await assert.rejects(auth.complete(desktopOAuthCallback+'?error=cancelled&attempt='+attemptOf(first)),error=>error.code==='LOGIN_CANCELLED');
 assert.equal(f.exchanges,0);const again=await auth.begin();await auth.complete(returned(again));assert.equal(f.token,'FAKE_REFRESH_ONLY');
});
test('2026-12-22 오래된 로그인 탭과 취소한 로그인은 받지 않는다',async()=>{
 let time=Date.now();const f=cloudFixture(),auth=createDesktopCloudSession({...f,now:()=>time}),old=await auth.begin();time+=desktopLoginWaitMs+1;await assert.rejects(auth.complete(returned(old)),/오래돼/);
 const dropped=await auth.begin();auth.cancel();await assert.rejects(auth.complete(returned(dropped)),/오래돼/);assert.equal(f.exchanges,0);
});
test('desktop restart restores one session refresh for concurrent business calls',async()=>{
 const f=cloudFixture();f.seed('FAKE_OLD_REFRESH');const auth=createDesktopCloudSession(f);await Promise.all([auth.request({path:'/api/gaon/buildings'}),auth.request({path:'/api/gaon/home'})]);assert.equal(f.refreshes,1);assert.equal(f.token,'FAKE_REFRESH_ONLY');for(const call of f.calls.filter(c=>/\/(?:buildings|home)$/.test(c.url)))assert.equal(call.options.headers.Authorization,'Bearer FAKE_ACCESS_ONLY');
});
test('desktop denies API escapes, token endpoints, injected headers and invalid bodies',async()=>{
 const f=cloudFixture(),auth=createDesktopCloudSession(f);
 for(const path of ['https://evil.test/api/gaon/home','//evil.test/api/gaon/home','/api/gaon/../auth','/api/gaon/%2e%2e/home','/api/gaon/auth/exchange','/api/gaon/auth/refresh','/api/gaon/home#x'])assert.throws(()=>desktopCloudPath(path));
 for(const input of [{path:'/api/gaon/home',headers:{Authorization:'stolen'}},{path:'/api/gaon/home',method:'TRACE'},{path:'/api/gaon/home',headers:{accept:'a\r\nb'}},{path:'/api/gaon/home',body:'not-get-body'}])await assert.rejects(auth.request(input));assert.equal(f.calls.length,0);
});
test('failed logout preserves protected session for retry; success removes it',async()=>{
 const f=cloudFixture();f.seed('FAKE_OLD_REFRESH');const auth=createDesktopCloudSession(f);await auth.status();f.reply(503,{error:'retry'});assert.equal((await auth.request({path:'/api/gaon/auth/logout',method:'POST'})).status,503);assert.equal(f.token,'FAKE_REFRESH_ONLY');f.reply(200,{signedOut:true});await auth.request({path:'/api/gaon/auth/logout',method:'POST'});assert.equal(f.token,null);
});
test('business denial preserves sign-in, staff admission revocation clears it',async()=>{
 const f=cloudFixture();f.seed('FAKE_OLD_REFRESH');const auth=createDesktopCloudSession(f);await auth.status();f.reply(403,{error:'action denied'});assert.equal((await auth.request({path:'/api/gaon/operations'})).status,403);assert.equal(f.token,'FAKE_REFRESH_ONLY');f.reply(403,{code:'STAFF_ACCESS_DENIED'});assert.equal((await auth.request({path:'/api/gaon/operations'})).status,401);assert.equal(f.token,null);
});
test('desktop callback rejects other apps, duplicate codes and token fragments',()=>{
 const id='&attempt='+'a'.repeat(43);
 assert.deepEqual(desktopCallback(desktopOAuthCallback+'?code=x'+id),{code:'x',attempt:'a'.repeat(43)});
 for(const value of ['https://example.test/?code=x'+id,desktopOAuthCallback+'?code=x&code=y'+id,desktopOAuthCallback+'?access_token=x'+id,desktopOAuthCallback+'?code=x'+id+'#refresh_token=y',desktopOAuthCallback+'?code=x',desktopOAuthCallback+'?code=x&attempt=short',desktopOAuthCallback+'?code=x'+id+id,'studio.keelson.gaon://user@auth/callback?code=x'+id])assert.throws(()=>desktopCallback(value),value);
 assert.throws(()=>desktopCallback(desktopOAuthCallback+'?error=access_denied&error_description=PRIVATE'),e=>!e.message.includes('PRIVATE'));
});
test('credential store writes encrypted bytes only and fails closed without OS protection',async()=>{
 const files=new Map(),fs={readFile:async p=>{if(!files.has(p))throw Object.assign(Error(),{code:'ENOENT'});return files.get(p);},writeFile:async(p,bytes)=>files.set(p,bytes),rename:async(a,b)=>{files.set(b,files.get(a));files.delete(a);},rm:async p=>files.delete(p)};
 const safeStorage={isAsyncEncryptionAvailable:async()=>true,encryptStringAsync:async()=>Buffer.from('ENCRYPTED'),decryptStringAsync:async()=>({result:'FAKE_REFRESH',shouldReEncrypt:false})};
 const vault=createDesktopCredentialStore({file:'session.bin',safeStorage,fs});assert.equal(await vault.read(),null);await vault.write('FAKE_REFRESH');assert.equal(files.get('session.bin').toString(),'ENCRYPTED');assert.equal(await vault.read(),'FAKE_REFRESH');await vault.remove();assert.equal(files.size,0);
 const unavailable=createDesktopCredentialStore({file:'session.bin',safeStorage:{isAsyncEncryptionAvailable:async()=>false},fs});await assert.rejects(unavailable.write('FAKE_REFRESH'));assert.equal(files.size,0);
});
test('desktop response bridge returns only allowed headers and retains binary downloads',async()=>{
 const result=await desktopCloudReply(new Response(new Uint8Array([1,2,3]),{headers:{'Content-Type':'application/pdf','Set-Cookie':'PRIVATE','Authorization':'PRIVATE'}}));assert.deepEqual([...result.body],[1,2,3]);assert.equal(result.headers['content-type'],'application/pdf');assert(!JSON.stringify(result.headers).includes('PRIVATE'));
});

test('cloud renderer network stays within GAON and local preview assets',async()=>{
 const {cloudRendererNetworkAllowed:allow}=await import('../desktop-client-policy.mjs');const origin='https://gaon-erp-keelson.web.app';
 assert.equal(allow(origin+'/erp/home.html',origin),true);assert.equal(allow('blob:'+origin+'/fixture',origin),true);assert.equal(allow('data:image/png;base64,AA==',origin),true);
 for(const url of ['https://outside.example/?private=fixture','http://gaon-erp-keelson.web.app','https://gaon-erp-keelson.web.app.evil.example','file:///private.txt'])assert.equal(allow(url,origin),false);
 for(const url of ['https://dapi.kakao.com/v2/maps/sdk.js?autoload=false','https://t1.daumcdn.net/mapjsapi/js/main/4.4.19/kakao.js','https://map2.daumcdn.net/map_2d/2310bng/L3/1/1.png','https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable.min.css'])assert.equal(allow(url,origin),true,url);
 for(const url of ['https://daumcdn.net.evil.example/x','https://evil-daumcdn.net/x','http://map2.daumcdn.net/x','https://cdn.jsdelivr.net/npm/evil','https://kakao.com.evil.example/'])assert.equal(allow(url,origin),false,url);
});
test('response byte limit rejects a declared oversized download before reading',async()=>{
 let pulled=false,cancelled=false;const stream=new ReadableStream({pull(){pulled=true;},cancel(){cancelled=true;}},{highWaterMark:0});
 await assert.rejects(desktopCloudReply(new Response(stream,{headers:{'content-length':String(49*1024*1024)}})),e=>e.status===413);assert.equal(pulled,false);assert.equal(cancelled,true);
});


test('device classifier review changes only the ERP query and preserves the current work route',async()=>{
 const {clientDeviceReviewURL}=await import('../desktop-client-policy.mjs');
 const origin='https://gaon-erp-keelson.web.app';
 const raw=origin+'/erp/home.html?view=desktop#erp/work-orders';
 assert.equal(clientDeviceReviewURL(raw,origin,true),origin+'/erp/home.html?view=desktop&deviceClassifier=1#erp/work-orders');
 assert.equal(clientDeviceReviewURL(clientDeviceReviewURL(raw,origin,true),origin,false),raw);
 for(const denied of ['https://example.com/erp/home.html',origin+'/api/gaon/home','file:///erp/home.html','https://user@gaon-erp-keelson.web.app/erp/home.html',origin+'/erp/other.html'])assert.throws(()=>clientDeviceReviewURL(denied,origin,true));
});

test('2026-10-29 설치 앱 전수 검사: 복사·전화·메일·PDF·주소 검색·지도 타일은 웹과 같이 된다',async()=>{
 const {cloudRendererNetworkAllowed:allow,clientPermissionAllowed,clientExternalProtocol}=await import('../desktop-client-policy.mjs');const origin='https://gaon-erp-keelson.web.app';
 for(const url of ['https://photon.komoot.io/api?q=x','https://tile.openstreetmap.org/1/1/1.png','chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html','chrome://resources/js/load_time_data.js'])assert.equal(allow(url,origin),true,url);
 for(const url of ['https://evil.example/x.js','chrome-extension://other/index.html','chrome://settings/','https://photon.komoot.io.evil.example/x','http://tile.openstreetmap.org/1/1/1.png'])assert.equal(allow(url,origin),false,url);
 assert.equal(clientPermissionAllowed('clipboard-sanitized-write',origin,origin),true);assert.equal(clientPermissionAllowed('clipboard-read',origin,origin),true);
 assert.equal(clientPermissionAllowed('clipboard-read','https://evil.example',origin),false);assert.equal(clientPermissionAllowed('media',origin,origin),false);assert.equal(clientPermissionAllowed('notifications',origin,origin),false);
 for(const url of ['tel:01012345678','tel:010-1234-5678','sms:01012345678','mailto:a@example.com'])assert.equal(clientExternalProtocol(url),true,url);
 for(const url of ['tel:abc','mailto:a@b.com,c@d.com','javascript:alert(1)','file:///etc/passwd','ms-settings:privacy','https://gaon-erp-keelson.web.app/'])assert.equal(clientExternalProtocol(url),false,url);
});


test('HomeTax progress keeps both card months and omits non-diagnostic fields',async()=>{
 const attempt='10000000-0000-4000-8000-000000000001',registration='0000000000',month='2026-08';
 const expected={clientVersion:'0.3.18',platform:'win32',queryMode:'combined',resultMonth:month,approvalMonth:'2026-07',purchaseMonth:month,dateBasis:'purchase'};
 const channels=new Map(),events=[];
 let desktop;
 const ipcRenderer={
  on(channel,listener){channels.set(channel,listener);},
  removeListener(channel,listener){assert.equal(channels.get(channel),listener);channels.delete(channel);},
  async invoke(channel,input){
   assert.equal(channel,'gaon-client:hometax');
   assert.deepEqual({...input},{registration,month,attempt});
   const progress=channels.get('gaon-client:hometax-progress');
   progress(null,{attempt:'different-attempt',stage:'card',business:registration});
   progress(null,{attempt,stage:'card',business:registration,...expected,transaction:'TEST private detail'});
   return {registration};
  }
 };
 const contextBridge={exposeInMainWorld(name,value){if(name==='gaonDesktop')desktop=value;}};
 const source=readFileSync(new URL('../desktop-client-preload.cjs',import.meta.url),'utf8');
 runInNewContext(source,{require(name){assert.equal(name,'electron');return {contextBridge,ipcRenderer};}});
 const collected=await desktop.homeTax(registration,month,attempt,(stage,business,metadata)=>events.push({stage,business,metadata:{...metadata}}));
 assert.equal(collected.registration,registration);
 assert.deepEqual(events,[{stage:'card',business:registration,metadata:expected}]);
 assert.equal(channels.size,0);
});

test('Workspace opens only current cloud schedule or employee in the system browser without session data',async()=>{
 const {workspaceBrowserURL}=await import('../desktop-client-policy.mjs');const id='12345678-1234-4123-8123-123456789abc';
 for(const path of ['schedule','schedule/'+id,'employees/'+id]){const target=webApp+'/erp/home.html#erp/'+path;assert.equal(workspaceBrowserURL(webApp+'/erp/home.html?other=sample#erp/'+path+'?filter=sample',webApp),target);}
 for(const value of ['https://outside.invalid/erp/home.html#erp/schedule',webApp+'/erp/home.html#erp/payments',webApp+'/erp/home.html#erp/schedule/javascript:alert(1)',webApp+'/erp/admin.html#erp/schedule'])assert.throws(()=>workspaceBrowserURL(value,webApp));
});
// 2026-12-22 휴대전화 로그인. 실제 번호·인증값은 쓰지 않는다.
const phoneFixture=()=>{
 const f=cloudFixture(),inner=f.fetcher;let exchange=()=>Response.json({accessToken:'FAKE_ACCESS_ONLY',refreshToken:'FAKE_REFRESH_ONLY',expiresAt:Date.now()+3600000});
 f.fetcher=(url,options)=>{if(!url.endsWith('/gaon-firebase-login/exchange'))return inner(url,options);f.calls.push({url,options});return exchange();};
 return Object.assign(f,{answer:next=>{exchange=next;}});
};
const FAKE_ID='FAKE_FIREBASE_ID_TOKEN_ONLY';
test('휴대전화 로그인은 열쇠를 보관하고 화면에는 직원 상태만 돌려준다',async()=>{
 const f=phoneFixture(),auth=createDesktopCloudSession(f),status=await auth.completePhone(FAKE_ID);
 assert.equal(status.actor.id,'fake-employee');assert(!/FAKE_(ACCESS|REFRESH)/.test(JSON.stringify(status)));assert.equal(f.token,'FAKE_REFRESH_ONLY');
 assert.equal(f.calls[0].options.headers.Origin,'https://gaon-erp-keelson.web.app');assert.deepEqual(JSON.parse(f.calls[0].options.body),{idToken:FAKE_ID});
 assert.equal((await auth.request({path:'/api/gaon/home'})).status,200);
});
test('휴대전화 로그인 거절·지연·미등록 직원은 열쇠를 남기지 않는다',async()=>{
 const f=phoneFixture(),auth=createDesktopCloudSession(f);
 f.answer(()=>Response.json({error:'직원정보의 로그인 번호와 재직 상태를 확인해 주세요.'},{status:403}));await assert.rejects(auth.completePhone(FAKE_ID),error=>error.status===403&&/재직 상태/.test(error.message));
 f.answer(()=>{throw Error('network');});await assert.rejects(auth.completePhone(FAKE_ID),error=>error.status===503);
 f.answer(()=>Response.json({accessToken:'FAKE'}));await assert.rejects(auth.completePhone(FAKE_ID),/응답/);
 await assert.rejects(auth.completePhone('short'),error=>error.status===400);
 assert.equal(f.token,null);
 const g=phoneFixture();g.rejectStaff();await assert.rejects(createDesktopCloudSession(g).completePhone(FAKE_ID),/직원/);assert.equal(g.token,null);
});
// 2026-12-28 휴대전화로 로그인한 뒤 구글 단추를 누르기만 해도 저장된 로그인이 지워져, 다음에 켤 때 문자 인증을 처음부터 다시 했다.
test('구글 단추를 누르기만 하고 그만두면 저장된 로그인은 남아 다음에 켤 때 저절로 들어간다',async()=>{
 const f=phoneFixture(),auth=createDesktopCloudSession(f);await auth.completePhone(FAKE_ID);
 await auth.begin();await auth.begin();assert.equal(f.token,'FAKE_REFRESH_ONLY');
 const next=createDesktopCloudSession(f);assert.equal((await next.status()).signedIn,true);assert.equal(f.refreshes,1);
});
test('다른 계정으로 로그인하다 거절돼도 저장된 로그인은 남는다',async()=>{
 const f=phoneFixture();f.seed('FAKE_OLD_REFRESH');const auth=createDesktopCloudSession(f);
 const raw=await auth.begin();f.rejectStaff();await assert.rejects(auth.complete(returned(raw)),/직원/);assert.equal(f.token,'FAKE_OLD_REFRESH');
 await assert.rejects(auth.completePhone(FAKE_ID),/직원/);assert.equal(f.token,'FAKE_OLD_REFRESH');
 const inner=f.fetcher,denied=createDesktopCloudSession({...f,store:f.store,fetcher:(url,options)=>url.endsWith('/auth/exchange')?Response.json({error:'no'},{status:403}):inner(url,options)}),again=await denied.begin();
 await assert.rejects(denied.complete(returned(again)),/직원/);assert.equal(f.token,'FAKE_OLD_REFRESH');
});
test('저장된 로그인을 서버가 거절하거나 로그아웃하면 지운다',async()=>{
 const f=cloudFixture();f.seed('FAKE_OLD_REFRESH');const inner=f.fetcher,auth=createDesktopCloudSession({...f,store:f.store,fetcher:(url,options)=>url.endsWith('/auth/refresh')?Response.json({error:'no'},{status:401}):inner(url,options)});
 await assert.rejects(auth.status(),error=>error.status===401);assert.equal(f.token,null);
 const g=cloudFixture();g.seed('FAKE_OLD_REFRESH');const out=createDesktopCloudSession(g);assert.equal((await out.request({path:'/api/gaon/auth/logout',method:'POST'})).status,200);assert.equal(g.token,null);
});
test('구글 단추를 누르는 사이 돌던 연장이 끝나도 새 로그인을 덮거나 지우지 않는다',async()=>{
 const f=cloudFixture();f.seed('FAKE_OLD_REFRESH');const inner=f.fetcher;let open;const gate=new Promise(resolve=>{open=resolve;});
 const auth=createDesktopCloudSession({...f,store:f.store,fetcher:async(url,options)=>{if(url.endsWith('/auth/refresh')){await gate;return Response.json({accessToken:'FAKE_OLD_ACCESS',refreshToken:'FAKE_ROTATED_REFRESH',expiresAt:Date.now()+3600000});}return inner(url,options);}});
 const waiting=auth.status().catch(()=>null),begun=auth.begin();open();const raw=await begun;await waiting;assert.equal(f.token,'FAKE_ROTATED_REFRESH');
 await auth.complete(returned(raw));assert.equal(f.token,'FAKE_REFRESH_ONLY');
});
