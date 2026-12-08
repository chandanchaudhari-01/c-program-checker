import assert from 'node:assert/strict';
import {formatGeneratedCode} from '../code-formatter.js';

const compact='#include <stdio.h> int main(){float c,f;printf("Enter temperature in Celsius: ");scanf("%f",&c);f=(c*9/5)+32;printf("Temperature in Fahrenheit = %.2f\\n",f);return 0;}';
const formatted=formatGeneratedCode(compact,'c');
assert.equal(formatted,`#include <stdio.h>

int main()
{
    float c, f;
    printf("Enter temperature in Celsius: ");
    scanf("%f", &c);
    f = (c * 9 / 5) + 32;
    printf("Temperature in Fahrenheit = %.2f\\n", f);
    return 0;
}`);
assert.equal(formatGeneratedCode('print("Hello, world!")','python'),'print("Hello, world!")');
const compactEvenOdd='#include <stdio.h> int main(void){int n;printf("Enter an integer: ");if(scanf("%d",&n)!=1)return 1;printf("%d is %s\\n",n,n%2==0?"even":"odd");return 0;}';
const expectedEvenOdd=[
  '#include <stdio.h>',
  '',
  'int main(void)',
  '{',
  '    int n;',
  '    printf("Enter an integer: ");',
  '    if (scanf("%d", &n) != 1) {',
  '        return 1;',
  '    }',
  '    printf("%d is %s\\n", n, n % 2 == 0 ? "even" : "odd");',
  '    return 0;',
  '}'
].join('\n');
assert.equal(formatGeneratedCode(compactEvenOdd,'c'),expectedEvenOdd);
console.log('Generated-code formatting checks passed.');
