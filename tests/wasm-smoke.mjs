import assert from 'node:assert/strict';
import { createCompiler } from '@live-codes/clang-wasm';
import {formatGeneratedCode} from '../code-formatter.js';

const compiler = await createCompiler('c', {std:'gnu17', compileArgs:['-Wall','-Wextra']});
const hello = await compiler.run('#include <stdio.h>\nint main(void) { puts("Hello, WASM!"); return 0; }');
assert.equal(hello.exitCode, 0);
assert.equal(hello.stdout.trim(), 'Hello, WASM!');

const input = await compiler.run('#include <stdio.h>\nint main(void) { int n=0; if(scanf("%d", &n)!=1) return 2; printf("twice=%d\\n", n*2); return 0; }', '21\n');
assert.equal(input.exitCode, 0);
assert.equal(input.stdout.trim(), 'twice=42');

const broken = await compiler.run('#include <stdio.h>\nint main(void) { puts("missing semicolon") return 0; }');
assert.equal(broken.exitCode, null);
assert.match(broken.errors.join('\n'), /error:|expected/i);

await compiler.dispose();
const temperature=formatGeneratedCode('#include <stdio.h> int main(){float c,f;printf("Enter temperature in Celsius: ");scanf("%f",&c);f=(c*9/5)+32;printf("Temperature in Fahrenheit = %.2f\\n",f);return 0;}','c');
const formattedCompiler=await createCompiler('c',{std:'gnu17',compileArgs:['-Wall','-Wextra']});
const formattedRun=await formattedCompiler.run(temperature,'25\n');
assert.equal(formattedRun.exitCode,0);
assert.match(formattedRun.stdout,/Temperature in Fahrenheit = 77\.00/);
await formattedCompiler.dispose();
console.log('WASM smoke checks passed: output, stdin, compiler diagnostics, and formatted temperature program.');
