import { createCompiler } from '@live-codes/clang-wasm';

let compilerPromise;
let busy = false;

self.onmessage = async ({data}) => {
  if (!data || data.type !== 'run' || busy) return;
  busy = true;
  try {
    if (!compilerPromise) {
      const baseUrl = new URL('../clang/', import.meta.url).href;
      compilerPromise = createCompiler('c', {
        baseUrl,
        std: 'gnu17',
        compileArgs: ['-Wall', '-Wextra'],
        onProgress: progress => self.postMessage({type:'progress', id:data.id, progress})
      });
    }
    const compiler = await compilerPromise;
    const result = await compiler.run(data.source, data.stdin || '');
    const errors = Array.isArray(result.errors) ? result.errors : [];
    self.postMessage({
      type:'result', id:data.id, ready:true,
      ok:errors.length === 0 && result.exitCode !== null,
      stdout:result.stdout || '', stderr:result.stderr || '',
      output:result.output || '', errors,
      exitCode:result.exitCode, compileMs:result.compileMs, runMs:result.runMs
    });
  } catch (error) {
    compilerPromise = null;
    self.postMessage({type:'result', id:data.id, ready:false, ok:false, error:String(error?.message || error), errors:[String(error?.message || error)]});
  } finally {
    busy = false;
  }
};
