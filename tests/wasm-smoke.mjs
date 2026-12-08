import assert from 'node:assert/strict';
import { createCompiler } from '@live-codes/clang-wasm';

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
console.log('WASM smoke checks passed: output, stdin, and compiler diagnostics.');
