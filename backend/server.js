import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';

const app = express();
app.disable('x-powered-by');
app.use(helmet());
app.use(express.json({limit:'55kb', type:'application/json'}));
const allowedOrigins = (process.env.ALLOWED_ORIGINS || '').split(',').map(x=>x.trim()).filter(Boolean);
app.use((req,res,next)=>{
  const origin=req.get('origin');
  if(origin && allowedOrigins.includes(origin)){res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');res.setHeader('Access-Control-Allow-Headers','Content-Type');res.setHeader('Access-Control-Allow-Methods','GET,POST,OPTIONS');}
  if(req.method==='OPTIONS') return res.sendStatus(204);
  next();
});
app.use('/api', rateLimit({windowMs:60_000,limit:Number(process.env.RATE_LIMIT_PER_MINUTE)||12,standardHeaders:true,legacyHeaders:false}));
app.get('/health',(_,res)=>res.json({ok:true,service:'c-program-checker-api'}));
const PROGRAMMING_TEACHER_PROMPT='You are a patient programming teacher. Write the simplest correct beginner-level program that solves the student task. Use only the selected programming language. Prefer clear variable names, basic constructs, and brief helpful comments. Format the source professionally across multiple lines: put each declaration and statement on its own line, use four spaces to indent inside braces, and leave a blank line after imports or include directives. For C and C++, put the opening brace of main on its own line. Never compress a program into one or two long lines. Do not add an explanation, markdown fences, or unrelated text; return only complete source code. Avoid unsafe operations and external network access.';
app.post('/api/generate',async(req,res)=>{
  const question=req.body?.question;
  const language=req.body?.language;
  const languages=new Set(['C','C++','Python','Java','PHP','JavaScript','TypeScript','Go','Rust','C#','Ruby']);
  if(typeof question!=='string'||!question.trim())return res.status(400).json({error:'Write what the program should do.'});
  if(question.length>4_000)return res.status(413).json({error:'Please keep the question under 4,000 characters.'});
  if(typeof language!=='string'||!languages.has(language))return res.status(400).json({error:'Choose a language from the list.'});
  const provider=process.env.OPENROUTER_API_KEY?'openrouter':process.env.GEMINI_API_KEY?'gemini':'';
  if(!provider)return res.status(503).json({error:'AI generation is not connected yet. Try one of the example tasks below.'});
  const openRouterModel=process.env.OPENROUTER_MODEL||'openrouter/free';
  if(provider==='openrouter'&&openRouterModel!=='openrouter/free'&&!openRouterModel.endsWith(':free'))return res.status(503).json({error:'OpenRouter is restricted to free models. Set OPENROUTER_MODEL to openrouter/free or a model ID ending in :free.'});
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30_000);
  try{
    const questionText=`Selected language: ${language}\nStudent’s task: ${question.trim()}`;
    const openRouter=provider==='openrouter';
    const upstream=await fetch(openRouter?'https://openrouter.ai/api/v1/chat/completions':`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(process.env.GEMINI_MODEL||'gemini-3.5-flash-lite')}:generateContent`,{
      method:'POST',headers:{'Content-Type':'application/json',...(openRouter?{Authorization:`Bearer ${process.env.OPENROUTER_API_KEY}`,'HTTP-Referer':process.env.PUBLIC_APP_URL||'https://chandanchaudhari-01.github.io/c-program-checker/','X-Title':'C Program Checker'}:{'x-goog-api-key':process.env.GEMINI_API_KEY})},signal:controller.signal,
      body:JSON.stringify(openRouter?{
        model:openRouterModel,
        messages:[{role:'system',content:PROGRAMMING_TEACHER_PROMPT},{role:'user',content:questionText}],
        temperature:0.2,max_tokens:4096
      }:{
        system_instruction:{parts:[{text:PROGRAMMING_TEACHER_PROMPT}]},
        contents:[{role:'user',parts:[{text:questionText}]}],
        generationConfig:{temperature:0.2,maxOutputTokens:4096,responseMimeType:'text/plain'}
      })
    });
    const data=await upstream.json().catch(()=>({}));
    if(!upstream.ok)return res.status(upstream.status===429?429:502).json({error:upstream.status===429?'The free AI service is busy or its limit was reached. Please try again later.':'The AI service could not create the program. Please try again.'});
    const code=(openRouter?data.choices?.[0]?.message?.content:(data.candidates?.[0]?.content?.parts||[]).map(part=>part.text||'').join(''))?.trim().replace(/^```(?:[\w+#.-]+)?\s*/i,'').replace(/\s*```$/,'').trim();
    if(!code)return res.status(502).json({error:'The AI returned an empty answer. Please try a more detailed question.'});
    if(Buffer.byteLength(code,'utf8')>30_000)return res.status(502).json({error:'The generated program was too long. Please ask for a smaller example.'});
    res.setHeader('Cache-Control','no-store');
    return res.json({ok:true,code});
  }catch(error){
    return res.status(error.name==='AbortError'?504:502).json({error:error.name==='AbortError'?'AI generation is taking too long. Please try again.':'Could not reach the AI service. Check the backend connection and try again.'});
  }finally{clearTimeout(timer);}
});
app.post('/api/run',async(req,res)=>{
  const code=req.body?.code;
  if(typeof code!=='string'||!code.trim()) return res.status(400).json({error:'Provide C source code.'});
  if(Buffer.byteLength(code,'utf8')>50_000) return res.status(413).json({error:'Code is limited to 50 KB.'});
  const stdin=req.body?.stdin ?? '';
  if(typeof stdin!=='string'||Buffer.byteLength(stdin,'utf8')>4_000) return res.status(413).json({error:'Program input is limited to 4 KB.'});
  // Piston supplies an isolated execution container. Never compile student code with a shell on this API host.
  const endpoint=(process.env.PISTON_URL||'https://emkc.org/api/v2/piston/execute').replace(/\/$/,'');
  const controller=new AbortController(), timer=setTimeout(()=>controller.abort(),10_000);
  try {
    const headers={'Content-Type':'application/json'};
    if(process.env.PISTON_API_TOKEN) headers.Authorization=`Bearer ${process.env.PISTON_API_TOKEN}`;
    const upstream=await fetch(endpoint,{method:'POST',headers,signal:controller.signal,body:JSON.stringify({language:'c',version:'10.2.0',files:[{name:'main.c',content:code}],stdin,compile_timeout:5000,run_timeout:3000,compile_memory_limit:128000000,run_memory_limit:128000000})});
    const data=await upstream.json().catch(()=>({}));
    if(!upstream.ok) return res.status(502).json({error:'The isolated compiler service is temporarily unavailable.'});
    const compile=data.compile, run=data.run;
    if(compile && compile.code!==0) return res.json({ok:false,error:compile.stderr||compile.output||'Compilation failed.',diagnostic:parseDiagnostic(compile.stderr||compile.output||'')});
    if(!run) return res.status(502).json({error:'Compiler response did not include a run result.'});
    return res.json({ok:true,stdout:run.stdout||'',stderr:run.stderr||'',exitCode:Number(run.code)||0});
  } catch(error) {
    return res.status(error.name==='AbortError'?504:502).json({error:error.name==='AbortError'?'Compilation took too long. Please try a smaller program.':'Could not reach the isolated compiler service.'});
  } finally {clearTimeout(timer);}
});
function parseDiagnostic(message){
  const match=message.match(/main\.c:(\d+):(\d+):\s*(?:fatal )?error:\s*([^\n]+)/i);
  return match?{line:Number(match[1]),column:Number(match[2]),message:match[3]}:{message:message.split('\n')[0].slice(0,500)};
}
const port=Number(process.env.PORT)||8787;
app.listen(port,'0.0.0.0',()=>console.log(`C checker API listening on ${port}`));
