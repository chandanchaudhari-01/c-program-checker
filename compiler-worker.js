import { createToolchain, CLANG_DRIVER_DEFAULT_ARGS, compilerDiagnostics } from '@live-codes/clang-wasm/toolchain';

let toolchainPromise;
let cachedSource = null;
let cachedArtifact = null;
let busy = false;
const INPUT_NEEDED = 'CLAB_INPUT_NEEDED';
const CONSOLE_SHIM = '\n#include <stdio.h>\n__attribute__((constructor)) static void clab_make_stdout_interactive(void) { setvbuf(stdout, NULL, _IONBF, 0); }\n';

self.onmessage = async ({data}) => {
  if (!data || data.type !== 'run' || busy) return;
  busy = true;
  try {
    if (!toolchainPromise) {
      const baseUrl = new URL('../clang/', import.meta.url).href;
      toolchainPromise = createToolchain({baseUrl,onProgress:progress=>self.postMessage({type:'progress',id:data.id,progress})});
    }
    const toolchain = await toolchainPromise;
    if (cachedSource !== data.source || !cachedArtifact) {
      const built = await toolchain.lock(() => toolchain.captureCompilerOutput(() => toolchain.runtime.compileArtifact(data.source + CONSOLE_SHIM, {
        language:'C',fileName:'main.c',compileArgs:[...CLANG_DRIVER_DEFAULT_ARGS,'-std=gnu17','-Wall','-Wextra']
      })));
      if (built.error) {
        const errors = compilerDiagnostics(built.raw);
        self.postMessage({type:'result',id:data.id,ready:true,ok:false,errors:errors.length?errors:[String(built.error?.message||built.error)],error:built.raw||String(built.error)});
        return;
      }
      cachedSource=data.source;
      cachedArtifact=built.result;
    }

    const output=[];
    const bytes=new TextEncoder().encode(data.stdin||'');
    let bytesSent=false;
    const stdin=()=>{
      if (!bytesSent) { bytesSent=true; if(bytes.length) return bytes; }
      if (data.endOfInput) return null;
      throw new Error(INPUT_NEEDED);
    };
    try {
      const result=await toolchain.lock(()=>toolchain.execute(cachedArtifact,{stdin,stdout:chunk=>output.push(String(chunk)),stderr:chunk=>output.push(String(chunk))}));
      self.postMessage({type:'result',id:data.id,ready:true,ok:true,inputNeeded:false,output:output.join(''),stdout:output.join(''),stderr:'',exitCode:result.exitCode,runMs:result.runMs});
    } catch(error) {
      if(String(error?.message||error).includes(INPUT_NEEDED)) {
        self.postMessage({type:'result',id:data.id,ready:true,ok:true,inputNeeded:true,output:output.join(''),stdout:output.join(''),stderr:'',exitCode:null});
      } else throw error;
    }
  } catch (error) {
    toolchainPromise = null; cachedSource=null; cachedArtifact=null;
    self.postMessage({type:'result',id:data.id,ready:false,ok:false,error:String(error?.message||error),errors:[String(error?.message||error)]});
  } finally {
    busy = false;
  }
};
