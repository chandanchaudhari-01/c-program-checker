let wasmWorker;
let wasmReady = false;
let wasmSequence = 0;
const wasmPending = new Map();

function getWasmWorker() {
  if (wasmWorker) return wasmWorker;
  wasmWorker = new Worker(new URL('./compiler-worker.js', import.meta.url), {type:'module'});
  wasmWorker.onmessage = ({data}) => {
    const pending = wasmPending.get(data.id);
    if (!pending) return;
    if (data.type === 'progress') {
      document.querySelector('#mode-label').textContent = `Loading compiler ${Math.round(data.progress * 100)}%`;
      if (data.progress >= 1) {
        clearTimeout(pending.timer);
        pending.timer = setTimeout(() => failWasmRun(data.id, 'The program exceeded the 12 second run limit.'), 12000);
      }
      return;
    }
    wasmReady = wasmReady || data.ready || data.ok;
    clearTimeout(pending.timer); wasmPending.delete(data.id);
    document.querySelector('#mode-label').textContent = 'Browser WASM';
    if (!data.ok) {
      const diagnosticText = (data.errors || []).join('\n') || data.error || 'Compilation failed.';
      const match = diagnosticText.match(/main\.c:(\d+):(\d+):\s*(?:fatal )?error:\s*([^\n]+)/i);
      pending.resolve({ok:false,error:diagnosticText,diagnostic:match?{line:Number(match[1]),column:Number(match[2]),message:match[3]}:diagnosticText});
    } else {
      pending.resolve({ok:true,stdout:data.output || data.stdout || '',stderr:data.stderr || '',exitCode:data.exitCode ?? 0});
    }
  };
  wasmWorker.onerror = event => {
    for (const [id, pending] of wasmPending) failWasmRun(id, event.message || 'The WASM compiler worker stopped unexpectedly.');
  };
  return wasmWorker;
}
function failWasmRun(id, message) {
  const pending=wasmPending.get(id); if(!pending)return;
  clearTimeout(pending.timer);wasmPending.delete(id);wasmWorker?.terminate();wasmWorker=null;wasmReady=false;
  document.querySelector('#mode-label').textContent='Browser WASM';
  pending.resolve({ok:false,error:message,diagnostic:message});
}
function runInBrowserWasm(source, stdin) {
  const id=++wasmSequence;
  return new Promise(resolve=>{
    const pending={resolve,timer:setTimeout(()=>failWasmRun(id,'The compiler took too long to load. Check your connection and try again.'),wasmReady?12000:120000)};
    wasmPending.set(id,pending);
    try { getWasmWorker().postMessage({type:'run',id,source,stdin}); }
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
const codeEl = document.querySelector('#code');
const outEl = document.querySelector('#output');
const diagEl = document.querySelector('#diagnostics');
const statusEl = document.querySelector('#console-status');
const backendURL = (document.querySelector('meta[name="c-checker-api"]')?.content || '').trim();
let toastTimer;
let compileInProgress = false;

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
  const line = document.createElement('div'); line.className = kind === 'error' ? 'stderr' : 'output-line'; line.textContent = text;
  outEl.append(line); outEl.scrollTop = 0;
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
async function compileRun() {
  if (compileInProgress) return;
  const source = codeEl.value;
  if (!source.trim()) { setOutput('Type a C program first.'); return; }
  compileInProgress = true;
  document.querySelector('#run').disabled = true;
  const start = performance.now(); diagEl.hidden = true;
  document.querySelector('#mode-label').textContent = backendURL ? 'Secure backend' : 'Browser WASM';
  document.querySelector('#elapsed').textContent = 'Running…';
  statusEl.classList.remove('error'); statusEl.firstElementChild.lastChild.textContent = ' COMPILING';
  setOutput('Compiling your program…');
  try {
    let result;
    if (backendURL) {
      result = await compileRemote(source, document.querySelector('#stdin').value);
    } else {
      result = await compileLocally(source, document.querySelector('#stdin').value);
    }
    const elapsed = ((performance.now() - start) / 1000).toFixed(2);
    document.querySelector('#elapsed').textContent = `${elapsed}s`;
    if (!result.ok) {
      statusEl.classList.add('error'); statusEl.firstElementChild.lastChild.textContent = ' COMPILATION ERROR';
      setOutput(result.error || 'Compilation failed.', 'error'); explain(source, result.diagnostic || result.error); return;
    }
    statusEl.firstElementChild.lastChild.textContent = ` PROCESS RETURNED ${result.exitCode ?? 0} (0x${(result.exitCode ?? 0).toString(16).toUpperCase()})`;
    const output = [result.stdout || '', result.stderr ? `\n${result.stderr}` : '', `\nProcess returned ${result.exitCode ?? 0} (0x${(result.exitCode ?? 0).toString(16).toUpperCase()})\nExecution completed.`].join('');
    setOutput(output);
  } catch (error) {
    document.querySelector('#elapsed').textContent = '—'; statusEl.classList.add('error'); statusEl.firstElementChild.lastChild.textContent = ' COMPILER UNAVAILABLE';
    setOutput(error.message || 'The compiler could not be reached.', 'error'); explain(source, error.message);
  } finally {
    compileInProgress = false;
    document.querySelector('#run').disabled = false;
  }
}
async function compileRemote(source, stdin = '') {
  const response = await fetch(`${backendURL.replace(/\/$/, '')}/api/run`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:source,stdin}),signal:AbortSignal.timeout(12000)});
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Backend returned HTTP ${response.status}.`);
  return data;
}
async function compileLocally(source, stdin = '') {
  const blocked = staticSafetyProblem(source);
  if (blocked) return {ok:false,error:blocked,diagnostic:blocked};
  if (window.CLabCompiler?.run) return window.CLabCompiler.run(source, stdin);
  const error = 'The browser compiler could not be started. Reload the page and try again.';
  return {ok:false,error,diagnostic:error};
}
async function recognizeFile(file) {
  if (file.size > 12 * 1024 * 1024) { toast('Please choose a file under 12 MB.'); return; }
  const isPDF = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  if (!isPDF && !file.type.startsWith('image/')) { toast('Choose an image or PDF.'); return; }
  toast(isPDF ? 'Reading PDF pages…' : 'Recognizing text…');
  try {
    let images;
    if (isPDF) images = await pdfPages(file);
    else {
      // Tesseract.js reads canvas/image elements reliably; passing an ImageBitmap directly
      // can fail in its worker with "Error attempting to read image".
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width; canvas.height = bitmap.height;
      canvas.getContext('2d').drawImage(bitmap, 0, 0);
      bitmap.close();
      images = [canvas];
    }
    const parts = [];
    for (const image of images.slice(0, 8)) {
      const result = await Tesseract.recognize(image, 'eng', {logger: m => { if (m.status === 'recognizing text') document.querySelector('#mode-label').textContent = `OCR ${Math.round((m.progress || 0) * 100)}%`; }});
      parts.push(result.data.text);
      if (image.close) image.close();
    }
    codeEl.value = parts.join('\n\n/* --- next page --- */\n\n').trim(); refreshEditor(); codeEl.focus();
    document.querySelector('#mode-label').textContent = 'Browser compiler';
    toast('Text extracted. Review and edit the code before running it.');
  } catch (e) { document.querySelector('#mode-label').textContent = 'Browser compiler'; toast(`Could not read this file: ${e?.message || 'OCR could not process the image. Please try another PNG or JPG.'}`); }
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
codeEl.addEventListener('input', refreshEditor);
codeEl.addEventListener('scroll', () => { document.querySelector('#line-numbers').scrollTop = codeEl.scrollTop; });
document.querySelector('#run').addEventListener('click', compileRun);
document.addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); compileRun(); } });
document.querySelectorAll('[data-sample]').forEach(btn => btn.addEventListener('click', () => { codeEl.value=SAMPLES[btn.dataset.sample];refreshEditor();codeEl.focus(); }));
document.querySelector('#upload').addEventListener('click', () => document.querySelector('#file-input').click());
document.querySelector('#file-input').addEventListener('change', e => { if(e.target.files[0]) recognizeFile(e.target.files[0]); e.target.value=''; });
document.querySelector('#copy-code').addEventListener('click', async () => { try { await navigator.clipboard.writeText(codeEl.value);toast('Code copied.'); } catch { toast('Copy is unavailable in this browser.'); } });
document.querySelector('#reset-code').addEventListener('click', () => { codeEl.value=STARTER;refreshEditor();toast('Starter program restored.'); });
document.querySelector('#clear-output').addEventListener('click', () => { outEl.replaceChildren();diagEl.hidden=true;document.querySelector('#elapsed').textContent='—';statusEl.classList.remove('error');statusEl.firstElementChild.lastChild.textContent=' READY'; });
document.querySelector('#close-diagnostics').addEventListener('click', () => {diagEl.hidden=true;});
