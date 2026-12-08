import assert from 'node:assert/strict';
import {createToolchain,CLANG_DRIVER_DEFAULT_ARGS} from '@live-codes/clang-wasm/toolchain';

const toolchain=await createToolchain();
const source='#include <stdio.h>\nint main(void){int n;printf("Enter a number: ");if(scanf("%d",&n)!=1)return 1;printf("twice=%d\\n",n*2);return 0;}\n#include <stdio.h>\n__attribute__((constructor)) static void clab_make_stdout_interactive(void){setvbuf(stdout,NULL,_IONBF,0);}\n';
const built=await toolchain.lock(()=>toolchain.captureCompilerOutput(()=>toolchain.runtime.compileArtifact(source,{language:'C',fileName:'main.c',compileArgs:[...CLANG_DRIVER_DEFAULT_ARGS,'-std=gnu17','-Wall','-Wextra']})));
assert.equal(built.error,null, built.error?.message);

let prompt='';
await assert.rejects(()=>toolchain.lock(()=>toolchain.execute(built.result,{stdin:()=>{throw new Error('CLAB_INPUT_NEEDED')},stdout:chunk=>prompt+=chunk,stderr:chunk=>prompt+=chunk})),/CLAB_INPUT_NEEDED/);
assert.equal(prompt,'Enter a number: ');

let sent=false, output='';
const answer=new TextEncoder().encode('21\n');
const result=await toolchain.lock(()=>toolchain.execute(built.result,{stdin:()=>{if(!sent){sent=true;return answer;}throw new Error('CLAB_INPUT_NEEDED');},stdout:chunk=>output+=chunk,stderr:chunk=>output+=chunk}));
assert.equal(result.exitCode,0);
assert.equal(output,'Enter a number: twice=42\n');

const cppSource='#include <iostream>\nint main(){int n;std::cout<<"Enter a number: ";if(!(std::cin>>n))return 1;std::cout<<"twice="<<n*2<<"\\n";return 0;}\n';
const cppBuilt=await toolchain.lock(()=>toolchain.captureCompilerOutput(()=>toolchain.runtime.compileArtifact(cppSource,{language:'CPP',fileName:'main.cpp',compileArgs:[...CLANG_DRIVER_DEFAULT_ARGS,'-std=gnu++20','-Wall','-Wextra']})));
assert.equal(cppBuilt.error,null,cppBuilt.error?.message);
output='';
const cppResult=await toolchain.lock(()=>toolchain.execute(cppBuilt.result,{stdin:()=>new TextEncoder().encode('21\n'),stdout:chunk=>output+=chunk,stderr:chunk=>output+=chunk}));
assert.equal(cppResult.exitCode,0);
assert.equal(output,'Enter a number: twice=42\n');
await toolchain.dispose();
console.log('Inline console checks passed for C input and C++ compilation/execution.');
