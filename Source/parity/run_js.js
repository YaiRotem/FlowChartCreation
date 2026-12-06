const S=require('../src/engine/simple.js'); const fs=require('fs');
const cases=JSON.parse(fs.readFileSync(__dirname+'/cases.json','utf8'));
const pick=r=>({code:r.code,layoutCode:r.layoutCode||'',loops:(r.loops||[]).map(l=>[l.from,l.to,l.label]),ends:r.ends||[],entries:(r.entries||[]).map(e=>[e.name,e.id,e.line]),blocks:(r.blocks||[]).map(b=>[b.id,b.name,b.shared,b.line,b.answers.map(a=>[a.label,a.line])]),issues:r.issues.map(i=>[i.level,i.code,i.line,i.x||'',i.s||'']),levels:r.levels||null});
const out=cases.map(c=>{const d=S.compileDoc(c.src,{dir:c.dir,rtl:c.rtl,shared:c.shared,depthLimit:c.depthLimit,selfName:c.selfName,stepsWord:'steps',notes:c.notes});
  const secs={}; for(const k of Object.keys(d.sections)) secs[k]=pick(d.sections[k]);
  return {ok:d.ok,main:pick(d.main),sections:secs,issues:d.issues.map(i=>[i.level,i.code,i.line,i.x||'',i.s||'']),uses:d.uses,depth:d.depth,depthLimit:d.depthLimit,depthNeeded:d.depthNeeded};});
fs.writeFileSync(__dirname+'/js_out.json',JSON.stringify(out));
