// 프로그램을 실제로 띄워 로그인 버튼을 눌러 본다. 진짜 서버·구글·문자에는 닿지 않는다(휴대전화 창의 화면만 연다).
import {createRequire} from 'node:module';
import {mkdtemp,rm} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const executablePath=createRequire(import.meta.url)('electron'),here=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(here,'../..'),profile=await mkdtemp(path.join(os.tmpdir(),'gaon-login-flow-'));
try{
 const steps=await new Promise((resolve,reject)=>{
  const child=spawn(executablePath,['--use-mock-keychain','-r',path.join(here,'desktop-login-flow-hook.cjs'),path.join(root,'app/desktop-client-main.mjs')],{cwd:root,env:{...process.env,GAON_DESKTOP_TEST_USER_DATA:profile},stdio:['ignore','pipe','pipe']});let output='';
  const timer=setTimeout(()=>{child.kill();reject(Error('로그인 흐름 시험이 90초 안에 끝나지 않았습니다.\n'+output.slice(-2000)));},90000);
  for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>{output+=chunk;});child.on('error',reject);
  child.on('exit',code=>{clearTimeout(timer);const line=output.split('\n').find(text=>text.startsWith('__GAON_LOGIN_FLOW__'));if(code!==0||!line)return reject(Error(output.slice(-2000)||'Electron '+code));resolve(JSON.parse(line.slice('__GAON_LOGIN_FLOW__'.length)));});
 });
 for(const step of steps)console.log(...step);
}finally{await rm(profile,{recursive:true,force:true});}
