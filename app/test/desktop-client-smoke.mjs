import {createRequire} from 'node:module';
import {mkdtemp,rm} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';

const require=createRequire(import.meta.url),executablePath=require('electron');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),profile=await mkdtemp(path.join(os.tmpdir(),'gaon-desktop-client-'));
try{
 // 2026-12-28 껐다 켜도 저장한 로그인을 읽는지 윈도에서 본다. stay 는 켜 둔 채 전원이 꺼진 것처럼 강제로 끝낸다.
 const launch=stay=>new Promise((resolve,reject)=>{
  const child=spawn(executablePath,[path.join(root,'app/desktop-client-main.mjs')],{cwd:root,env:{...process.env,GAON_DESKTOP_TEST_USER_DATA:profile,GAON_DESKTOP_SMOKE:'1',...(stay?{GAON_DESKTOP_SMOKE_STAY:'1'}:{})},stdio:['ignore','pipe','pipe']});let output='';
  const timer=setTimeout(()=>{child.kill();reject(Error('Electron setup smoke timed out'));},45000);
  const parse=()=>{const line=output.split('\n').find(value=>value.startsWith('__GAON_DESKTOP_SMOKE__')&&value.trimEnd().endsWith('}'));return line&&JSON.parse(line.slice('__GAON_DESKTOP_SMOKE__'.length));};let killed=null;
  child.stdout.on('data',chunk=>{output+=chunk;if(stay&&!killed){killed=parse()||null;if(killed)setTimeout(()=>child.kill('SIGKILL'),15000);}});child.stderr.on('data',chunk=>{output+=chunk;});child.on('error',reject);child.on('exit',code=>{clearTimeout(timer);if(killed)return resolve(killed);if(code!==0)return reject(Error(output||`Electron exited ${code}`));const result=parse();if(!result)return reject(Error('Smoke result missing\n'+output));resolve(result);});
 });
 const result=await launch(true),afterPowerOff=await launch(),afterQuit=await launch();
 assert.deepEqual({serverOrigin:result.state.serverOrigin,connected:result.state.connected,signedIn:result.state.signedIn},{serverOrigin:'https://gaon-erp-keelson.web.app',connected:false,signedIn:false});
 assert.deepEqual(result.bridge,{version:1,denied:true});
 if(process.platform==='win32'){assert.deepEqual(result.protectedStorage,{roundTrip:true,encrypted:true,restored:null});for(const again of [afterPowerOff,afterQuit])assert.deepEqual(again.protectedStorage,{roundTrip:true,encrypted:true,restored:true});}
 assert.deepEqual(result.security,{nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true});
 console.log(JSON.stringify({setup:true,ipc:true,cloudBridge:result.bridge,protectedStorage:result.protectedStorage,afterPowerOff:afterPowerOff.protectedStorage,afterQuit:afterQuit.protectedStorage,security:result.security}));
}finally{await rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:500});}
