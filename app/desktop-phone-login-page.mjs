import {mountFirebasePhoneLogin} from './js/gaon-firebase-phone-login.mjs';
// 문자 인증 화면은 웹과 같은 코드를 쓴다. 확인값을 프로그램에 넘기는 부분만 다르다.
const loading=document.getElementById('phone-loading'),retry=document.getElementById('phone-retry'),root=document.getElementById('phone-login');
retry.addEventListener('click',()=>location.reload());
const login=mountFirebasePhoneLogin(root,{
 async exchange(idToken){
  const result=await window.gaonPhoneLogin.exchange(idToken);
  if(!result?.ok)throw Object.assign(Error(result?.message||'휴대전화 로그인을 완료하지 못했습니다. 다시 시도해 주세요.'),{status:result?.status});
  return result;
 },
 onSession(){}
});
if(await login.ready){loading.hidden=true;root.querySelector('input[name="phone"]')?.focus();}
else{loading.textContent='휴대전화 로그인을 준비하지 못했습니다. 인터넷 연결을 확인하고 다시 시도해 주세요.';retry.hidden=false;}
