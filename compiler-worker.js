import {createToolchain,CLANG_DRIVER_DEFAULT_ARGS,compilerDiagnostics} from '@live-codes/clang-wasm/toolchain';

let toolchainPromise,pyodidePromise,cachedSource=null,cachedLanguage=null,cachedArtifact=null;
let busy=false,activeRequestId=0,activeLanguage='c';
const INPUT_NEEDED='CLAB_INPUT_NEEDED';
const CONSOLE_SHIM='\n#include <stdio.h>\n__attribute__((constructor)) static void clab_make_stdout_interactive(void) { setvbuf(stdout, NULL, _IONBF, 0); }\n';

function ensureToolchain(){
  if(!toolchainPromise){
    const baseUrl=new URL('../clang/',import.meta.url).href;
    toolchainPromise=createToolchain({baseUrl,onProgress:progress=>self.postMessage({type:'progress',id:activeRequestId,language:activeLanguage,progress})});
  }
  return toolchainPromise;
}
async function runCppFamily(data,toolchain){
  const language=data.language==='cpp'?'CPP':'C',fileName=data.language==='cpp'?'main.cpp':'main.c';
  if(cachedSource!==data.source||cachedLanguage!==data.language||!cachedArtifact){
    self.postMessage({type:'phase',id:data.id,language:data.language,phase:'compiling'});
    const stdFlag=data.language==='cpp'?'-std=gnu++20':'-std=gnu17';
    const built=await toolchain.lock(()=>toolchain.captureCompilerOutput(()=>toolchain.runtime.compileArtifact(data.source+CONSOLE_SHIM,{language,fileName,compileArgs:[...CLANG_DRIVER_DEFAULT_ARGS,stdFlag,'-Wall','-Wextra']})));
    if(built.error){const errors=compilerDiagnostics(built.raw);return {ok:false,error:built.raw||String(built.error),errors:errors.length?errors:[String(built.error?.message||built.error)]};}
    cachedSource=data.source;cachedLanguage=data.language;cachedArtifact=built.result;
  }
  const output=[],bytes=new TextEncoder().encode(data.stdin||'');let bytesSent=false;
  self.postMessage({type:'phase',id:data.id,language:data.language,phase:'running'});
  const stdin=()=>{if(!bytesSent){bytesSent=true;if(bytes.length)return bytes;}if(data.endOfInput)return null;throw new Error(INPUT_NEEDED);};
  try{
    const result=await toolchain.lock(()=>toolchain.execute(cachedArtifact,{stdin,stdout:chunk=>output.push(String(chunk)),stderr:chunk=>output.push(String(chunk))}));
    return {ok:true,ready:true,output:output.join(''),stdout:output.join(''),stderr:'',exitCode:result.exitCode};
  }catch(error){
    if(String(error?.message||error).includes(INPUT_NEEDED))return {ok:true,ready:true,inputNeeded:true,output:output.join(''),stdout:output.join(''),stderr:'',exitCode:null};
    throw error;
  }
}
async function runPython(data){
  const pyodide=await ensurePython(data.id),output=[];
  pyodide.setStdout({raw:byte=>output.push(String.fromCharCode(byte))});
  pyodide.setStderr({raw:byte=>output.push(String.fromCharCode(byte))});
  self.postMessage({type:'phase',id:data.id,language:'python',phase:'running'});
  const inputs=(data.stdin||'').split('\n');if(inputs.at(-1)==='')inputs.pop();
  const queueLiteral=JSON.stringify(inputs);
  const source=`import builtins\n__clab_queue=${queueLiteral}\nclass __ClabNeedInput(Exception): pass\ndef __clab_input(prompt=''):\n    if prompt: print(prompt, end='', flush=True)\n    if not __clab_queue: raise __ClabNeedInput('CLAB_INPUT_NEEDED')\n    return __clab_queue.pop(0)\nbuiltins.input=__clab_input\n__clab_scope={'__name__':'__main__'}\nexec(compile(${JSON.stringify(data.source)}, '<main.py>', 'exec'), __clab_scope)\n`;
  try{await pyodide.runPythonAsync(source);return {ok:true,ready:true,output:output.join(''),stdout:output.join(''),stderr:'',exitCode:0};}
  catch(error){
    const message=String(error?.message||error);
    if(message.includes('CLAB_INPUT_NEEDED'))return {ok:true,ready:true,inputNeeded:true,output:output.join(''),stdout:output.join(''),stderr:'',exitCode:null};
    return {ok:false,ready:true,error:message,errors:[message],output:output.join(''),stdout:output.join(''),stderr:'',exitCode:1};
  }
}
function ensurePython(id=0){
  if(!pyodidePromise){
    self.postMessage({type:'progress',id,language:'python',progress:.05});
    pyodidePromise=(async()=>{
      const pyodideUrl='https://cdn.jsdelivr.net/pyodide/v314.0.8/full/pyodide.mjs';
      const {loadPyodide}=await import(/* @vite-ignore */ pyodideUrl);
      return loadPyodide({indexURL:'https://cdn.jsdelivr.net/pyodide/v314.0.8/full/'});
    })();
  }
  return pyodidePromise.then(runtime=>{self.postMessage({type:'progress',id,language:'python',progress:1});return runtime;});
}
self.onmessage=async({data})=>{
  if(!data)return;
  if(data.type==='init-python'){
    try{await ensurePython();self.postMessage({type:'ready',id:0,language:'python'});}catch(error){pyodidePromise=null;self.postMessage({type:'init-error',id:0,language:'python',error:String(error?.message||error)});}return;
  }
  if(data.type==='init'){
    activeRequestId=0;activeLanguage='c';
    try{await ensureToolchain();self.postMessage({type:'ready',id:0,language:'c'});}catch(error){toolchainPromise=null;self.postMessage({type:'init-error',id:0,language:'c',error:String(error?.message||error)});}return;
  }
  if(data.type!=='run'||busy)return;
  busy=true;activeRequestId=data.id;activeLanguage=data.language||'c';
  try{
    let result;
    if(activeLanguage==='python')result=await runPython(data);
    else result=await runCppFamily(data,await ensureToolchain());
    self.postMessage({type:'result',id:data.id,language:activeLanguage,...result});
  }catch(error){
    if(activeLanguage==='python')pyodidePromise=null;else{toolchainPromise=null;cachedArtifact=null;cachedSource=null;cachedLanguage=null;}
    self.postMessage({type:'result',id:data.id,language:activeLanguage,ready:false,ok:false,error:String(error?.message||error),errors:[String(error?.message||error)]});
  }finally{busy=false;activeRequestId=0;}
};
