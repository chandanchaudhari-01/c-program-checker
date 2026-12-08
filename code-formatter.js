const BRACE_LANGUAGES=new Set(['c','cpp','java','php','javascript','typescript','go','rust','csharp']);

export function formatGeneratedCode(value,language='c'){
  let source=String(value||'').trim().replace(/^```(?:[\w+#.-]+)?\s*/i,'').replace(/\s*```$/,'').trim();
  if(!source||!BRACE_LANGUAGES.has(language))return source;
  source=source.replace(/(#\s*include\s*(?:<[^>\r\n]+>|"[^"\r\n]+"))[ \t]*/g,'$1\n');

  const lines=[];let line='',indent=0,parenDepth=0,quote='',escaped=false,lineComment=false,blockComment=false,closeInlineReturnBlock=false;
  const emit=()=>{const value=line.trim();if(value)lines.push(`${'    '.repeat(Math.max(0,indent))}${value}`);line='';};
  const space=()=>{if(line&&!line.endsWith(' '))line+=' ';};
  for(let i=0;i<source.length;i++){
    const ch=source[i],next=source[i+1];
    if(!quote&&!lineComment&&!blockComment&&ch==='#'&&!line.trim()){
      let end=source.indexOf('\n',i);if(end<0)end=source.length;
      line=source.slice(i,end).trimEnd();emit();i=end;continue;
    }
    if(lineComment){if(ch==='\n'){emit();lineComment=false;}else line+=ch;continue;}
    if(blockComment){line+=ch;if(ch==='*'&&next==='/'){line+='/';i++;blockComment=false;}else if(ch==='\n')emit();continue;}
    if(quote){line+=ch;if(escaped)escaped=false;else if(ch==='\\')escaped=true;else if(ch===quote)quote='';continue;}
    if(ch==='/'&&next==='/'){space();line+='//';i++;lineComment=true;continue;}
    if(ch==='/'&&next==='*'){space();line+='/*';i++;blockComment=true;continue;}
    if(ch==='"'||ch==="'"||ch==='`'){line+=ch;quote=ch;continue;}
    if(ch==='('){if(/\b(?:if|for|while|switch)\s*$/.test(line))space();parenDepth++;line+=ch;continue;}
    if(ch===')'){
      parenDepth=Math.max(0,parenDepth-1);line+=ch;
      if(parenDepth===0&&/^\s*(?:if|while)\s*\(/.test(line)&&/^\s*return\b[^;]*;/.test(source.slice(i+1))){line+=' {';emit();indent++;closeInlineReturnBlock=true;}
      continue;
    }
    if(ch===','){line+=',';space();continue;}
    if(ch==='?'){space();line+='?';space();continue;}
    if(ch===':'&&line.includes('?')&&next!==':'){space();line+=':';space();continue;}
    if(ch==='{'||ch==='}'){
      if(ch==='{'){
        emit();line='{';emit();indent++;
      }else{
        emit();indent=Math.max(0,indent-1);line='}';
        let j=i+1;while(j<source.length&&/\s/.test(source[j]))j++;
        if(source[j]===';'||source[j]===','){line+=source[j];i=j;emit();}
        else emit();
      }
      continue;
    }
    if(ch===';'&&parenDepth===0){line+=';';emit();if(closeInlineReturnBlock){indent=Math.max(0,indent-1);line='}';emit();closeInlineReturnBlock=false;}continue;}
    if('=+-*/%<>!&|'.includes(ch)){
      const previous=line.trimEnd().slice(-1);
      const unaryAddress=ch==='&'&&next!=='&'&&(!previous||/[([{,=:?]/.test(previous));
      space();let operator=ch;
      if('=+-*/%<>!&|'.includes(next||'')&&(next===ch||next==='='||ch==='-'&&next==='>'||ch===':'&&next===':')){operator+=next;i++;}
      line+=operator;if(!unaryAddress)space();continue;
    }
    if(ch==='\n'||ch==='\r'){emit();continue;}
    if(ch===' '||ch==='\t'){space();continue;}
    line+=ch;
  }
  emit();
  return lines.join('\n').replace(/((?:^#\s*include[^\n]*\n)+)(?=(?:int|void|float|double|char|long|short|unsigned|signed|static|public|class|fn|func|function)\b)/m,'$1\n').trim();
}
