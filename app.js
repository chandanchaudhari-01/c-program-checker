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
      pending.resolve({ok:true,stdout:data.stdout || data.output || '',stderr:data.stderr || '',output:data.output || data.stdout || '',inputNeeded:!!data.inputNeeded,exitCode:data.exitCode ?? 0});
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
function runInBrowserWasm(source, stdin, endOfInput = false) {
  const id=++wasmSequence;
  return new Promise(resolve=>{
    const pending={resolve,timer:setTimeout(()=>failWasmRun(id,'The compiler took too long to load. Check your connection and try again.'),wasmReady?12000:120000)};
    wasmPending.set(id,pending);
    try { getWasmWorker().postMessage({type:'run',id,source,stdin,endOfInput}); }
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
const outputTextEl = document.createElement('span');
const terminalRow = document.querySelector('#terminal-input-row');
const terminalInput = document.querySelector('#terminal-input');
const diagEl = document.querySelector('#diagnostics');
const statusEl = document.querySelector('#console-status');
const backendURL = (document.querySelector('meta[name="c-checker-api"]')?.content || '').trim();
let toastTimer;
let compileInProgress = false;
let latestConsole = null;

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
  const width = 1280, scale = 2, margin = 38, barHeight = 58, pad = 30, lineHeight = 27;
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
  const outerWidth = width - margin * 2, textWidth = outerWidth - pad * 2;
  ctx.font = '18px Consolas, "Courier New", monospace';
  const inputText = latestConsole.stdin ? wrapCanvasText(ctx, latestConsole.stdin, textWidth - 110) : [];
  const outputLines = wrapCanvasText(ctx, latestConsole.stdout || '(program produced no text output)', textWidth);
  const stderrLines = latestConsole.stderr ? wrapCanvasText(ctx, latestConsole.stderr, textWidth) : [];
  const lines = [...outputLines.map(x => ({text:x, color:'#f3f5f7'})), ...stderrLines.map(x => ({text:x, color:'#ffc6be'}))].slice(0, 330);
  const inputHeight = inputText.length ? 32 + inputText.length * lineHeight + 16 : 0;
  const header = 40 + barHeight + pad * 2;
  const footer = 56;
  const height = Math.max(460, margin * 2 + header + inputHeight + Math.max(lines.length, 1) * lineHeight + footer);
  canvas.width = width * scale; canvas.height = height * scale;
  ctx.scale(scale, scale);
  ctx.fillStyle = '#e7ebef'; ctx.fillRect(0,0,width,height);
  ctx.fillStyle = '#193b70'; ctx.fillRect(margin,margin,outerWidth,barHeight);
  ctx.fillStyle = '#fff'; ctx.font = '600 17px "Segoe UI", Arial, sans-serif'; ctx.fillText('C Program Checker — Console Output (Dev-C++ style)', margin + 20, margin + 36);
  ['–','□','×'].forEach((g,i) => { ctx.fillStyle = i === 2 ? '#d9534f' : '#28508a'; ctx.fillRect(width - margin - 138 + i*46, margin, 46, barHeight); ctx.fillStyle='#fff'; ctx.font='18px Arial'; ctx.textAlign='center'; ctx.fillText(g, width - margin - 115 + i*46, margin + 36); });
  ctx.textAlign = 'left';
  const bodyY = margin + barHeight, bodyH = height - bodyY - margin - footer;
  ctx.fillStyle = '#090b0d'; ctx.fillRect(margin,bodyY,outerWidth,bodyH);
  let y = bodyY + pad + 20;
  if (inputText.length) {
    ctx.fillStyle = '#9ba9b7'; ctx.font = 'bold 13px Consolas, monospace'; ctx.fillText('INPUT SENT TO PROGRAM', margin + pad, y); y += 24;
    ctx.font = '18px Consolas, "Courier New", monospace';
    for (const line of inputText.slice(0, 100)) { ctx.fillStyle='#d5d9df'; ctx.fillText(line, margin + pad, y); y += lineHeight; }
    y += 10;
  }
  ctx.font = '18px Consolas, "Courier New", monospace';
  const maxOutputLines = Math.max(0, Math.floor((bodyY + bodyH - y - 16) / lineHeight));
  const shown = lines.slice(0,maxOutputLines);
  for (const line of shown) { ctx.fillStyle=line.color; ctx.fillText(line.text,margin+pad,y); y+=lineHeight; }
  if (shown.length < lines.length) { ctx.fillStyle='#aab3bd'; ctx.fillText('… output shortened to fit this JPG',margin+pad,y); }
  ctx.fillStyle = '#f3f5f7'; ctx.fillRect(margin, height-margin-footer, outerWidth, footer);
  ctx.fillStyle = '#333b44'; ctx.font = '13px "Segoe UI", Arial, sans-serif';
  ctx.fillText(`Process returned ${latestConsole.exitCode ?? 0}  ·  ${latestConsole.elapsed}s  ·  Browser C compiler`, margin + 16, height-margin-22);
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
async function compileRun() {
  if (compileInProgress) return;
  const source = codeEl.value;
  if (!source.trim()) { setOutput('Type a C program first.'); return; }
  compileInProgress = true;
  latestConsole = null; document.querySelector('#download-jpg').disabled = true;
  document.querySelector('#run').disabled = true;
  const start = performance.now(); diagEl.hidden = true;
  document.querySelector('#mode-label').textContent = 'Browser WASM';
  document.querySelector('#elapsed').textContent = 'Running…';
  statusEl.classList.remove('error'); statusEl.firstElementChild.lastChild.textContent = ' COMPILING';
  setOutput('Compiling your program…');
  try {
    let inputHistory='', previousRunOutput='', transcript='', endOfInput=false;
    while(true){
      const result=await compileLocally(source,inputHistory,endOfInput);
      if(!result.ok){
        statusEl.classList.add('error');statusEl.firstElementChild.lastChild.textContent=' COMPILATION ERROR';
        document.querySelector('#elapsed').textContent=`${((performance.now()-start)/1000).toFixed(2)}s`;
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
      const elapsed=((performance.now()-start)/1000).toFixed(2);
      document.querySelector('#elapsed').textContent=`${elapsed}s`;
      statusEl.firstElementChild.lastChild.textContent=` PROCESS RETURNED ${result.exitCode??0} (0x${(result.exitCode??0).toString(16).toUpperCase()})`;
      latestConsole={stdin:'',stdout:transcript,stderr:'',exitCode:result.exitCode??0,elapsed};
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
async function compileRemote(source, stdin = '') {
  const response = await fetch(`${backendURL.replace(/\/$/, '')}/api/run`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:source,stdin}),signal:AbortSignal.timeout(12000)});
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Backend returned HTTP ${response.status}.`);
  return data;
}
async function compileLocally(source, stdin = '', endOfInput = false) {
  const blocked = staticSafetyProblem(source);
  if (blocked) return {ok:false,error:blocked,diagnostic:blocked};
  if (window.CLabCompiler?.run) return window.CLabCompiler.run(source, stdin, endOfInput);
  const error = 'The browser compiler could not be started. Reload the page and try again.';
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
codeEl.addEventListener('input', refreshEditor);
codeEl.addEventListener('scroll', () => { document.querySelector('#line-numbers').scrollTop = codeEl.scrollTop; });
document.querySelector('#run').addEventListener('click', compileRun);
document.addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); compileRun(); } });
document.querySelectorAll('[data-sample]').forEach(btn => btn.addEventListener('click', () => { codeEl.value=SAMPLES[btn.dataset.sample];refreshEditor();codeEl.focus(); }));
document.querySelector('#upload').addEventListener('click', () => document.querySelector('#file-input').click());
document.querySelector('#file-input').addEventListener('change', e => { if(e.target.files[0]) recognizeFile(e.target.files[0]); e.target.value=''; });
document.querySelector('#copy-code').addEventListener('click', async () => { try { await navigator.clipboard.writeText(codeEl.value);toast('Code copied.'); } catch { toast('Copy is unavailable in this browser.'); } });
document.querySelector('#reset-code').addEventListener('click', () => { codeEl.value=STARTER;refreshEditor();toast('Starter program restored.'); });
document.querySelector('#clear-output').addEventListener('click', () => { outEl.replaceChildren();terminalRow.hidden=true;diagEl.hidden=true;latestConsole=null;document.querySelector('#download-jpg').disabled=true;document.querySelector('#elapsed').textContent='—';statusEl.classList.remove('error');statusEl.firstElementChild.lastChild.textContent=' READY'; });
document.querySelector('#download-jpg').addEventListener('click',downloadConsoleJpg);
document.querySelector('#close-diagnostics').addEventListener('click', () => {diagEl.hidden=true;});
