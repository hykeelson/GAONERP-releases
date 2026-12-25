// 설치 프로그램의 휴대전화 로그인 창.
// 화면 파일은 설치본에서 읽지만 주소는 회사 웹 주소를 쓴다. Firebase 보안 확인(reCAPTCHA)이 등록된 웹 주소에서만 열리기 때문이다.
// 창에는 Firebase 확인값(idToken)만 있고, 업무 로그인 열쇠는 받지 않는다. 교환과 저장은 desktop-cloud-session.mjs 가 한다.
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {desktopCloudOrigin,desktopPhoneEdge} from './desktop-cloud-session.mjs';
import {clientWebPreferences} from './desktop-client-policy.mjs';

const here=path.dirname(fileURLToPath(import.meta.url));
const base=desktopCloudOrigin+'/__gaon-desktop/';
export const phoneLoginURL=base+'desktop-phone-login.html';
const partition='gaon-phone-login';
const assets=new Map([
 [phoneLoginURL,[path.join(here,'desktop-phone-login.html'),'text/html; charset=utf-8']],
 [base+'desktop-phone-login.css',[path.join(here,'desktop-phone-login.css'),'text/css; charset=utf-8']],
 [base+'desktop-phone-login-page.mjs',[path.join(here,'desktop-phone-login-page.mjs'),'text/javascript; charset=utf-8']],
 [base+'js/gaon-firebase-phone-login.mjs',[path.join(here,'js/gaon-firebase-phone-login.mjs'),'text/javascript; charset=utf-8']],
 [base+'desktop-fonts/Pretendard-Regular.otf',[path.join(here,'desktop-fonts/Pretendard-Regular.otf'),'font/otf']],
 [base+'desktop-fonts/Pretendard-Medium.otf',[path.join(here,'desktop-fonts/Pretendard-Medium.otf'),'font/otf']],
 [base+'desktop-fonts/Pretendard-Bold.ttf',[path.join(here,'desktop-fonts/Pretendard-Bold.ttf'),'font/ttf']]
]);
const captcha='https://www.google.com https://www.gstatic.com https://www.recaptcha.net';
const policy=`default-src 'none'; script-src 'self' ${captcha} https://apis.google.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: ${captcha}; font-src 'self'; connect-src 'self' ${new URL(desktopPhoneEdge).origin} https://identitytoolkit.googleapis.com https://securetoken.googleapis.com ${captcha}; frame-src ${captcha}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
const hosts=new Set(['www.google.com','www.gstatic.com','fonts.gstatic.com','fonts.googleapis.com','www.recaptcha.net','apis.google.com','identitytoolkit.googleapis.com','securetoken.googleapis.com']);

export function phoneLoginNetworkAllowed(raw){
 try{
  const url=new URL(raw);
  if(url.protocol==='data:'||url.protocol==='blob:')return true;
  if(url.protocol!=='https:'||url.username||url.password||url.port)return false;
  if(assets.has(url.href)||url.href===desktopCloudOrigin+'/__/firebase/init.json'||url.href===desktopPhoneEdge+'/status')return true;
  return hosts.has(url.hostname);
 }catch{return false;}
}
// 설치본 화면 파일만 가로챈다. 나머지 요청은 브라우저가 직접 보내야 Origin 이 남고, 로그인 서버와 보안 확인이 받아 준다.
async function serveAssets(contents){
 const link=contents.debugger;link.attach('1.3');
 link.on('message',async(_event,method,{requestId,request}={})=>{
  if(method!=='Fetch.requestPaused')return;
  try{
   const found=request.method==='GET'&&assets.get(request.url);
   if(!found)return await link.sendCommand('Fetch.failRequest',{requestId,errorReason:'BlockedByClient'});
   const headers={'Content-Type':found[1],'Cache-Control':'no-store','Content-Security-Policy':policy,'Referrer-Policy':'strict-origin'};
   await link.sendCommand('Fetch.fulfillRequest',{requestId,responseCode:200,responseHeaders:Object.entries(headers).map(([name,value])=>({name,value})),body:(await readFile(found[0])).toString('base64')});
  }catch{if(link.isAttached())link.sendCommand('Fetch.failRequest',{requestId,errorReason:'Failed'}).catch(()=>{});}
 });
 await link.sendCommand('Fetch.enable',{patterns:[{urlPattern:base+'*'}]});
}
let prepared=null;
function prepare(session){
 if(prepared)return prepared;
 const ses=session.fromPartition(partition);
 ses.webRequest.onBeforeRequest((details,callback)=>callback({cancel:!phoneLoginNetworkAllowed(details.url)}));
 ses.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
 ses.setPermissionCheckHandler(()=>false);
 ses.on('will-download',event=>event.preventDefault());
 return prepared=ses;
}

// 창을 닫으면 취소로 본다. 인증이 틀리면 창을 그대로 두고 다시 입력하게 한다.
export async function openPhoneLogin({BrowserWindow,session,ipcMain,parent,exchange}){
 const ses=prepare(session);
 const window=new BrowserWindow({title:'GAON ERP · 휴대전화 로그인',width:480,height:760,minWidth:420,minHeight:640,parent,modal:process.platform!=='darwin',show:false,backgroundColor:'#ffffff',webPreferences:{...clientWebPreferences,partition,preload:path.join(here,'desktop-phone-preload.cjs')}});
 window.removeMenu?.();
 const contents=window.webContents;
 contents.setWindowOpenHandler(()=>({action:'deny'}));
 for(const name of ['will-navigate','will-redirect'])contents.on(name,(event,legacy)=>{if((event.url||legacy)!==phoneLoginURL)event.preventDefault();});
 contents.on('will-attach-webview',event=>event.preventDefault());
 contents.on('page-title-updated',event=>event.preventDefault());
 // 화면 준비 신호가 안 와도 창은 띄운다. 윈도우에서는 이 창이 앞 창을 잠그므로 숨은 채로 두면 프로그램 전체가 멈춘 것처럼 보인다.
 const reveal=()=>{if(!window.isDestroyed()&&!window.isVisible())window.show();};
 const showing=setTimeout(reveal,2000);let opening=null;
 window.once('ready-to-show',reveal);
 try{
  return await new Promise((resolve,reject)=>{
   window.once('closed',()=>reject(Error('휴대전화 로그인을 취소했습니다.')));
   contents.once('render-process-gone',()=>reject(Error('로그인 창이 닫혔습니다. 다시 시도해 주세요.')));
   ipcMain.handle('gaon-phone:exchange',async(event,idToken)=>{
    if(event.sender!==contents||event.senderFrame!==contents.mainFrame||event.senderFrame.url!==phoneLoginURL)throw Error('허용되지 않은 화면입니다.');
    try{const value=await exchange(idToken);setImmediate(()=>resolve(value));return {ok:true};}
    catch(error){return {ok:false,message:error.status?error.message:'직원 로그인 서버 연결이 지연되고 있습니다. 잠시 후 다시 시도해 주세요.',status:error.status||0};}
   });
   const failed=()=>reject(Error('휴대전화 로그인 화면을 열지 못했습니다. 다시 눌러 주세요.'));
   opening=setTimeout(failed,30000);
   serveAssets(contents).then(()=>window.loadURL(phoneLoginURL)).then(()=>clearTimeout(opening),failed);
  });
 }finally{
  clearTimeout(showing);clearTimeout(opening);
  ipcMain.removeHandler('gaon-phone:exchange');
  if(!window.isDestroyed())window.destroy();
  await ses.clearStorageData().catch(()=>{});
 }
}
