import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';

const port=18000+Math.floor(Math.random()*1000);
const server=spawn(process.execPath,['server.js'],{cwd:new URL('.',import.meta.url),stdio:'ignore',env:{...process.env,PORT:String(port),GEMINI_API_KEY:'',ALLOWED_ORIGINS:'http://localhost:8000'}});
const base=`http://127.0.0.1:${port}`;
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
  const missingKey=await fetch(`${base}/api/generate`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question:'write a hello world program',language:'C'})});
  assert.equal(missingKey.status,503);
  assert.match((await missingKey.json()).error,/Gemini is not connected/);
  const invalidLanguage=await fetch(`${base}/api/generate`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question:'hello',language:'MadeUp'})});
  assert.equal(invalidLanguage.status,400);
  console.log('Gemini API checks passed: key stays server-side and invalid languages are rejected.');
}finally{
  server.kill();
  await once(server,'exit').catch(()=>{});
}
