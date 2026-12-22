export const FIREBASE_PROJECT_ID='gaon-erp-keelson';
export const FIREBASE_HOSTING_ORIGIN='https://gaon-erp-keelson.web.app';
export const FIREBASE_PHONE_EDGE='https://xclpqltmkylbavfzitfa.supabase.co/functions/v1/gaon-firebase-login';
export const FIREBASE_WEB_SDK_VERSION='10.14.1';
const APP_SDK=`https://www.gstatic.com/firebasejs/${FIREBASE_WEB_SDK_VERSION}/firebase-app.js`;
const AUTH_SDK=`https://www.gstatic.com/firebasejs/${FIREBASE_WEB_SDK_VERSION}/firebase-auth.js`;

const fail=(message,code='FIREBASE_PHONE_UNAVAILABLE')=>{throw Object.assign(Error(message),{code});};
const safeJson=async response=>response.json().catch(()=>({}));
const sessionValue=value=>{
 if(typeof value?.accessToken!=='string'||!value.accessToken||typeof value?.refreshToken!=='string'||!value.refreshToken||!Number.isFinite(value?.expiresAt)||value.expiresAt<=Date.now())fail('직원 로그인 응답을 확인하지 못했습니다. 다시 시도해 주세요.','FIREBASE_EXCHANGE_INVALID');
 return {accessToken:value.accessToken,refreshToken:value.refreshToken,expiresAt:value.expiresAt};
};

export function normalizeKoreanPhone(value){
 const digits=String(value??'').replace(/\D/g,'');
 if(/^010\d{8}$/.test(digits))return '+82'+digits.slice(1);
 if(/^8210\d{8}$/.test(digits))return '+'+digits;
 fail('010으로 시작하는 휴대전화 번호를 확인해 주세요.','PHONE_INVALID');
}
const phoneHint=value=>{const digits=String(value||'').replace(/\D/g,'');return digits.length>=8?`010-••••-${digits.slice(-4)}`:'입력한 번호';};

export function validateFirebaseHostingConfig(config){
 if(!config||typeof config!=='object'||Array.isArray(config)||config.projectId!==FIREBASE_PROJECT_ID||config.authDomain!==`${FIREBASE_PROJECT_ID}.firebaseapp.com`||typeof config.apiKey!=='string'||config.apiKey.length<10||typeof config.appId!=='string'||config.appId.length<10)fail('Firebase Hosting의 직원 로그인 설정을 확인하지 못했습니다.','FIREBASE_CONFIG_INVALID');
 return {apiKey:config.apiKey,authDomain:config.authDomain,projectId:config.projectId,appId:config.appId,...typeof config.storageBucket==='string'?{storageBucket:config.storageBucket}:{},...typeof config.messagingSenderId==='string'?{messagingSenderId:config.messagingSenderId}:{}};
}

export async function readFirebasePhoneReadiness({fetcher=fetch,signal}={}){
 const options={cache:'no-store',credentials:'omit',signal};let statusResponse;
 try{statusResponse=await fetcher(FIREBASE_PHONE_EDGE+'/status',options);}catch{fail('휴대전화 로그인 서버에 연결하지 못했습니다. 잠시 후 다시 확인해 주세요.');}
 const status=await safeJson(statusResponse);
 if(!statusResponse.ok||status.enabled!==true)fail('휴대전화 로그인은 아직 준비 중입니다. Google 직원 계정으로 로그인해 주세요.');
 let configResponse;try{configResponse=await fetcher(FIREBASE_HOSTING_ORIGIN+'/__/firebase/init.json',options);}catch{fail('Firebase Hosting 설정을 불러오지 못했습니다.');}
 if(!configResponse.ok)fail('Firebase Hosting 설정을 불러오지 못했습니다.');
 return {enabled:true,config:validateFirebaseHostingConfig(await safeJson(configResponse))};
}

export async function loadFirebasePhoneSDK({importer=url=>import(url)}={}){
 const [app,auth]=await Promise.all([importer(APP_SDK),importer(AUTH_SDK)]);
 for(const [value,label] of [[app?.initializeApp,'Firebase app'],[auth?.initializeAuth,'Firebase Auth'],[auth?.signInWithPhoneNumber,'Firebase Phone'],[auth?.RecaptchaVerifier,'Firebase reCAPTCHA'],[auth?.inMemoryPersistence,'Firebase memory persistence']])if(!value)fail(`${label} SDK를 확인하지 못했습니다.`,'FIREBASE_SDK_INVALID');
 return {app,auth};
}

export async function exchangeFirebaseIdToken(idToken,{fetcher=fetch,signal}={}){
 if(typeof idToken!=='string'||idToken.length<20)fail('Firebase 로그인 확인값을 다시 받아 주세요.','FIREBASE_TOKEN_INVALID');
 let response;try{response=await fetcher(FIREBASE_PHONE_EDGE+'/exchange',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({idToken}),credentials:'omit',cache:'no-store',signal});}catch{fail('직원 로그인 서버 연결이 지연되고 있습니다. 잠시 후 다시 시도해 주세요.');}
 const value=await safeJson(response);if(!response.ok)fail(value.error||'등록된 직원의 휴대전화 로그인을 확인하지 못했습니다.','FIREBASE_EXCHANGE_DENIED');return sessionValue(value);
}

const pending=(button,busy,label)=>{button.disabled=busy;button.setAttribute('aria-busy',String(busy));button.textContent=busy?'확인 중…':label;};
const setStatus=(root,message)=>{const node=root.querySelector('[data-firebase-phone-status]');if(node)node.textContent=message;};

export function mountFirebasePhoneLogin(root,{fetcher=fetch,importer,onSession,host=window,exchange=exchangeFirebaseIdToken}={}){
 if(!root||typeof onSession!=='function')throw Error('Firebase Phone login dependencies required');
 const controller=new AbortController();let verifier=null,confirmation=null,authClient=null,disposed=false;
 const clearVerifier=()=>{try{verifier?.clear?.();}catch{}verifier=null;root.querySelector('[data-firebase-recaptcha]')?.replaceChildren();};
 const resetRequest=({keepMessage=false}={})=>{confirmation=null;clearVerifier();const request=root.querySelector('[data-firebase-phone-request]'),verify=root.querySelector('[data-firebase-phone-verify]');if(request)request.hidden=false;if(verify){verify.hidden=true;verify.reset?.();}if(!keepMessage)setStatus(root,'');};
 root.hidden=true;root.classList.add('gaon-phone-otp');root.innerHTML='<section aria-labelledby="gaon-firebase-phone-title"><div class="gaon-phone-copy"><h2 id="gaon-firebase-phone-title">휴대전화로 로그인</h2><p>직원정보에 등록된 휴대전화 번호를 입력해 주세요.</p></div><form data-firebase-phone-request novalidate><label>휴대전화 번호<input name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="010-0000-0000" pattern="010-?[0-9]{4}-?[0-9]{4}" required></label><label class="gaon-phone-consent"><input name="smsConsent" type="checkbox" required><span>인증을 위해 입력한 번호가 Google에 전송·저장되고 SMS가 발송될 수 있으며 통신 요금이 발생할 수 있음을 확인했습니다.</span></label><div data-firebase-recaptcha aria-label="자동입력 방지 확인"></div><button class="button secondary" type="submit">인증번호 받기</button></form><form data-firebase-phone-verify hidden novalidate><p class="gaon-phone-hint" data-firebase-phone-hint></p><label>인증번호<input name="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" placeholder="6자리" required></label><button class="button primary" type="submit">로그인</button><button class="button quiet" type="button" data-firebase-phone-back>번호 다시 입력</button></form><p class="gaon-phone-status" data-firebase-phone-status role="status" aria-live="polite"></p></section>';
 const requestForm=root.querySelector('[data-firebase-phone-request]'),verifyForm=root.querySelector('[data-firebase-phone-verify]'),requestButton=requestForm.querySelector('button[type="submit"]'),verifyButton=verifyForm.querySelector('button[type="submit"]'),phoneInput=requestForm.elements.phone,codeInput=verifyForm.elements.code;
 const ready=(async()=>{try{
  const readiness=await readFirebasePhoneReadiness({fetcher,signal:controller.signal});if(disposed)return false;
  const sdk=await loadFirebasePhoneSDK({importer});if(disposed)return false;
  const app=sdk.app.initializeApp(readiness.config,'gaon-phone-web');authClient=sdk.auth.initializeAuth(app,{persistence:sdk.auth.inMemoryPersistence});root.hidden=false;
  const createVerifier=async()=>{clearVerifier();verifier=new sdk.auth.RecaptchaVerifier(authClient,root.querySelector('[data-firebase-recaptcha]'),{size:'normal'});await verifier.render();return verifier;};
  const request=async event=>{event.preventDefault();if(!requestForm.reportValidity())return;pending(requestButton,true,'인증번호 받기');setStatus(root,'');try{const phone=normalizeKoreanPhone(phoneInput.value),captcha=await createVerifier();confirmation=await sdk.auth.signInWithPhoneNumber(authClient,phone,captcha);requestForm.hidden=true;verifyForm.hidden=false;root.querySelector('[data-firebase-phone-hint]').textContent=`${phoneHint(phoneInput.value)}로 받은 인증번호를 입력해 주세요.`;codeInput.focus();}catch(error){confirmation=null;clearVerifier();setStatus(root,error?.code==='auth/too-many-requests'?'요청이 많아 잠시 뒤 다시 시도해 주세요.':error?.code==='auth/invalid-phone-number'?'휴대전화 번호를 확인해 주세요.':'인증번호를 보내지 못했습니다. 보안 확인 후 다시 시도해 주세요.');}finally{pending(requestButton,false,'인증번호 받기');}};
  const verify=async event=>{event.preventDefault();if(!verifyForm.reportValidity()||!confirmation)return;pending(verifyButton,true,'로그인');setStatus(root,'');try{const credential=await confirmation.confirm(codeInput.value),idToken=await credential.user.getIdToken(true),session=await exchange(idToken,{fetcher,signal:controller.signal});await sdk.auth.signOut?.(authClient);confirmation=null;clearVerifier();await onSession(session);setStatus(root,'직원 계정 로그인을 확인했습니다.');}catch(error){setStatus(root,error?.code==='auth/invalid-verification-code'?'인증번호가 맞지 않습니다. 다시 입력해 주세요.':error?.message||'휴대전화 로그인을 완료하지 못했습니다. 다시 시도해 주세요.');}finally{pending(verifyButton,false,'로그인');}};
  const back=()=>{resetRequest();phoneInput.focus();};requestForm.addEventListener('submit',request,{signal:controller.signal});verifyForm.addEventListener('submit',verify,{signal:controller.signal});root.querySelector('[data-firebase-phone-back]').addEventListener('click',back,{signal:controller.signal});return true;
 }catch{root.hidden=true;clearVerifier();return false;}})();
 return {ready,dispose(){disposed=true;controller.abort();clearVerifier();confirmation=null;authClient=null;root.replaceChildren();root.hidden=true;}};
}
