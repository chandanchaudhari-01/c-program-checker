import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';

const port=18000+Math.floor(Math.random()*1000);
const server=spawn(process.execPath,['server.js'],{cwd:new URL('.',import.meta.url),stdio:'ignore',env:{...process.env,PORT:String(port),GEMINI_API_KEY:'',OPENROUTER_API_KEY:'',ALLOWED_ORIGINS:'http://localhost:8000'}});
const paidModelPort=port+1001;
const paidModelServer=spawn(process.execPath,['server.js'],{cwd:new URL('.',import.meta.url),stdio:'ignore',env:{...process.env,PORT:String(paidModelPort),GEMINI_API_KEY:'',OPENROUTER_API_KEY:'test-key-never-sent-to-client',OPENROUTER_MODEL:'vendor/paid-model',ALLOWED_ORIGINS:'http://localhost:8000'}});
const base=`http://127.0.0.1:${port}`;
const paidModelBase=`http://127.0.0.1:${paidModelPort}`;
async function waitUntilReady(){
  for(let i=0;i<40;i++){
    if(server.exitCode!==null)throw new Error(`Backend exited early with code ${server.exitCode}`);
    try{const response=await fetch(`${base}/health`);if(response.ok)return;}catch{}
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  throw new Error('Backend did not start in time.');
}
try{
  await waitUntilReady();
  for(let i=0;i<40;i++){
    if(paidModelServer.exitCode!==null)throw new Error(`Paid-model test backend exited early with code ${paidModelServer.exitCode}`);
    try{const response=await fetch(`${paidModelBase}/health`);if(response.ok)break;}catch{}
    if(i===39)throw new Error('Paid-model test backend did not start in time.');
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  const missingKey=await fetch(`${base}/api/generate`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question:'write a hello world program',language:'C'})});
  assert.equal(missingKey.status,503);
  assert.match((await missingKey.json()).error,/AI generation is not connected/);
  const invalidLanguage=await fetch(`${base}/api/generate`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question:'hello',language:'MadeUp'})});
  assert.equal(invalidLanguage.status,400);
  const paidModel=await fetch(`${paidModelBase}/api/generate`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question:'hello',language:'C'})});
  assert.equal(paidModel.status,503);
  const paidModelError=await paidModel.json();
  assert.match(paidModelError.error,/restricted to free models/);
  assert.doesNotMatch(JSON.stringify(paidModelError),/test-key-never-sent-to-client/);
  console.log('AI API checks passed: provider keys stay server-side and invalid languages are rejected.');
}finally{
  server.kill();
  paidModelServer.kill();
  await Promise.all([once(server,'exit').catch(()=>{}),once(paidModelServer,'exit').catch(()=>{})]);
}
