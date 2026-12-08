import {formatGeneratedCode} from './code-formatter.js';

let wasmWorker;
const apiBase=(document.querySelector('meta[name="c-checker-api"]')?.content||'').trim().replace(/\/$/,'');
let wasmReady = false;
let pythonReady = false;
const runtimeWaiters = new Map();
let wasmSequence = 0;
const wasmPending = new Map();

function getWasmWorker() {
  if (wasmWorker) return wasmWorker;
  wasmWorker = new Worker(new URL('./compiler-worker.js', import.meta.url), {type:'module'});
  wasmWorker.onmessage = ({data}) => {
    if(data.type==='phase'){
      const pending=wasmPending.get(data.id);
      if(pending){
        clearTimeout(pending.timer);
        const compiling=data.phase==='compiling';
        pending.timer=setTimeout(()=>failWasmRun(data.id,compiling?'Compilation is taking too long. Try a smaller program.':'Your program ran for too long and was stopped.'),compiling?60000:12000);
      }
      document.querySelector('#mode-label').textContent=data.phase==='compiling'?'Compiling':'Running';
      statusEl.firstElementChild.lastChild.textContent=data.phase==='compiling'?' COMPILING':' RUNNING';
      return;
    }
    if(data.type==='progress'){
      document.querySelector('#mode-label').textContent=data.language==='python'?`Loading Python ${Math.round(data.progress*100)}%`:`Loading compiler ${Math.round(data.progress*100)}%`;
      const pending=wasmPending.get(data.id);
      if(pending&&data.progress>=1){clearTimeout(pending.timer);pending.timer=setTimeout(()=>failWasmRun(data.id,'The program exceeded the 12 second run limit.'),12000);}
      return;
    }
    if(data.type==='ready'){
      const runtime=data.language==='python'?'python':'c';
      if(runtime==='python')pythonReady=true;else wasmReady=true;
      document.querySelector('#mode-label').textContent='Ready';
      runtimeWaiters.get(runtime)?.resolve();runtimeWaiters.delete(runtime);return;
    }
    if(data.type==='init-error'){
      const runtime=data.language==='python'?'python':'c';
      document.querySelector('#mode-label').textContent='Setup needed';
      runtimeWaiters.get(runtime)?.reject(new Error(data.error||'Could not prepare the browser runtime.'));
      runtimeWaiters.delete(runtime);return;
    }
    const pending = wasmPending.get(data.id);
    if (!pending) return;
    if(data.language==='python')pythonReady=pythonReady||data.ready||data.ok;
    else wasmReady=wasmReady||data.ready||data.ok;
    clearTimeout(pending.timer); wasmPending.delete(data.id);
    document.querySelector('#mode-label').textContent = 'Ready';
    if (!data.ok) {
      const diagnosticText = (data.errors || []).join('\n') || data.error || 'Compilation failed.';
      const match = diagnosticText.match(/main\.c:(\d+):(\d+):\s*(?:fatal )?error:\s*([^\n]+)/i);
      pending.resolve({ok:false,error:diagnosticText,diagnostic:match?{line:Number(match[1]),column:Number(match[2]),message:match[3]}:diagnosticText});
    } else {
      pending.resolve({ok:true,stdout:data.stdout || data.output || '',stderr:data.stderr || '',output:data.output || data.stdout || '',inputNeeded:!!data.inputNeeded,exitCode:data.exitCode ?? 0});
    }
  };
  wasmWorker.onerror = event => {
    const message=event.message||'The program setup stopped unexpectedly. Please reload the page and try again.';
    for(const waiter of runtimeWaiters.values())waiter.reject(new Error(message));
    runtimeWaiters.clear();wasmReady=false;pythonReady=false;
    for (const [id] of wasmPending) failWasmRun(id,message);
  };
  return wasmWorker;
}
function failWasmRun(id, message) {
  const pending=wasmPending.get(id); if(!pending)return;
  clearTimeout(pending.timer);wasmPending.delete(id);wasmWorker?.terminate();wasmWorker=null;wasmReady=false;pythonReady=false;
  document.querySelector('#mode-label').textContent='Browser WASM';
  pending.resolve({ok:false,error:message,diagnostic:message});
}
function waitForRuntime(language='c'){
  const runtime=language==='python'?'python':'c';
  const ready=runtime==='python'?pythonReady:wasmReady;
  if(ready)return Promise.resolve();
  if(!runtimeWaiters.has(runtime)){
    let resolve,reject;
    const promise=new Promise((res,rej)=>{resolve=res;reject=rej;});
    runtimeWaiters.set(runtime,{promise,resolve,reject});
    try{getWasmWorker().postMessage({type:runtime==='python'?'init-python':'init'});}catch(error){runtimeWaiters.delete(runtime);reject(error);}
  }
  const promise=runtimeWaiters.get(runtime)?.promise;
  if(!promise)return Promise.reject(new Error('Could not start the program runtime.'));
  return new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Setup is taking longer than expected. Check your connection and try again.')),120000);promise.then(value=>{clearTimeout(timer);resolve(value);},error=>{clearTimeout(timer);reject(error);});});
}
function runInBrowserWasm(source, stdin, endOfInput = false, language = 'c') {
  const id=++wasmSequence;
  return new Promise(resolve=>{
    const pending={resolve,timer:setTimeout(()=>failWasmRun(id,'The compiler is taking too long to respond. Check your connection and try again.'),60000)};
    wasmPending.set(id,pending);
    try { getWasmWorker().postMessage({type:'run',id,source,stdin,endOfInput,language}); }
    catch(error) { failWasmRun(id,error.message || 'Could not start the compiler worker.'); }
  });
}
window.CLabCompiler = {run:runInBrowserWasm};

const STARTER = `#include <stdio.h>

int main(void) {
    printf("Hello, world!\\n");
    return 0;
}`;
const SAMPLES = {
  hello: STARTER,
  sum: `#include <stdio.h>

int main(void) {
    int first = 12;
    int second = 8;
    printf("The sum is %d\\n", first + second);
    return 0;
}`,
  loop: `#include <stdio.h>

int main(void) {
    for (int i = 1; i <= 5; i++) {
        printf("Count: %d\\n", i);
    }
    return 0;
}`
};
function starterForLanguage(language){
  const starters={
    c:STARTER,cpp:'#include <iostream>\nusing namespace std;\nint main() {\n    cout << "Hello, world!" << endl;\n    return 0;\n}',
    python:'print("Hello, world!")',java:'public class Main {\n    public static void main(String[] args) {\n        System.out.println("Hello, world!");\n    }\n}',
    php:'<?php\necho "Hello, world!\\n";\n?>',javascript:'console.log("Hello, world!");',typescript:'console.log("Hello, world!");',
    go:'package main\nimport "fmt"\nfunc main() {\n    fmt.Println("Hello, world!")\n}',rust:'fn main() {\n    println!("Hello, world!");\n}',
    csharp:'using System;\nclass Program {\n    static void Main() {\n        Console.WriteLine("Hello, world!");\n    }\n}',ruby:'puts "Hello, world!"'
  };return starters[language]||STARTER;
}
function sampleForLanguage(language,kind){
  if(language==='c')return SAMPLES[kind];
  if(language==='cpp')return kind==='sum'?'#include <iostream>\nusing namespace std;\nint main() { int a=12, b=8; cout << "The sum is " << a+b << endl; return 0; }':kind==='loop'?'#include <iostream>\nusing namespace std;\nint main() { for(int i=1;i<=5;i++) cout << "Count: " << i << endl; return 0; }':starterForLanguage(language);
  if(language==='python')return kind==='sum'?'first, second = 12, 8\nprint("The sum is", first + second)':kind==='loop'?'for i in range(1, 6):\n    print("Count:", i)':starterForLanguage(language);
  if(language==='java')return kind==='sum'?'public class Main { public static void main(String[] args) { int first=12, second=8; System.out.println("The sum is " + (first+second)); } }':kind==='loop'?'public class Main { public static void main(String[] args) { for(int i=1;i<=5;i++) System.out.println("Count: " + i); } }':starterForLanguage(language);
  if(language==='php')return kind==='sum'?'<?php\n$first=12; $second=8; echo "The sum is ".($first+$second)."\\n";':kind==='loop'?'<?php\nfor ($i=1; $i<=5; $i++) echo "Count: $i\\n";':starterForLanguage(language);
  if(language==='javascript'||language==='typescript')return kind==='sum'?'const first=12, second=8;\nconsole.log("The sum is", first + second);':kind==='loop'?'for(let i=1;i<=5;i++) console.log("Count:", i);':starterForLanguage(language);
  if(language==='go')return kind==='sum'?'package main\nimport "fmt"\nfunc main(){ first,second:=12,8; fmt.Println("The sum is",first+second) }':kind==='loop'?'package main\nimport "fmt"\nfunc main(){ for i:=1;i<=5;i++ { fmt.Println("Count:",i) } }':starterForLanguage(language);
  if(language==='rust')return kind==='sum'?'fn main() { let (a,b)=(12,8); println!("The sum is {}",a+b); }':kind==='loop'?'fn main() { for i in 1..=5 { println!("Count: {}",i); } }':starterForLanguage(language);
  if(language==='csharp')return kind==='sum'?'using System; class Program { static void Main() { int a=12,b=8; Console.WriteLine("The sum is " + (a+b)); } }':kind==='loop'?'using System; class Program { static void Main() { for(int i=1;i<=5;i++) Console.WriteLine("Count: " + i); } }':starterForLanguage(language);
  if(language==='ruby')return kind==='sum'?'first, second = 12, 8\nputs "The sum is #{first + second}"':kind==='loop'?'(1..5).each { |i| puts "Count: #{i}" }':starterForLanguage(language);
  return starterForLanguage(language);
}
const codeEl = document.querySelector('#code');
const languageEl=document.querySelector('#language');
const questionEl=document.querySelector('#program-question');
const outEl = document.querySelector('#output');
const outputTextEl = document.createElement('span');
const terminalRow = document.querySelector('#terminal-input-row');
const terminalInput = document.querySelector('#terminal-input');
const diagEl = document.querySelector('#diagnostics');
const statusEl = document.querySelector('#console-status');
let toastTimer;
let compileInProgress = false;
let latestConsole = null;
let studentName = (()=>{try{return sessionStorage.getItem('clab-student-name')||'';}catch{return '';}})();
const languageExt={c:'c',cpp:'cpp',python:'py',java:'java',php:'php',javascript:'js',typescript:'ts',go:'go',rust:'rs',csharp:'cs',ruby:'rb'};
let activeLanguage='c';
const codeByLanguage={c:STARTER};
document.querySelector('#generate-note').textContent=apiBase?'Describe any program, then choose Make my program.':'Try a common example, or connect an AI service to make a program from any question.';

function refreshEditor() {
  const lines = codeEl.value.split('\n').length;
  document.querySelector('#line-numbers').textContent = Array.from({length: lines}, (_, i) => i + 1).join('\n');
  document.querySelector('#line-count').textContent = `${lines} ${lines === 1 ? 'line' : 'lines'}`;
  document.querySelector('#char-count').textContent = `${codeEl.value.length} characters`;
}
function toast(message) {
  const node = document.querySelector('#toast'); node.textContent = message; node.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => node.classList.remove('show'), 2200);
}
function setOutput(text, kind = 'normal') {
  outEl.replaceChildren();
  outputTextEl.className = kind === 'error' ? 'stderr' : 'output-line'; outputTextEl.textContent = text;
  outEl.append(outputTextEl); terminalRow.hidden=true; outEl.scrollTop = 0;
}
function setProgramOutput(stdout) {
  outEl.replaceChildren();
  outputTextEl.className='output-line'; outputTextEl.textContent=stdout||'';
  outEl.append(outputTextEl); if(!terminalRow.hidden) outEl.append(terminalRow); outEl.scrollTop=outEl.scrollHeight;
}
function requestConsoleInput(){
  terminalRow.hidden=false; outEl.append(terminalRow); terminalInput.value=''; terminalInput.style.width='2ch'; terminalInput.focus();
  return new Promise(resolve=>{
    const finish=(eof=false)=>{terminalRow.hidden=true;terminalRow.removeEventListener('submit',submit);document.querySelector('#terminal-eof').removeEventListener('click',end);resolve({line:terminalInput.value,eof});};
    const submit=event=>{event.preventDefault();finish(false);}; const end=()=>finish(true);
    terminalRow.addEventListener('submit',submit,{once:true});document.querySelector('#terminal-eof').addEventListener('click',end,{once:true});
  });
}
terminalInput.addEventListener('input',()=>{terminalInput.style.width=`${Math.max(2,terminalInput.value.length+1)}ch`;});
function wrapCanvasText(ctx, text, maxWidth) {
  const result = [];
  for (const sourceLine of String(text).replace(/\r\n?/g, '\n').split('\n')) {
    if (!sourceLine) { result.push(''); continue; }
    let line = '';
    for (const word of sourceLine.split(/(\s+)/)) {
      if (!word) continue;
      if (line && ctx.measureText(line + word).width > maxWidth) {
        result.push(line); line = word.trimStart();
      } else if (!line && ctx.measureText(word).width > maxWidth) {
        let part = '';
        for (const char of word) { if (part && ctx.measureText(part + char).width > maxWidth) { result.push(part); part = ''; } part += char; }
        line = part;
      } else line += word;
    }
    result.push(line);
  }
  return result;
}
function downloadConsoleJpg() {
  if (!latestConsole) return;
  const width=1184,scale=2,margin=4,titleHeight=32,padX=14,padY=12,lineHeight=27;
  const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d'),innerWidth=width-margin*2,textWidth=innerWidth-padX*2;
  ctx.font='16px Consolas, "Courier New", monospace';
  const lines=wrapCanvasText(ctx,latestConsole.stdout||'(program produced no text output)',textWidth).slice(0,330);
  const height=Math.max(276,margin*2+titleHeight+padY*2+lines.length*lineHeight+8);
  canvas.width=width*scale;canvas.height=height*scale;ctx.scale(scale,scale);
  ctx.fillStyle='#c7c7c7';ctx.fillRect(0,0,width,height);ctx.strokeStyle='#707070';ctx.strokeRect(.5,.5,width-1,height-1);
  ctx.fillStyle='#e8e8e8';ctx.fillRect(margin,margin,innerWidth,titleHeight);
  ctx.fillStyle='#111';ctx.font='16px Consolas, "Courier New", monospace';ctx.textAlign='left';
  ctx.fillText(latestConsole.windowTitle||'C:\\Users\\Student\\Documents\\main.exe',margin+9,margin+22);
  ['−','□','×'].forEach((g,i)=>{const x=width-margin-84+i*28;ctx.fillStyle=i===2?'#e81123':'#e8e8e8';ctx.fillRect(x,margin,28,titleHeight);ctx.fillStyle=i===2?'#fff':'#222';ctx.font='14px Arial';ctx.textAlign='center';ctx.fillText(g,x+14,margin+21);});
  const bodyY=margin+titleHeight,bodyHeight=height-bodyY-margin;ctx.fillStyle='#1e1e1e';ctx.fillRect(margin,bodyY,innerWidth,bodyHeight);
  ctx.font='16px Consolas, "Courier New", monospace';ctx.textAlign='left';ctx.fillStyle='#c7c7c7';
  let y=bodyY+padY+18;for(const line of lines){ctx.fillText(line,margin+padX,y);y+=lineHeight;}
  const link = document.createElement('a'); link.download = 'c-program-output.jpg'; link.href = canvas.toDataURL('image/jpeg',0.94); link.click();
}
function explain(source, diagnostic) {
  const content = document.querySelector('#diagnostics-content');
  content.replaceChildren();
  const explanation = ruleExplanation(source, diagnostic);
  if (diagnostic?.line) {
    const line = document.createElement('div'); line.className = 'line'; line.textContent = `Around line ${diagnostic.line}`; content.append(line);
  }
  const problem = document.createElement('p'); problem.innerHTML = `<strong>What happened:</strong> ${escapeHTML(explanation.problem)}`;
  const why = document.createElement('p'); why.innerHTML = `<strong>Why:</strong> ${escapeHTML(explanation.why)}`;
  content.append(problem, why);
  if (explanation.fix) { const fix = document.createElement('p'); fix.innerHTML = `<strong>Try this:</strong> ${escapeHTML(explanation.fix)}`; content.append(fix); }
  if (diagnostic?.message) { const raw = document.createElement('p'); raw.innerHTML = `<strong>Compiler says:</strong> ${escapeHTML(diagnostic.message)}`; content.append(raw); }
  diagEl.hidden = false;
}
function ruleExplanation(source, diagnostic) {
  const text = `${diagnostic?.message || diagnostic || ''} ${source}`.toLowerCase();
  if (/expected ['‘`]?;|missing semicolon|semicolon/.test(text)) return {problem:'A statement may be missing its semicolon.',why:'In C, most statements end with a semicolon so the compiler knows where one instruction stops.',fix:'Add ; at the end of the indicated statement.'};
  if (/expected ['‘`]?\)|parenthesis|before .*\)/.test(text)) return {problem:'A closing parenthesis may be missing.',why:'Every opening ( needs a matching ) in a function call or condition.',fix:'Check the parentheses on the reported line.'};
  if (/undeclared|not declared/.test(text)) return {problem:'A name is used before it has been declared.',why:'C needs to know a variable’s type and name before the program uses it.',fix:'Declare the variable first, for example int count = 0;'};
  if (/undefined reference|linker/.test(text)) return {problem:'The compiler could not find a function implementation.',why:'A function may be misspelled or its required library may be missing.',fix:'Check the spelling and include the right header, such as #include <stdio.h>.'};
  if (/expected.*(expression|declaration)|syntax error/.test(text)) return {problem:'There is a syntax issue near the compiler’s indicated location.',why:'C follows strict grammar. A typo, missing brace, quote, or punctuation mark can make later lines hard to parse.',fix:'Inspect the indicated line and the line just above it for unmatched { }, ( ), quotes, or a missing semicolon.'};
  if (/no main|undefined reference to `?main/.test(text)) return {problem:'The program needs a main function.',why:'Execution of a C program starts at int main(void) or int main().',fix:'Add a main function and put the program statements inside its braces.'};
  return {problem:'The compiler could not build this program.',why:'Compiler messages point to the first place the code no longer matches C syntax or a required symbol is missing.',fix:'Read the first diagnostic, check that line and the one above it, then compile again.'};
}
function escapeHTML(value) { return String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function staticSafetyProblem(source) {
  if (source.length > 50000) return 'This editor accepts up to 50,000 characters at a time.';
  return null;
}
let resolveNamePrompt=null;
function ensureStudentName(){
  if(studentName)return Promise.resolve(studentName);
  const dialog=document.querySelector('#student-name-dialog'),field=document.querySelector('#student-name-field');
  return new Promise(resolve=>{resolveNamePrompt=resolve;field.value='';dialog.showModal();field.focus();});
}
function finishNamePrompt(value){
  if(value){studentName=value.trim().replace(/[\r\n\t]/g,' ').slice(0,80);try{sessionStorage.setItem('clab-student-name',studentName);}catch{}}
  const resolve=resolveNamePrompt;resolveNamePrompt=null;if(resolve)resolve(studentName||null);
}
document.querySelector('#student-name-form').addEventListener('submit',event=>{event.preventDefault();const value=document.querySelector('#student-name-field').value.trim();if(!value)return;finishNamePrompt(value);document.querySelector('#student-name-dialog').close();});
document.querySelector('#cancel-name').addEventListener('click',()=>{finishNamePrompt('');document.querySelector('#student-name-dialog').close();});
document.querySelector('#student-name-dialog').addEventListener('cancel',()=>{finishNamePrompt('');});
document.querySelector('#change-name').addEventListener('click',()=>{studentName='';try{sessionStorage.removeItem('clab-student-name');}catch{}document.querySelector('#student-name-dialog').showModal();document.querySelector('#student-name-field').focus();});

function localProgramFromQuestion(question,language){
  const q=question.toLowerCase();let intent='';
  if(/even|odd/.test(q))intent='even';
  else if(/factorial/.test(q))intent='factorial';
  else if(/sum/.test(q)&&/(1\s*(to|through|and)\s*(n|\d+)|first\s+n|natural)/.test(q))intent='sum_n';
  else if(/sum|add|addition|total/.test(q)&&/(number|two|input|enter|user|values)/.test(q))intent='add';
  else if(/hello|world|greet/.test(q))intent='hello';
  if(!intent)return null;
  const templates={
    c:{
      hello:STARTER,
      even:'#include <stdio.h>\nint main(void){int n;printf("Enter an integer: ");if(scanf("%d",&n)!=1)return 1;printf("%d is %s\\n",n,n%2==0?"even":"odd");return 0;}',
      add:'#include <stdio.h>\nint main(void){double a,b;printf("Enter two numbers: ");if(scanf("%lf %lf",&a,&b)!=2)return 1;printf("Sum = %.2f\\n",a+b);return 0;}',
      factorial:'#include <stdio.h>\nint main(void){int n;unsigned long long f=1;printf("Enter a non-negative integer: ");if(scanf("%d",&n)!=1||n<0)return 1;for(int i=2;i<=n;i++)f*=i;printf("Factorial = %llu\\n",f);return 0;}',
      sum_n:'#include <stdio.h>\nint main(void){int n;long long sum=0;printf("Enter n: ");if(scanf("%d",&n)!=1)return 1;for(int i=1;i<=n;i++)sum+=i;printf("Sum = %lld\\n",sum);return 0;}'},
    cpp:{hello:starterForLanguage('cpp'),even:'#include <iostream>\nint main(){int n;std::cout<<"Enter an integer: ";if(!(std::cin>>n))return 1;std::cout<<n<<" is "<<(n%2==0?"even":"odd")<<"\\n";}',add:'#include <iostream>\nint main(){double a,b;std::cout<<"Enter two numbers: ";if(!(std::cin>>a>>b))return 1;std::cout<<"Sum = "<<a+b<<"\\n";}',factorial:'#include <iostream>\nint main(){int n;unsigned long long f=1;std::cout<<"Enter a non-negative integer: ";if(!(std::cin>>n)||n<0)return 1;for(int i=2;i<=n;i++)f*=i;std::cout<<"Factorial = "<<f<<"\\n";}',sum_n:'#include <iostream>\nint main(){int n;long long sum=0;std::cout<<"Enter n: ";if(!(std::cin>>n))return 1;for(int i=1;i<=n;i++)sum+=i;std::cout<<"Sum = "<<sum<<"\\n";'},
    python:{hello:'print("Hello, world!")',even:'n = int(input("Enter an integer: "))\nprint(f"{n} is {\'even\' if n % 2 == 0 else \'odd\'}")',add:'a, b = map(float, input("Enter two numbers separated by a space: ").split())\nprint("Sum =", a + b)',factorial:'n = int(input("Enter a non-negative integer: "))\nfactorial = 1\nfor i in range(2, n + 1):\n    factorial *= i\nprint("Factorial =", factorial)',sum_n:'n = int(input("Enter n: "))\nprint("Sum =", sum(range(1, n + 1)))'},
    java:{hello:starterForLanguage('java'),even:'import java.util.Scanner;\npublic class Main { public static void main(String[] args) { Scanner s=new Scanner(System.in); System.out.print("Enter an integer: "); int n=s.nextInt(); System.out.println(n+" is "+(n%2==0?"even":"odd")); } }',add:'import java.util.Scanner;\npublic class Main { public static void main(String[] args) { Scanner s=new Scanner(System.in); System.out.print("Enter two numbers: "); double a=s.nextDouble(), b=s.nextDouble(); System.out.println("Sum = "+(a+b)); } }',factorial:'import java.util.Scanner;\npublic class Main { public static void main(String[] args) { Scanner s=new Scanner(System.in); System.out.print("Enter a non-negative integer: "); int n=s.nextInt(); long f=1; for(int i=2;i<=n;i++)f*=i; System.out.println("Factorial = "+f); } }',sum_n:'import java.util.Scanner;\npublic class Main { public static void main(String[] args) { Scanner s=new Scanner(System.in); System.out.print("Enter n: "); int n=s.nextInt(); long sum=0; for(int i=1;i<=n;i++)sum+=i; System.out.println("Sum = "+sum); } }'},
    php:{hello:starterForLanguage('php'),even:'<?php\n$n=(int)readline("Enter an integer: ");\necho $n." is ".($n%2===0?"even":"odd")."\\n";',add:'<?php\n[$a,$b]=array_map("floatval",explode(" ",readline("Enter two numbers separated by a space: ")));\necho "Sum = ".($a+$b)."\\n";',factorial:'<?php\n$n=(int)readline("Enter a non-negative integer: ");\n$f=1;for($i=2;$i<=$n;$i++)$f*=$i;echo "Factorial = $f\\n";',sum_n:'<?php\n$n=(int)readline("Enter n: ");\necho "Sum = ".($n*($n+1)/2)."\\n";'},
    javascript:{hello:starterForLanguage('javascript'),even:'const n = Number(prompt("Enter an integer:"));\nconsole.log(`${n} is ${n % 2 === 0 ? "even" : "odd"}`);',add:'const [a,b] = prompt("Enter two numbers separated by a space:").split(/\\s+/).map(Number);\nconsole.log("Sum =", a + b);',factorial:'const n=Number(prompt("Enter a non-negative integer:")); let f=1; for(let i=2;i<=n;i++)f*=i; console.log("Factorial =",f);',sum_n:'const n=Number(prompt("Enter n:")); let sum=0; for(let i=1;i<=n;i++)sum+=i; console.log("Sum =",sum);'},
    typescript:{hello:starterForLanguage('typescript'),even:'const n: number = Number(prompt("Enter an integer:"));\nconsole.log(`${n} is ${n % 2 === 0 ? "even" : "odd"}`);',add:'const [a,b] = (prompt("Enter two numbers separated by a space:") || "").split(/\\s+/).map(Number);\nconsole.log("Sum =", a + b);',factorial:'const n: number = Number(prompt("Enter a non-negative integer:")); let f = 1; for(let i=2;i<=n;i++) f*=i; console.log("Factorial =",f);',sum_n:'const n: number = Number(prompt("Enter n:")); let sum=0; for(let i=1;i<=n;i++) sum+=i; console.log("Sum =",sum);'},
    go:{hello:starterForLanguage('go'),even:'package main\nimport "fmt"\nfunc main(){var n int;fmt.Print("Enter an integer: ");fmt.Scan(&n);if n%2==0{fmt.Println(n,"is even")}else{fmt.Println(n,"is odd")}}',add:'package main\nimport "fmt"\nfunc main(){var a,b float64;fmt.Print("Enter two numbers: ");fmt.Scan(&a,&b);fmt.Println("Sum =",a+b)}',factorial:'package main\nimport "fmt"\nfunc main(){var n int;fmt.Print("Enter a non-negative integer: ");fmt.Scan(&n);f:=1;for i:=2;i<=n;i++{f*=i};fmt.Println("Factorial =",f)}',sum_n:'package main\nimport "fmt"\nfunc main(){var n,sum int;fmt.Print("Enter n: ");fmt.Scan(&n);for i:=1;i<=n;i++{sum+=i};fmt.Println("Sum =",sum)}'},
    rust:{hello:starterForLanguage('rust'),even:'use std::io;\nfn main(){let mut s=String::new();println!("Enter an integer:");io::stdin().read_line(&mut s).unwrap();let n:i32=s.trim().parse().unwrap_or(0);println!("{} is {}",n,if n%2==0{"even"}else{"odd"});}',add:'use std::io;\nfn main(){let mut s=String::new();println!("Enter two numbers:");io::stdin().read_line(&mut s).unwrap();let v:Vec<f64>=s.split_whitespace().filter_map(|x|x.parse().ok()).collect();if v.len()>=2{println!("Sum = {}",v[0]+v[1]);}}',factorial:'use std::io;\nfn main(){let mut s=String::new();println!("Enter a non-negative integer:");io::stdin().read_line(&mut s).unwrap();let n:u64=s.trim().parse().unwrap_or(0);let f=(1..=n).fold(1u64,|a,b|a.saturating_mul(b));println!("Factorial = {}",f);}',sum_n:'use std::io;\nfn main(){let mut s=String::new();println!("Enter n:");io::stdin().read_line(&mut s).unwrap();let n:i64=s.trim().parse().unwrap_or(0);println!("Sum = {}",n*(n+1)/2);}'},
    csharp:{hello:starterForLanguage('csharp'),even:'using System; class Program { static void Main() { Console.Write("Enter an integer: "); int n=int.Parse(Console.ReadLine() ?? "0"); Console.WriteLine($"{n} is {(n%2==0?"even":"odd")}"); } }',add:'using System; class Program { static void Main() { Console.Write("Enter two numbers: "); var p=(Console.ReadLine() ?? "").Split(); Console.WriteLine("Sum = " + (double.Parse(p[0])+double.Parse(p[1]))); } }',factorial:'using System; class Program { static void Main() { Console.Write("Enter a non-negative integer: "); int n=int.Parse(Console.ReadLine() ?? "0"); long f=1; for(int i=2;i<=n;i++)f*=i; Console.WriteLine("Factorial = " + f); } }',sum_n:'using System; class Program { static void Main() { Console.Write("Enter n: "); int n=int.Parse(Console.ReadLine() ?? "0"),sum=0; for(int i=1;i<=n;i++)sum+=i; Console.WriteLine("Sum = " + sum); } }'},
    ruby:{hello:starterForLanguage('ruby'),even:'print "Enter an integer: "\nn = gets.to_i\nputs "#{n} is #{n.even? ? "even" : "odd"}"',add:'print "Enter two numbers: "\na, b = gets.split.map(&:to_f)\nputs "Sum = #{a + b}"',factorial:'print "Enter a non-negative integer: "\nn = gets.to_i\nf = (1..n).reduce(1, :*)\nputs "Factorial = #{f}"',sum_n:'print "Enter n: "\nn = gets.to_i\nputs "Sum = #{(1..n).sum}"'}
  };
  return templates[language]?.[intent]||null;
}
function removeCodeFence(text){return String(text||'').trim().replace(/^```(?:[a-z0-9+#.-]+)?\s*/i,'').replace(/\s*```$/,'').trim();}
async function generateProgram(){
  const question=questionEl.value.trim(),language=languageEl.value;
  if(!question){toast('Describe the program first.');questionEl.focus();return;}
  const button=document.querySelector('#generate-program'),note=document.querySelector('#generate-note');button.disabled=true;button.textContent=apiBase?'Finding a simple solution…':'Making code…';
  try{
    let generated;
    if(apiBase){
      note.textContent='Sending only your question and language to the configured AI service. Your name and code are not sent.';
      const response=await fetch(`${apiBase}/api/generate`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question,language:languageEl.options[languageEl.selectedIndex].text})});
      const result=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(result.error||'The AI service could not make the program. Please try again.');
      generated=String(result.code||'').trim();
      if(!generated)throw new Error('The AI returned no code. Try describing the task in a different way.');
    }else generated=localProgramFromQuestion(question,language);
    if(!generated)throw new Error('Connect an AI service to make programs from any question. For now, try hello world, even or odd, adding numbers, factorial, or sum to n.');
    generated=formatGeneratedCode(generated,language);
    codeEl.value=generated;refreshEditor();codeEl.focus();note.textContent=apiBase?'Code is ready. Review it, then run it.':'Code is ready. Review it, then run it.';toast('Your program is ready.');
  }catch(error){note.textContent=apiBase?'Could not make the program. Check your connection or try again.':'Try an example below, or connect an AI service for any question.';toast(error.message||'Could not make the program.');}
  finally{button.disabled=false;button.textContent='Make my program';}
}
async function compileRun() {
  if (compileInProgress) return;
  const source = codeEl.value;
  if (!source.trim()) { setOutput('Write or generate a program first.'); return; }
  compileInProgress=true;document.querySelector('#run').disabled=true;
  const learner=await ensureStudentName();
  if(!learner){compileInProgress=false;document.querySelector('#run').disabled=false;return;}
  latestConsole = null; document.querySelector('#download-jpg').disabled = true;
  let start = 0; diagEl.hidden = true; statusEl.classList.remove('error','finished');
  const language=languageEl.value;
  const local=['c','cpp','python'].includes(language);
  document.querySelector('#mode-label').textContent = local ? 'Ready' : 'Run not set up';
  document.querySelector('#elapsed').textContent = '—';
  const safeName=learner.replace(/[^a-zA-Z0-9._ -]/g,'').trim().replace(/\s+/g,'_').slice(0,32)||'Student';
  const executableLanguages=['c','cpp','java','csharp','go','rust'];
  const windowTitle=`C:\\Users\\${safeName}\\Documents\\main.${executableLanguages.includes(language)?'exe':languageExt[language]||'exe'}`;
  document.querySelector('#console-title').textContent=windowTitle;
  statusEl.firstElementChild.lastChild.textContent = ' GETTING READY';
  const runtimeReady=language==='python'?pythonReady:wasmReady;
  setOutput(runtimeReady?'Starting your program…':'First-time setup: getting the program runner ready. This may take a little while.');
  try {
    if(!local)throw new Error(`${languageEl.options[languageEl.selectedIndex].text} code can be made here, but running it needs a separate runner.`);
    await waitForRuntime(language);
    start=performance.now();
    document.querySelector('#elapsed').textContent='Running…';
    statusEl.firstElementChild.lastChild.textContent = ' RUNNING';
    setOutput('Running your program…');
    let inputHistory='', previousRunOutput='', transcript='', endOfInput=false;
    while(true){
      const result=await compileLocally(source,inputHistory,endOfInput,language);
      if(!result.ok){
        statusEl.classList.add('error');statusEl.firstElementChild.lastChild.textContent=' COMPILATION ERROR';
        document.querySelector('#elapsed').textContent=`${((performance.now()-start)/1000).toFixed(3)}s`;
        setOutput(result.error||'Compilation failed.','error');explain(source,result.diagnostic||result.error);return;
      }
      const current=result.output||result.stdout||'';
      const added=current.startsWith(previousRunOutput)?current.slice(previousRunOutput.length):current;
      transcript+=added;previousRunOutput=current;setProgramOutput(transcript);
      if(result.inputNeeded){
        statusEl.firstElementChild.lastChild.textContent=' WAITING FOR INPUT';
        const answer=await requestConsoleInput();
        if(answer.eof){endOfInput=true;}else{inputHistory+=answer.line+'\n';transcript+=answer.line+'\n';setProgramOutput(transcript);}
        continue;
      }
      const elapsed=((performance.now()-start)/1000).toFixed(3);
      const returnCode=result.exitCode??0;
      transcript+=`\n--------------------------------\nProcess exited after ${elapsed} seconds with return value ${returnCode}\nPress any key to continue . . .`;
      setProgramOutput(transcript);
      document.querySelector('#elapsed').textContent=`${elapsed}s`;
      statusEl.firstElementChild.lastChild.textContent=` PROCESS EXITED WITH RETURN VALUE ${returnCode}`;
      statusEl.classList.add('finished');
      latestConsole={windowTitle,stdin:'',stdout:transcript,stderr:'',exitCode:returnCode,elapsed};
      document.querySelector('#download-jpg').disabled=false;break;
    }
  } catch (error) {
    document.querySelector('#elapsed').textContent = '—'; statusEl.classList.add('error'); statusEl.firstElementChild.lastChild.textContent = ' COMPILER UNAVAILABLE';
    setOutput(error.message || 'The compiler could not be reached.', 'error'); explain(source, error.message);
  } finally {
    compileInProgress = false;
    document.querySelector('#run').disabled = false;
  }
}
async function compileLocally(source, stdin = '', endOfInput = false, language='c') {
  const blocked = staticSafetyProblem(source);
  if (blocked) return {ok:false,error:blocked,diagnostic:blocked};
  if (window.CLabCompiler?.run) return window.CLabCompiler.run(source, stdin, endOfInput, language);
  const error = 'The browser language runtime could not be started. Reload the page and try again.';
  return {ok:false,error,diagnostic:error};
}
async function recognizeFile(file) {
  if (file.size > 12 * 1024 * 1024) { toast('Please choose a file under 12 MB.'); return; }
  const isPDF = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  if (!isPDF && !file.type.startsWith('image/')) { toast('Choose an image or PDF.'); return; }
  toast(isPDF ? 'Reading PDF pages…' : 'Cleaning image and recognizing code…');
  try {
    let images;
    if (isPDF) images = await pdfPages(file);
    else images = [await loadImageCanvas(file)];
    const parts = []; let confidenceSum = 0, confidenceCount = 0;
    for (const image of images.slice(0, 8)) {
      const result = await recognizeCanvas(prepareOCRCanvas(image));
      let best = result;
      if ((result.data.confidence ?? 0) < 68) {
        const second = await recognizeCanvas(image, true);
        if ((second.data.confidence ?? 0) > (result.data.confidence ?? 0)) best = second;
      }
      if (best.data.text?.trim()) parts.push(best.data.text.trim());
      if (Number.isFinite(best.data.confidence)) { confidenceSum += best.data.confidence; confidenceCount++; }
      if (image.close) image.close();
    }
    codeEl.value = parts.join('\n\n').replace(/\r\n?/g,'\n'); refreshEditor(); codeEl.focus();
    document.querySelector('#mode-label').textContent = 'Browser WASM';
    const confidence = confidenceCount ? Math.round(confidenceSum / confidenceCount) : null;
    toast(!codeEl.value.trim() ? 'No text found. Try a brighter, sharper picture with the code filling the image.' : confidence !== null && confidence < 68 ? `Text extracted, but OCR confidence is ${confidence}%. Compare it with the image and correct mistakes.` : `Text extracted${confidence !== null ? ` (${confidence}% OCR confidence)` : ''}. Review it before running.`);
  } catch (e) { document.querySelector('#mode-label').textContent = 'Browser WASM'; toast(`Could not read this file: ${e?.message || 'OCR could not process this image. Try a clear PNG or JPG.'}`); }
}
async function loadImageCanvas(file) {
  try { const bitmap=await createImageBitmap(file),canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;canvas.getContext('2d',{willReadFrequently:true}).drawImage(bitmap,0,0);bitmap.close();return canvas; }
  catch {
    const url=URL.createObjectURL(file);
    try { const img=new Image();img.src=url;await img.decode();const canvas=document.createElement('canvas');canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;canvas.getContext('2d',{willReadFrequently:true}).drawImage(img,0,0);return canvas; }
    finally { URL.revokeObjectURL(url); }
  }
}
function prepareOCRCanvas(source) {
  const scale=Math.min(2.2,Math.max(1,1500/source.width)),canvas=document.createElement('canvas');canvas.width=Math.round(source.width*scale);canvas.height=Math.round(source.height*scale);
  const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(source,0,0,canvas.width,canvas.height);
  const frame=ctx.getImageData(0,0,canvas.width,canvas.height),px=frame.data,hist=new Uint32Array(256);let sum=0,total=px.length/4;
  for(let i=0;i<px.length;i+=4){const g=Math.round(.299*px[i]+.587*px[i+1]+.114*px[i+2]);hist[g]++;sum+=g;}
  let weighted=0;for(let i=0;i<256;i++)weighted+=i*hist[i];let b=0,wb=0,bestVariance=-1,threshold=150;
  for(let i=0;i<256;i++){wb+=hist[i];if(!wb)continue;const wf=total-wb;if(!wf)break;b+=i*hist[i];const mb=b/wb,mf=(weighted-b)/wf,v=wb*wf*(mb-mf)**2;if(v>bestVariance){bestVariance=v;threshold=i;}}
  const invert=sum/total<120;
  for(let i=0;i<px.length;i+=4){let g=Math.round(.299*px[i]+.587*px[i+1]+.114*px[i+2]);g=g<threshold?0:255;if(invert)g=255-g;px[i]=px[i+1]=px[i+2]=g;}
  ctx.putImageData(frame,0,0);return canvas;
}
async function recognizeCanvas(image, secondPass=false) {
  return Tesseract.recognize(image,'eng',{tessedit_pageseg_mode:'6',preserve_interword_spaces:'1',logger:m=>{if(m.status==='recognizing text')document.querySelector('#mode-label').textContent=`OCR ${Math.round((m.progress||0)*100)}%${secondPass?' · retry':''}`;}});
}
async function pdfPages(file) {
  if (!window.pdfjsLib) throw new Error('PDF reader failed to load.');
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  const doc = await pdfjsLib.getDocument({data: await file.arrayBuffer()}).promise;
  const pages = [];
  for (let n=1;n<=Math.min(doc.numPages,8);n++) {
    const page=await doc.getPage(n), viewport=page.getViewport({scale:1.8}), canvas=document.createElement('canvas');
    canvas.width=viewport.width;canvas.height=viewport.height;
    await page.render({canvasContext:canvas.getContext('2d'),viewport}).promise;pages.push(canvas);
  }
  return pages;
}
codeEl.value = STARTER; refreshEditor();
languageEl.addEventListener('change',()=>{
  codeByLanguage[activeLanguage]=codeEl.value;activeLanguage=languageEl.value;
  codeEl.value=codeByLanguage[activeLanguage]??starterForLanguage(activeLanguage);
  codeEl.setAttribute('aria-label',`${languageEl.options[languageEl.selectedIndex].text} code`);
  document.querySelector('#file-name').textContent=`main.${languageExt[activeLanguage]||'txt'}`;
  document.querySelector('#generate-note').textContent=apiBase?'Make a simple '+languageEl.options[languageEl.selectedIndex].text+' program from your question.':`Try a common task in ${languageEl.options[languageEl.selectedIndex].text}, or connect an AI service for any question.`;
  if(activeLanguage==='python'&&!pythonReady){document.querySelector('#mode-label').textContent='Loading Python';try{getWasmWorker().postMessage({type:'init-python'});}catch{}}
  refreshEditor();
});
codeEl.addEventListener('input', refreshEditor);
codeEl.addEventListener('scroll', () => { document.querySelector('#line-numbers').scrollTop = codeEl.scrollTop; });
document.querySelector('#run').addEventListener('click', compileRun);
document.addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); compileRun(); } });
document.querySelectorAll('[data-sample]').forEach(btn => btn.addEventListener('click', () => { codeEl.value=sampleForLanguage(activeLanguage,btn.dataset.sample);codeByLanguage[activeLanguage]=codeEl.value;refreshEditor();codeEl.focus(); }));
document.querySelector('#generate-program').addEventListener('click',generateProgram);
document.querySelector('#upload').addEventListener('click', () => document.querySelector('#file-input').click());
document.querySelector('#file-input').addEventListener('change', e => { if(e.target.files[0]) recognizeFile(e.target.files[0]); e.target.value=''; });
document.querySelector('#copy-code').addEventListener('click', async () => { try { await navigator.clipboard.writeText(codeEl.value);toast('Code copied.'); } catch { toast('Copy is unavailable in this browser.'); } });
document.querySelector('#reset-code').addEventListener('click', () => { codeEl.value=starterForLanguage(activeLanguage);codeByLanguage[activeLanguage]=codeEl.value;refreshEditor();toast(`${activeLanguage.toUpperCase()} starter program restored.`); });
document.querySelector('#clear-output').addEventListener('click', () => { outEl.replaceChildren();terminalRow.hidden=true;diagEl.hidden=true;latestConsole=null;document.querySelector('#console-title').textContent='C:\\Users\\Student\\Documents\\main.exe';document.querySelector('#download-jpg').disabled=true;document.querySelector('#elapsed').textContent='—';statusEl.classList.remove('error','finished');statusEl.firstElementChild.lastChild.textContent=' READY'; });
document.querySelector('#download-jpg').addEventListener('click',downloadConsoleJpg);
document.querySelector('#close-diagnostics').addEventListener('click', () => {diagEl.hidden=true;});
document.querySelector('#generate-program').disabled=false;
const warmCompiler=()=>{try{getWasmWorker().postMessage({type:'init'});}catch{}};
if('requestIdleCallback'in window)requestIdleCallback(warmCompiler,{timeout:500});else setTimeout(warmCompiler,500);
