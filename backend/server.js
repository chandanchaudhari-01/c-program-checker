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
