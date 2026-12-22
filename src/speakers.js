/* ---------- speaker pass: where each turn starts and who said it (Coach / Customer / …), run before the audit ----------
   The prompt is app/speaker_prompt.txt. Its result is saved on the call (st.spk) and the audit reads the labelled
   transcript instead of working the speakers out itself. QA can change any label in the Speakers panel. */
const SPK={C:'Coach',K:'Customer',S:'Other staff',O:'Other person','?':'Unclear'},SPK_CODES=['C','K','S','O','?'];
let SPK_ON=(()=>{try{return localStorage.getItem('aqa-spk')!=='0'}catch(_){return true}})();
let SPK_PROMPT_DEFAULT='',SPK_PROMPT='',SPK_KEY='',SPK_FILT='all';const SPK_BUSY={};
const SPK_WIN=40,SPK_CTX=8,SPK_PAR=3;/* lines per request (the size that was tested), lines of context before each window, requests at a time */
let SPK_RUNS=(()=>{try{return localStorage.getItem('aqa-spk-runs')==='1'?1:3}catch(_){return 3}})();/* 3 (default) = ask three times, take the majority word by word, and rate the call by how often the runs agree */
function spkBase(){return((SPK_PROMPT_DEFAULT.match(/Speaker prompt (S-[\w.]+)/)||[])[1])||'S-v3'}
function spkVer(){return spkBase()+(SPK_PROMPT&&SPK_PROMPT!==SPK_PROMPT_DEFAULT?' (edited)':'')}
function spkHash(s){s=String(s||'');let h=0;for(let i=0;i<s.length;i++)h=(h*31+s.charCodeAt(i))>>>0;return h.toString(36)+'.'+s.length}
/* the spoken lines of a transcript: header lines in [brackets] and silence markers are left out */
function tLines(t){const out=[];String(t||'').split('\n').forEach((raw,i)=>{let s=raw.trim();if(!s||/^\[(Transcript:|No coach|Speakers labelled)/.test(s)||/\(no speech transcribed/.test(s))return;
  let ts='';const m=s.match(/^\[(~?\d{1,2}:\d{2}(?::\d{2})?)\]\s*/);if(m){ts=m[1];s=s.slice(m[0].length)}
  let sp='';const lm=s.match(/^([^:\[\]{}]{1,24}):\s+(.*)$/);if(lm&&/^(coach|customer|agent|client|caller|staff|speaker|spk|voice|other|unclear|receptionist|कोच|ग्राहक|कस्टमर|s\d|\d)/i.test(lm[1].trim())){sp=lm[1].trim();s=lm[2]}
  if(s.trim())out.push({i,ts,sp,text:s.trim()})});return out}
/* turns: for each line, where each speaker's turn starts inside it ([{at, code}], the first at 0) */
function spkTurns(p){if(Array.isArray(p?.turns))return p.turns;/* an S-v2 result: one code per line and at most one split */
  return(p?.codes||[]).map((c,k)=>{const t=[{at:0,code:c}],s=p.split?.[k];if(s&&s.at>0)t.push({at:s.at,code:s.code});return t})}
/* labels count as current when they were made for this transcript with the live prompt (any edits to it included);
   labels from an older prompt are made again, unless someone reviewed or corrected them by hand */
function spkValid(st){const p=st?.spk;if(!(p&&p.sig===spkHash(st.transcript)&&spkTurns(p).length))return false;if(!SPK_PROMPT_DEFAULT)return true;
  return String(p.ver||'').split(' ')[0]===spkBase()||!!p.reviewed||Object.keys(p.edited||{}).length>0}
/* the pieces of one line, each with its speaker */
function spkPieces(text,turns){return(turns||[{at:0,code:'?'}]).map((t,i,a)=>({i,code:t.code,text:text.slice(t.at,i+1<a.length?a[i+1].at:text.length).trim()})).filter(x=>x.text)}
/* where a quoted phrase starts in a line, at a word boundary, after position `from` */
function spkFind(text,phrase,from){const T=text.toLowerCase(),P=String(phrase||'').toLowerCase().replace(/\s+/g,' ').trim();if(!P)return -1;
  for(let at=T.indexOf(P,from);at>=0;at=T.indexOf(P,at+1))if(at>from&&/\s/.test(T[at-1]||' '))return at;return -1}
/* the transcript the audit reads: every turn on its own line with its speaker */
function spkTranscript(st){const t=st?.transcript||'';if(!SPK_ON||st?._noSpk||!spkValid(st))return t;const L=tLines(t),p=st.spk,T=spkTurns(p),ed=p.edited||{},by={};L.forEach((x,k)=>by[x.i]=k);
  const out=[`[Speakers labelled before the audit by the speaker pass ${p.ver||'S-v3'}${Object.keys(ed).length?', corrected by QA where marked (QA)':''}: each line is one turn by Coach, Customer, Other staff, Other person or Unclear. Trust these labels; for Unclear turns decide from the content and tag Transcript risk.]`];
  t.split('\n').forEach((raw,i)=>{if(/^\s*\[No coach \/ customer labels/.test(raw))return;const k=by[i];if(k==null){out.push(raw);return}
    const x=L[k],tag=x.ts?`[${x.ts}] `:'';for(const pc of spkPieces(x.text,T[k]))out.push(`${tag}${SPK[pc.code]||'Unclear'}${ed[k+'.'+pc.i]?' (QA)':''}: ${pc.text}`)});return out.join('\n')}
function spkNum(L,a,b){return L.slice(a,b).map((x,j)=>`{${a+j+1}} ${x.ts?'['+x.ts+'] ':''}${x.sp?'‹'+x.sp+'› ':''}${x.text}`).join('\n')}
function spkInput(L,a,b){return(SPK_PROMPT||SPK_PROMPT_DEFAULT).replace(/^<!--[\s\S]*?-->\s*/,'').replace(/\{\{LINE_COUNT\}\}/g,String(b-a)).replace(/\{\{FIRST\}\}/g,String(a+1)).replace(/\{\{LAST\}\}/g,String(b))
  .replace('{{CONTEXT}}',a?spkNum(L,Math.max(0,a-SPK_CTX),a):'(none: this is the start of the call)').replace('{{TRANSCRIPT}}',spkNum(L,a,b))}
/* one answer -> turns for lines a..b: [n,"H|M|L","code","first words","code",...] per line */
function spkParse(j,L,a,b,turns,conf){let got=0;
  for(const e of(j.lines||j.turns||[])){if(!Array.isArray(e)||!e.length)continue;const k=+e[0]-1;if(!(k>=a&&k<b))continue;let r=e.slice(1).map(String);
    let c='M';if(/^[HML]$/i.test(r[0]||'')&&r.length>1){c=r[0].toUpperCase();r=r.slice(1)}const first=(r[0]||'?').toUpperCase().slice(0,1);
    const t=[{at:0,code:SPK[first]?first:'?'}];let pos=0;
    for(let i=1;i+1<r.length;i+=2){const code=String(r[i+1]).toUpperCase().slice(0,1),at=spkFind(L[k].text,r[i],pos);if(at>0&&SPK[code]){if(code!==t[t.length-1].code)t.push({at,code});pos=at}}
    turns[k]=t;conf[k]=c;got++}
  return got}
/* the code each word of a line gets from a set of turns */
function spkWordCodes(text,turns){const out=[];for(const m of text.matchAll(/\S+/g)){let c='?';for(const t of turns)if(t.at<=m.index)c=t.code;out.push({at:m.index,code:c})}return out}
/* several runs -> one: the majority per word (a tie that includes Customer goes to Customer, as tested), turns where it changes */
function spkVote(text,runs){const per=runs.map(t=>spkWordCodes(text,t)),out=[];let split=false,same=0;
  per[0].forEach((w,i)=>{const v={};for(const r of per)v[r[i].code]=(v[r[i].code]||0)+1;const best=Math.max(...Object.values(v));if(best<per.length)split=true;if(best===per.length)same++;
    const code=v.K===best?'K':Object.keys(v).find(c=>v[c]===best);if(!out.length||out[out.length-1].code!==code)out.push({at:out.length?w.at:0,code})});
  return{turns:out.length?out:[{at:0,code:'?'}],split,same,n:per[0].length}}
async function runSpeakers(st,prog,ctl){if(!SPK_PROMPT&&!SPK_PROMPT_DEFAULT)throw new Error('The speaker prompt is still loading.');
  const L=tLines(st.transcript);if(!L.length)throw new Error('No transcript lines to label.');
  const R=SPK_RUNS,wins=[];for(let a=0;a<L.length;a+=SPK_WIN)wins.push([a,Math.min(L.length,a+SPK_WIN)]);
  const runs=Array.from({length:R},()=>({turns:L.map(()=>null),conf:L.map(()=>'L')})),notes=[],own=ctl||new AbortController();let done=0,failed=0;
  const jobs=[];for(let r=0;r<R;r++)wins.forEach((w,i)=>jobs.push([r,i]));const total=jobs.length;
  const say=()=>prog&&prog(total>1?`${done} of ${total} requests done${failed?`, ${failed} failed`:''}`:'GPT is reading the transcript');say();
  const worker=async()=>{while(jobs.length){const[r,w]=jobs.shift(),[a,b]=wins[w];let j=null,err=null;
    for(let attempt=0;attempt<3&&!j;attempt++){try{j=await ask(spkInput(L,a,b),null,own,{maxTokens:12000})}catch(e){if(e?.name==='AbortError'||e?.code==='aborted'){own.abort();throw e}err=e;
      if(attempt<2)await new Promise(ok=>setTimeout(ok,/402|credit|rate|429/i.test(e.message||'')?30000:4000))}}
    if(j){const T=runs[r].turns,C=runs[r].conf;const tmp=L.map(()=>null);spkParse(j,L,a,b,tmp,C);for(let k=a;k<b;k++)if(tmp[k])T[k]=tmp[k];if(r===0)for(const n of(Array.isArray(j.notes)?j.notes:[]))notes.push(String(n))}
    else{failed++;notes.unshift(`Lines ${a+1}–${b}${R>1?` (run ${r+1})`:''} could not be segmented (${err?.message||err}).`)}
    done++;say()}};
  await Promise.all(Array.from({length:Math.min(SPK_PAR,total)},worker));
  const turns=[],conf=[];let got=0,unsure=0,agW=0,agN=0;
  L.forEach((x,k)=>{const have=runs.filter(r=>r.turns[k]);if(!have.length){turns.push([{at:0,code:'?'}]);conf.push('L');return}got++;
    if(have.length===1){turns.push(have[0].turns[k]);conf.push(have[0].conf[k]);return}
    const v=spkVote(x.text,have.map(r=>r.turns[k]));turns.push(v.turns);agW+=v.same;agN+=v.n;const lo=have.some(r=>r.conf[k]==='L');conf.push(v.split||lo?'L':have.every(r=>r.conf[k]==='H')?'H':'M');if(v.split)unsure++});
  if(!got)throw new Error(notes[0]||'GPT returned no speakers.');
  if(got<L.length)notes.unshift(`GPT left ${L.length-got} of ${L.length} lines without a speaker: they are marked Unclear.`);
  if(R>1)notes.unshift(`Asked ${R} times and took the majority, word by word. All runs agreed on ${agN?Math.round(agW/agN*100):0}% of the words${unsure?`; they disagreed on ${unsure} line${unsure>1?'s':''} (filter: Runs disagreed)`:''}.`);
  st.spk={ver:spkVer()+(R>1?` ×${R}`:''),sig:spkHash(st.transcript),turns,conf,agree:R>1&&agN?{same:agW,n:agN,runs:R}:null,auto:turns.map(t=>t.map(x=>x.code)),notes,edited:{},at:Date.now()};st.spkErr='';return st.spk}
/* before an audit: label the speakers once if the option is on; a failure is noted and the audit goes on unlabelled */
/* calls sent to the rubric with "Fill without segmenting": the audit reads the unlabelled transcript and works out the speakers itself */
const SPK_SKIP=new Set();
async function spkEnsure(st,prog,ctl){if(!SPK_ON||st._noSpk||SPK_SKIP.has(st.id)||spkValid(st))return'';
  try{SPK_BUSY[st.id]=1;prog&&prog('Step 1 of 2: segmenting coach and customer…');await runSpeakers(st,t=>prog&&prog('Step 1 of 2, speakers: '+t),ctl);await saveCall(st);return''}
  catch(e){if(e?.name==='AbortError'||e?.code==='aborted')throw e;st.spkErr=e.message||String(e);return`Speaker pass failed (${st.spkErr}): the rubric was filled from the unlabelled transcript.`}
  finally{delete SPK_BUSY[st.id]}}
/* words per speaker and number of turns, for the call list and the panel */
function spkSum(st){if(!spkValid(st))return null;const L=tLines(st.transcript),T=spkTurns(st.spk),w={},n={};let all=0;
  L.forEach((x,k)=>{let prev=k?T[k-1]?.at(-1)?.code:null;for(const pc of spkPieces(x.text,T[k])){const c=pc.text.split(/\s+/).length;w[pc.code]=(w[pc.code]||0)+c;all+=c;if(pc.code!==prev)n[pc.code]=(n[pc.code]||0)+1;prev=pc.code}});
  const a={n:0,same:0,tp:0,fp:0,fn:0},A=st.spk.auto;
  if(Array.isArray(A))L.forEach((x,k)=>{for(const pc of spkPieces(x.text,T[k])){const c=pc.text.split(/\s+/).length,g=A[k]?.[pc.i]??pc.code,r=pc.code;a.n+=c;if(g===r)a.same+=c;if(g==='K'&&r==='K')a.tp+=c;else if(g==='K')a.fp+=c;else if(r==='K')a.fn+=c}});
  return{w,n,all,edited:Object.keys(st.spk.edited||{}).length,ver:st.spk.ver,reviewed:st.spk.reviewed||0,acc:a,agree:st.spk.agree||null,flag:(st.spk.conf||[]).filter(c=>c==='L').length}}
/* measured on the hand-labelled excerpts of 5 of the 15 calls (S-15.1, majority of 3 runs): words all 3 runs agree on were wrong 2.2% of the time, disputed words 36% */
const spkEst=g=>g&&g.n?(g.same*0.978+(g.n-g.same)*0.638)/g.n:null;
const spkSumTxt=s=>s&&s.w?(s.agree?`self-check ${Math.round(s.agree.same/s.agree.n*100)}% agreed · `:'')+SPK_CODES.filter(c=>s.w[c]).map(c=>`${SPK[c]} ${Math.round(s.w[c]/s.all*100)}%`).join(' · ')+' of words'+(s.n.K?` · ${s.n.K} customer turns`:' · no customer turns')+(s.edited?` · ${s.edited} corrected`:''):'';

/* ---------- the guided flow: 1 upload, 2 segment, 3 review one by one, 4 fill the rubric ---------- */
let SPK_LIST=[];/* the calls being reviewed, in upload order */
const flowCalls=()=>IDX.filter(c=>!c.trimmed&&(c.lines||0)>0).sort((a,b)=>(a.created||0)-(b.created||0));
function renderFlow(){const el=$('#flowOut');if(!el)return;if(LOADING){el.innerHTML='';return}
  const all=flowCalls(),seg=all.filter(c=>c.spk),rev=seg.filter(c=>c.spk.reviewed),todo=all.filter(c=>!c.spk&&!SPK_BUSY[c.key]),busy=all.filter(c=>SPK_BUSY[c.key]).length;
  const unseg=all.filter(c=>!c.spk&&c.stage==='Uploaded'&&!SPK_BUSY[c.key]&&!['queued','running'].includes(BSTAT[c.key]?.state));const fillRev=rev.filter(c=>c.stage==='Uploaded'&&!['queued','running'].includes(BSTAT[c.key]?.state)),fillSeg=seg.filter(c=>c.stage==='Uploaded'&&!['queued','running'].includes(BSTAT[c.key]?.state)),filled=all.filter(c=>c.stage!=='Uploaded').length;
  const ag=seg.filter(c=>c.spk.agree?.n),agT=ag.reduce((o,c)=>({same:o.same+c.spk.agree.same,n:o.n+c.spk.agree.n}),{same:0,n:0}),est=spkEst(agT);
  const flagged=seg.filter(c=>c.spk.agree?.n&&c.spk.agree.same/c.spk.agree.n<0.95).sort((a,b)=>a.spk.agree.same/a.spk.agree.n-b.spk.agree.same/b.spk.agree.n);
  const selfTxt=!seg.length?'Runs after segmenting':ag.length?`The 3 runs agreed on ${Math.round(agT.same/agT.n*100)}% of words · estimated accuracy ${Math.round(est*100)}% · ${flagged.length?`${flagged.length} call${flagged.length>1?'s':''} below 95% agreement`:'no call below 95% agreement'}`:'Segmented with one run: no self-check (set 3 runs in the Speakers panel)';
  const step=(n,title,status,done,body)=>`<div class="flowstep${done?' done':''}"><div class="flowhead"><span class="flownum">${done?'✓':n}</span><b>${title}</b></div><p class="note">${status}</p>${body}</div>`;
  el.innerHTML=`<div class="card" style="margin-top:14px"><div class="cardh"><h2>Coach / customer segmentation, step by step</h2><p class="note">Upload, segment every call (3 runs each), let the self-check flag the doubtful calls and lines, then fill the rubric. Reviewing is optional.</p></div><div class="flow">
    ${step(1,'Upload transcripts',all.length?`${all.length} call${all.length>1?'s':''} uploaded`:'No calls yet',all.length>0,`<button class="btn sm ghost" data-flowup="1" type="button">Add transcripts</button>`)}
    ${step(2,'Segment speakers',busy?`Segmenting ${busy} call${busy>1?'s':''}…`:`${seg.length} of ${all.length} segmented`,all.length&&seg.length===all.length,`<button class="btn sm" id="flowSeg" type="button" ${todo.length&&!busy?'':'disabled'}>Segment ${todo.length?`the ${todo.length} remaining`:'all'}</button>`)}
    ${step(3,'Self-check',selfTxt,seg.length>0&&!busy,`<button class="btn sm ghost" id="flowFlag" type="button" ${flagged.length?'':'disabled'}>Look at flagged lines${flagged.length?` (${flagged.length} call${flagged.length>1?'s':''})`:''}</button><button class="linkb" id="flowRev" type="button" style="margin-left:8px" ${seg.length?'':'disabled'}>or review every call</button>`)}
    ${step(4,'Fill the rubric',`${filled} of ${all.length} filled`,all.length&&filled===all.length,`<button class="btn sm" id="flowFillAll" type="button" ${fillSeg.length?'':'disabled'}>Fill for all ${fillSeg.length} segmented</button><button class="btn sm ghost" id="flowFillRaw" type="button" style="margin-left:8px" ${unseg.length?'':'disabled'} title="Fill the rubric from the transcript as uploaded, without coach / customer labels: the audit works out who is speaking itself">Fill without segmenting${unseg.length?` (${unseg.length} not segmented)`:''}</button>${fillRev.length&&fillRev.length<fillSeg.length?`<button class="linkb" id="flowFill" type="button" style="margin-left:8px">or only the ${fillRev.length} reviewed</button>`:''}`)}
  </div>${spkAccHtml(rev)}<div class="row" style="margin-top:12px"><button class="btn sm ghost" id="spkListBtn" type="button" ${seg.length?'':'disabled'}>Segmentation list: lines and low-confidence lines per call</button><button class="btn sm ghost" id="spkListCsv" type="button" ${seg.length?'':'disabled'}>Download it as CSV</button></div><div id="spkList">${SPK_LIST_HTML}</div></div>`}
const f1of=(tp,fp,fn)=>{const P=tp+fp?tp/(tp+fp):null,R=tp+fn?tp/(tp+fn):null;return{P,R,F:P!=null&&R!=null&&P+R?2*P*R/(P+R):null}};
const pct=v=>v==null?'–':Math.round(v*100)+'%';
function spkAccHtml(rev){rev=rev.filter(c=>c.spk?.acc?.n);if(!rev.length)return'<p class="note" style="margin-top:12px"><b>Segmentation accuracy</b> appears here once calls are reviewed: it compares GPT\'s labels with your reviewed ones.</p>';
  const by={};for(const c of rev){const v=String(c.spk.ver||'?').replace(/ ×\d+$/,'');(by[v]=by[v]||[]).push(c)}
  const row=(name,cs)=>{const t=cs.reduce((o,c)=>{for(const k of['n','same','tp','fp','fn'])o[k]+=c.spk.acc[k]||0;o.ed+=c.spk.edited||0;return o},{n:0,same:0,tp:0,fp:0,fn:0,ed:0});const f=f1of(t.tp,t.fp,t.fn);
    return `<tr><td><b>${esc(name)}</b></td><td class="num">${cs.length}</td><td class="num">${pct(t.same/t.n)}</td><td class="num">${f.F==null?'–':f.F.toFixed(2)}</td><td class="num">${pct(f.P)}</td><td class="num">${pct(f.R)}</td><td class="num">${t.ed}</td></tr>`};
  return `<div style="margin-top:14px"><h3 style="margin:0 0 4px">Segmentation accuracy, from your reviews</h3><p class="note">GPT's labels compared with the labels after your review, word by word, for the ${rev.length} reviewed call${rev.length>1?'s':''}. A review can change a turn's speaker but not move where a turn starts, so this measures wrong speakers only. Calls reviewed without changes count as fully correct.</p>
    <div class="scroll"><table class="stack"><thead><tr><th>Prompt version</th><th class="num">Calls</th><th class="num">Words GPT got right</th><th class="num">Customer F1</th><th class="num">Customer precision</th><th class="num">Customer recall</th><th class="num">Turns corrected</th></tr></thead><tbody>${Object.entries(by).map(([v,cs])=>row(v,cs)).join('')}${Object.keys(by).length>1?row('All versions',rev):''}</tbody></table></div></div>`}
async function spkReview(key){SPK_LIST=flowCalls().filter(c=>c.spk).map(c=>c.key);
  SPK_KEY=key||SPK_LIST.find(k=>!IDX.find(c=>c.key===k)?.spk?.reviewed)||SPK_LIST[0]||'';SPK_FILT='all';await renderSpeakers();$('#spkOut')?.scrollIntoView({behavior:'smooth',block:'start'})}
async function spkMarkReviewed(){const st=await spkCall();if(!st||!spkValid(st))return;st.spk.reviewed=Date.now();await saveCall(st);if(S.id===st.id)S.spk=st.spk;
  const i=SPK_LIST.indexOf(st.id),next=SPK_LIST.slice(i+1).concat(SPK_LIST.slice(0,i)).find(k=>!IDX.find(c=>c.key===k)?.spk?.reviewed);
  if(next){SPK_KEY=next;await renderSpeakers();$('#spkOut')?.scrollIntoView({behavior:'smooth',block:'start'})}
  else{await renderSpeakers();renderFlow();$('#flowOut')?.scrollIntoView({behavior:'smooth',block:'start'})}}

/* ---------- segmentation list: for every segmented call, its lines and how many are low confidence ---------- */
async function spkListRows(){const out=[];for(const c of flowCalls().filter(c=>c.spk)){const st=await loadCallState(c.key);if(!st||!spkValid(st))continue;
    const L=tLines(st.transcript),T=spkTurns(st.spk),cf=st.spk.conf||[],has=(k,x)=>T[k]?.some(t=>t.code===x),sum=spkSum(st);
    const low=L.filter((x,k)=>cf[k]==='L').length,ag=st.spk.agree;
    out.push({call:st.vars?.CALL_ID||st.id,file:st.file||'',lines:L.length,low,lowPct:L.length?low/L.length*100:0,cust:L.filter((x,k)=>has(k,'K')).length,other:L.filter((x,k)=>has(k,'S')||has(k,'O')).length,unclear:L.filter((x,k)=>has(k,'?')).length,
      agree:ag?.n?ag.same/ag.n*100:null,custWords:sum.all?(sum.w.K||0)/sum.all*100:0,ver:st.spk.ver||''})}
  return out.sort((a,b)=>b.lowPct-a.lowPct)}
let SPK_LIST_HTML='';
const r1=v=>v==null?'':Math.round(v*10)/10;
async function spkListShow(){let el=$('#spkList');if(!el)return;el.innerHTML='<p class="prog pulse">Reading the segmented calls…</p>';const R=await spkListRows();el=$('#spkList');if(!R.length){SPK_LIST_HTML='';if(el)el.innerHTML='';return}
  const T=R.reduce((o,r)=>({lines:o.lines+r.lines,low:o.low+r.low,cust:o.cust+r.cust,other:o.other+r.other,unclear:o.unclear+r.unclear}),{lines:0,low:0,cust:0,other:0,unclear:0});
  SPK_LIST_HTML=`<p class="note" style="margin-top:10px">${R.length} segmented calls, most low-confidence first. Low confidence = the lines under the "Runs disagreed / low confidence" filter: the 3 runs disagreed somewhere in the line, or GPT marked it low confidence. Overall ${T.low} of ${T.lines} lines (${r1(T.low/T.lines*100)}%).</p>
  <div class="scroll" style="max-height:520px"><table class="stack"><thead><tr><th class="num">#</th><th>Call</th><th class="num">Lines</th><th class="num">Low-confidence lines</th><th class="num">% low confidence</th><th class="num">Runs agreed (% of words)</th><th class="num">Lines with the customer</th><th class="num">Lines with another voice</th><th class="num">Lines with unclear</th><th class="num">Customer % of words</th></tr></thead>
  <tbody>${R.map((r,i)=>`<tr><td class="num note">${i+1}</td><td><b>${esc(r.call)}</b><div class="note">${esc(r.ver)}</div></td><td class="num">${r.lines}</td><td class="num">${r.low}</td><td class="num"><b class="${r.lowPct>=30?'bad':''}">${r1(r.lowPct)}%</b></td><td class="num">${r.agree==null?'–':r1(r.agree)+'%'}</td><td class="num">${r.cust}</td><td class="num">${r.other}</td><td class="num">${r.unclear}</td><td class="num">${r1(r.custWords)}%</td></tr>`).join('')}
  <tr><td></td><td><b>All ${R.length} calls</b></td><td class="num"><b>${T.lines}</b></td><td class="num"><b>${T.low}</b></td><td class="num"><b>${r1(T.low/T.lines*100)}%</b></td><td></td><td class="num">${T.cust}</td><td class="num">${T.other}</td><td class="num">${T.unclear}</td><td></td></tr></tbody></table></div>`;if(el)el.innerHTML=SPK_LIST_HTML}
async function spkListCsv(){const R=await spkListRows();if(!R.length)return;const q=v=>`"${String(v??'').replace(/"/g,'""')}"`;
  const csv=[['Call','File','Lines','Low-confidence lines','% low confidence','Runs agreed (% of words)','Lines with the customer','Lines with another voice','Lines with unclear','Customer % of words','Prompt'].map(q).join(','),
    ...R.map(r=>[r.call,r.file,r.lines,r.low,r1(r.lowPct),r1(r.agree),r.cust,r.other,r.unclear,r1(r.custWords),r.ver].map(q).join(','))].join('\r\n');
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'}));a.download='segmentation list.csv';document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},500)}

/* ---------- does segmentation make the audit agree more with the manual auditor? ---------- */
let AB_BUSY=false,AB_STOP=false;
function abRows(audit,man){const auto=Object.fromEntries(rowsOf(audit).map(r=>[r.id,r]));return man.map(m=>({id:m.id,base:auto[m.id]?.outcome||'Not audited (auto)',manual:m.outcome}))}
function abScore(rows){const a=acc(rows,'base'),c=conf(rows,'base');return{all:a.all,crit:a.crit,n:a.n,tp:c.tp,fn:c.fn,tn:c.tn,fp:c.fp}}
const abReady=()=>IDX.filter(c=>c.man&&c.spk&&c.stage!=='Uploaded');
async function abRun(){if(AB_BUSY)return;const keys=abReady().map(c=>c.key);if(!keys.length)return;AB_BUSY=true;AB_STOP=false;const pr=()=>$('#abProg');let done=0;renderAB();
  const N=Math.max(1,Math.min(3,+($('#conc')?.value||2))),Q=[...keys];
  const worker=async()=>{while(Q.length&&!AB_STOP){const k=Q.shift();try{const st=await loadCallState(k);if(!st?.manualRows?.length||!spkValid(st))continue;
      const say=t=>{const el=pr();if(el)el.textContent=`${done} of ${keys.length} done · ${st.vars?.CALL_ID||k}: ${t}`};
      if(!st.audit||st.auditSpk!==st.spk.ver){say('filling with segmentation…');st.audit=await fullAudit(st,say);st.auditSpk=st.spk.ver;st.fw=FW;st.cmp=null}
      say('filling without segmentation…');const raw={...st,_noSpk:true};const j=await fullAudit(raw,say);
      const W=abRows(st.audit,st.manualRows),O=abRows(j,st.manualRows),by=Object.fromEntries(O.map(r=>[r.id,r.base]));
      st.ab={at:Date.now(),spkVer:st.spk.ver,reviewed:!!st.spk.reviewed,with:abScore(W),without:abScore(O),diff:W.filter(r=>r.base!==by[r.id]).map(r=>({id:r.id,with:r.base,without:by[r.id],manual:r.manual}))};
      await saveCall(st);if(S.id===st.id)loadState(JSON.parse(JSON.stringify(st)));AB_DATA[k]=st.ab}
    catch(e){if(e?.name==='AbortError'||e?.code==='aborted')break;const el=pr();if(el)el.textContent=`Could not check ${k}: ${e.message||e}`}
    done++;renderAB()}};
  try{await Promise.all(Array.from({length:N},worker))}finally{AB_BUSY=false;renderAB()}}
const AB_DATA={};
async function abLoad(){for(const c of IDX.filter(c=>c.man&&c.spk)){if(AB_DATA[c.key])continue;const st=await loadCallState(c.key);if(st?.ab)AB_DATA[c.key]=st.ab}renderAB()}
function renderAB(){const el=$('#abOut');if(!el||LOADING)return;const ready=abReady(),res=Object.entries(AB_DATA).filter(([k])=>IDX.some(c=>c.key===k));
  const sum=k=>{const t={tp:0,fn:0,tn:0,fp:0,ok:0,n:0,crit:0};for(const[,a]of res){const x=a[k];t.tp+=x.tp;t.fn+=x.fn;t.tn+=x.tn;t.fp+=x.fp;t.ok+=Math.round(x.all*x.n/100);t.n+=x.n}return{agree:pc1(t.ok,t.n),recall:pc1(t.tp,t.tp+t.fn),spec:pc1(t.tn,t.tn+t.fp)}};
  const W=sum('with'),O=sum('without'),d=(a,b)=>a==null||b==null?'':` (${a>b?'+':''}${Math.round((a-b)*10)/10} pts)`;
  const diffs={better:0,worse:0,other:0};for(const[,a]of res)for(const x of a.diff){if(x.with===x.manual)diffs.better++;else if(x.without===x.manual)diffs.worse++;else diffs.other++}
  el.innerHTML=`<div class="card" style="margin-top:14px;border-left:4px solid var(--accent)"><div class="cardh"><h2>With vs without segmentation</h2><p class="note">For each call with a manual audit and segmented speakers, the rubric is filled twice: with the speaker labels and without them (the audit works the speakers out itself, as before). Both are compared with the manual audit. It costs one extra audit per call.</p></div>
    <div class="row"><button class="btn" id="abGo" type="button" ${ready.length&&!AB_BUSY?'':'disabled'}>Run the check for ${ready.length} call${ready.length===1?'':'s'}</button>${AB_BUSY?'<button class="btn ghost" id="abStop" type="button">Stop</button>':''}<span class="prog ${AB_BUSY?'pulse':''}" id="abProg"></span></div>
    ${ready.length?'':'<p class="note">Needs calls that are segmented, filled and have a manual audit attached.</p>'}
    ${res.length?`<div class="kpis" style="margin-top:12px">${kpi('Agreement with the manual audit',`${fmtP(W.agree)} vs ${fmtP(O.agree)}`,`with vs without segmentation${d(W.agree,O.agree)} · ${res.length} call${res.length===1?"":"s"}`)}${kpi('Recall (true pass ÷ manual passes)',`${fmtP(W.recall)} vs ${fmtP(O.recall)}`,`low = fails coaches who did the job${d(W.recall,O.recall)}`)}${kpi('Specificity (true fail ÷ manual fails)',`${fmtP(W.spec)} vs ${fmtP(O.spec)}`,`low = passes real mistakes${d(W.spec,O.spec)}`)}</div>
    <p class="note">Checks where the two audits differ: <b class="ok">${diffs.better}</b> where only the audit with segmentation matches the manual auditor, <b class="bad">${diffs.worse}</b> where only the one without matches, ${diffs.other} where neither matches.</p>
    <div class="scroll"><table class="stack"><thead><tr><th>Call</th><th class="num">Agreement with</th><th class="num">Agreement without</th><th class="num">Recall with / without</th><th class="num">Specificity with / without</th><th>Checks that differ (with / without / manual)</th></tr></thead><tbody>${res.map(([k,a])=>{const c=IDX.find(x=>x.key===k),pp=x=>({r:pc1(x.tp,x.tp+x.fn),s:pc1(x.tn,x.tn+x.fp)});const w=pp(a.with),o=pp(a.without);
      return `<tr><td><b>${esc(c?.id||k)}</b><div class="note">${esc(a.spkVer||'')}${a.reviewed?' · reviewed':''}</div></td><td class="num">${a.with.all}%</td><td class="num">${a.without.all}%</td><td class="num">${fmtP(w.r)} / ${fmtP(o.r)}</td><td class="num">${fmtP(w.s)} / ${fmtP(o.s)}</td><td class="note">${a.diff.map(x=>`<span class="${x.with===x.manual?'ok':x.without===x.manual?'bad':''}">${esc(x.id)}: ${esc(x.with)} / ${esc(x.without)} / ${esc(x.manual)}</span>`).join(' · ')||'none'}</td></tr>`}).join('')}</tbody></table></div>`:''}</div>`}
document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;if(b.id==='abGo')abRun();else if(b.id==='abStop')AB_STOP=true});

/* ---------- the Speakers panel ---------- */
async function spkOpen(key){await spkReview(key)}
async function spkCall(){if(!SPK_KEY)return null;if(S.id===SPK_KEY)return S;return await loadCallState(SPK_KEY)}
async function spkRun(keys){keys=keys.filter(k=>!SPK_BUSY[k]);if(!keys.length)return;const pr=$('#spkProg');let done=0,failed=0;
  for(const k of keys)SPK_BUSY[k]='Waiting';renderPipeline();
  const N=Math.max(1,Math.min(5,+($('#conc')?.value||2))),Q=[...keys];
  const worker=async()=>{while(Q.length){const k=Q.shift();try{const st=S.id===k?S:await loadCallState(k);if(!st)throw new Error('This call is no longer saved.');if(!String(st.transcript||'').trim())throw new Error('No transcript on this call.');
      SPK_BUSY[k]='Segmenting…';renderPipeline();await runSpeakers(st,t=>{SPK_BUSY[k]=t;const el=document.querySelector(`[data-spkst="${CSS.escape(k)}"]`);if(el)el.textContent='Speakers: '+t});await saveCall(st);if(S.id===k)S.spk=st.spk;done++}
    catch(e){failed++;const el=$('#spkInfo');if(el)el.textContent=`Could not segment ${k}: ${e.message||e}`}
    finally{delete SPK_BUSY[k];renderPipeline();if(SPK_KEY===k)renderSpeakers();if(pr)pr.textContent=`Speakers: ${done} segmented${failed?`, ${failed} failed`:''}${Q.length?` · ${Q.length} waiting`:''}`}}};
  await Promise.all(Array.from({length:N},worker))}
async function spkSet(k,i,code){const st=await spkCall();if(!st||!spkValid(st))return;const p=st.spk;if(!Array.isArray(p.turns))p.turns=spkTurns(p).map(t=>t.map(x=>({...x})));
  const t=p.turns[k]?.[i];if(!t)return;t.code=code;p.edited=p.edited||{};const auto=p.auto?.[k]?.[i]??(p.codes?p.codes[k]:null);if(code===auto)delete p.edited[k+'.'+i];else p.edited[k+'.'+i]=1;
  await saveCall(st);if(S.id===st.id)S.spk=st.spk;renderSpeakers()}
function spkDownload(st){const blob=new Blob([spkTranscript({...st,transcript:st.transcript})],{type:'text/plain;charset=utf-8'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`${st.vars?.CALL_ID||st.id} speakers.txt`;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},500)}
async function renderSpeakers(){const el=$('#spkOut');if(!el)return;if(!SPK_KEY){el.innerHTML='';return}const st=await spkCall();
  if(!st){el.innerHTML='';SPK_KEY='';return}
  const id=st.vars?.CALL_ID||st.id,busy=SPK_BUSY[st.id],ok=spkValid(st),L=ok?tLines(st.transcript):[],p=st.spk,sum=spkSum(st);
  const pos=SPK_LIST.indexOf(st.id),nRev=SPK_LIST.filter(k=>IDX.find(c=>c.key===k)?.spk?.reviewed).length;
  const nav=pos<0?'':`<div class="row spknav"><button class="btn sm ghost" data-spknav="-1" type="button" ${pos>0?'':'disabled'}>‹ Previous</button>
    <select id="spkJump" aria-label="Go to a call">${SPK_LIST.map((k,j)=>{const c=IDX.find(x=>x.key===k);return `<option value="${esc(k)}" ${k===st.id?'selected':''}>${j+1}. ${esc(c?.id||k)}${c?.spk?.reviewed?'  ✓ reviewed':''}</option>`}).join('')}</select>
    <button class="btn sm ghost" data-spknav="1" type="button" ${pos<SPK_LIST.length-1?'':'disabled'}>Next ›</button>
    <span class="note">Call ${pos+1} of ${SPK_LIST.length} · ${nRev} reviewed</span>
    ${ok?`<button class="btn sm" data-spkok="1" type="button">${p.reviewed?'Reviewed ✓ · go to the next':'Mark reviewed and go to the next'}</button>`:''}</div>`;
  const head=`${nav}<div class="cardh"><h2>Speakers · ${esc(id)}${ok&&p.reviewed?' <span class="note ok">✓ reviewed</span>':''}</h2><div class="row"><button class="btn sm" data-spkrun="${esc(st.id)}" ${busy?'disabled':''}>${ok?'Segment again':'Segment coach / customer'}</button>${ok?`<button class="btn sm ghost" data-spkdl="${esc(st.id)}">Download labelled transcript</button>`:''}<button class="btn sm ghost" data-spkclose="1">Close</button></div>
    <p class="note">${busy?esc(typeof busy==='string'?busy:'Segmenting…'):ok?`${p.agree?.n?`<b>Self-check: the ${p.agree.runs} runs agreed on ${Math.round(p.agree.same/p.agree.n*100)}% of words (estimated accuracy ${Math.round(spkEst(p.agree)*100)}%).</b> `:''}${esc(spkSumTxt(sum).replace(/^self-check \d+% agreed · /,''))} · ${esc(p.ver||'')} · ${new Date(p.at).toLocaleString(undefined,{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}${st.audit?' · change a label, then Re-fill the rubric to use it':''}`:st.spk?(st.spk.sig===spkHash(st.transcript)?`Labelled with an older speaker prompt (${esc(String(st.spk.ver||'').split(' ')[0])}); the live prompt is ${esc(spkBase())}: segment again.`:'The transcript changed since the speakers were labelled: segment again.'):st.spkErr?'Last try failed: '+esc(st.spkErr):'Not segmented yet.'}</p>
    ${ok&&p.notes?.length?`<details class="more"><summary class="note">${p.notes.length} note${p.notes.length>1?'s':''} from GPT</summary><ul class="note">${p.notes.map(n=>`<li>${esc(n)}</li>`).join('')}</ul></details>`:''}</div>`;
  const T=ok?spkTurns(p):[],has=(k,c)=>T[k]?.some(t=>t.code===c);
  const cnt=f=>L.filter((x,k)=>f(k)).length,F={all:()=>true,K:k=>has(k,'K'),other:k=>has(k,'S')||has(k,'O'),'?':k=>has(k,'?'),low:k=>p.conf?.[k]==='L',edited:k=>Object.keys(p.edited||{}).some(e=>e.split('.')[0]==k),split:k=>(T[k]?.length||0)>1};
  const FL={all:'All lines',K:'With the customer',other:'With another voice',['?']:'Unclear',low:'Runs disagreed / low confidence',edited:'Corrected',split:'Several speakers'};
  const rows=ok?L.map((x,k)=>({x,k})).filter(({k})=>F[SPK_FILT](k)):[];
  const sel=(k,i,c)=>`<select data-spkline="${k}" data-spkturn="${i}" class="spk spk-${c==='?'?'U':c}" aria-label="Speaker of turn ${i+1} in line ${k+1}">${SPK_CODES.map(o=>`<option value="${o}" ${c===o?'selected':''}>${SPK[o]}</option>`).join('')}</select>`;
  const txt=(x,k)=>spkPieces(x.text,T[k]).map(pc=>`<span class="spk-turn">${sel(k,pc.i,pc.code)}${p.edited?.[k+'.'+pc.i]?'<span class="note"> QA</span>':''} ${esc(pc.text)}</span>`).join(' ');
  el.innerHTML=`<div class="card" style="margin-top:14px;border-left:4px solid var(--accent)">${head}
    ${ok?`<div class="chips" style="margin:8px 0">${Object.keys(F).map(f=>`<button data-spkf="${f}" aria-pressed="${SPK_FILT===f}">${FL[f]} (${cnt(F[f])})</button>`).join('')}</div>
    <div class="scroll" style="max-height:560px"><table class="stack"><thead><tr><th class="num">#</th><th>Time</th><th>Turns: speaker, then what they said</th><th></th></tr></thead><tbody>${rows.map(({x,k})=>`<tr><td class="num note">${k+1}</td><td class="ts">${esc(x.ts)}</td><td>${x.sp?`<span class="note">‹${esc(x.sp)}›</span> `:''}${txt(x,k)}</td><td class="note">${p.conf?.[k]==='L'?'low':''}</td></tr>`).join('')||'<tr><td colspan="4" class="note">No lines match this filter.</td></tr>'}</tbody></table></div>`:''}
    <p class="note" style="margin-top:10px"><label style="display:inline-flex;gap:6px;align-items:center">Each segmentation asks GPT <select id="spkRuns" style="width:auto;padding:2px 6px"><option value="3" ${SPK_RUNS===3?'selected':''}>3 times, takes the majority and self-checks (recommended)</option><option value="1" ${SPK_RUNS===1?'selected':''}>once (cheaper, no self-check)</option></select></label> · 3 runs were more accurate in testing (customer F1 0.84 vs 0.82), and where they disagree is where the mistakes are. It costs 3× as much.</p>
    <details class="more" style="margin-top:10px"><summary>View and edit the speaker prompt <span class="note">${esc(spkVer())}</span></summary><textarea class="big" id="spkTa" spellcheck="false" style="margin-top:8px;min-height:420px">${esc(SPK_PROMPT)}</textarea><div class="row" style="margin-top:8px"><button class="btn sm ghost" id="spkReset" type="button" ${SPK_PROMPT===SPK_PROMPT_DEFAULT?'disabled':''}>Reset to app/speaker_prompt.txt</button><span class="note">Edits are kept in this browser and used for every new segmentation.</span></div></details>
  </div>`}
document.addEventListener('click',async e=>{const b=e.target.closest('button');if(!b)return;
  if(b.dataset.spk){spkOpen(b.dataset.spk)}
  else if(b.dataset.spkrun){spkRun([b.dataset.spkrun]).then(renderSpeakers);renderSpeakers()}
  else if(b.dataset.spkdl){const st=await spkCall();if(st)spkDownload(st)}
  else if(b.dataset.spkclose){SPK_KEY='';SPK_LIST=[];renderSpeakers()}
  else if(b.dataset.spknav){const i=SPK_LIST.indexOf(SPK_KEY)+(+b.dataset.spknav);if(SPK_LIST[i]){SPK_KEY=SPK_LIST[i];SPK_FILT='all';await renderSpeakers();$('#spkOut')?.scrollIntoView({behavior:'smooth',block:'start'})}}
  else if(b.dataset.spkok){spkMarkReviewed()}
  else if(b.dataset.flowup){$('#tFile').click()}
  else if(b.id==='flowSeg'){const keys=flowCalls().filter(c=>!c.spk&&!SPK_BUSY[c.key]).map(c=>c.key);if(keys.length)spkRun(keys).then(()=>{renderFlow();spkReview()})}
  else if(b.id==='flowRev'){spkReview()}
  else if(b.id==='spkListBtn'){spkListShow()}
  else if(b.id==='spkListCsv'){spkListCsv()}
  else if(b.id==='flowFlag'){const f=flowCalls().filter(c=>c.spk?.agree?.n&&c.spk.agree.same/c.spk.agree.n<0.95).sort((a,b)=>a.spk.agree.same/a.spk.agree.n-b.spk.agree.same/b.spk.agree.n);if(f.length){await spkReview(f[0].key);SPK_FILT='low';await renderSpeakers()}}
  else if(b.id==='flowFill'){runBatch(flowCalls().filter(c=>c.spk?.reviewed&&c.stage==='Uploaded').map(c=>c.key))}
  else if(b.id==='flowFillAll'){runBatch(flowCalls().filter(c=>c.spk&&c.stage==='Uploaded').map(c=>c.key))}
  else if(b.id==='flowFillRaw'){const ks=flowCalls().filter(c=>!c.spk&&c.stage==='Uploaded'&&!SPK_BUSY[c.key]&&!['queued','running'].includes(BSTAT[c.key]?.state)).map(c=>c.key);for(const k of ks)SPK_SKIP.add(k);runBatch(ks)}
  else if(b.dataset.spkf){SPK_FILT=b.dataset.spkf;renderSpeakers()}
  else if(b.id==='spkSel'){spkRun([...SEL].filter(k=>IDX.some(c=>c.key===k)))}
  else if(b.id==='spkReset'){SPK_PROMPT=SPK_PROMPT_DEFAULT;try{localStorage.removeItem('aqa-spk-prompt-'+spkBase())}catch(_){}renderSpeakers()}});
document.addEventListener('change',async e=>{if(e.target.id==='spkJump'){SPK_KEY=e.target.value;SPK_FILT='all';await renderSpeakers();return}
  const s=e.target.closest('[data-spkline]');if(s)spkSet(+s.dataset.spkline,+s.dataset.spkturn||0,s.value);
  if(e.target.id==='spkRuns'){SPK_RUNS=+e.target.value===3?3:1;try{localStorage.setItem('aqa-spk-runs',String(SPK_RUNS))}catch(_){}}
  if(e.target.classList?.contains('spkT')){SPK_ON=e.target.checked;for(const x of document.querySelectorAll('.spkT'))x.checked=SPK_ON;try{localStorage.setItem('aqa-spk',SPK_ON?'1':'0')}catch(_){}}});
document.addEventListener('input',e=>{if(e.target.id==='spkTa'){SPK_PROMPT=e.target.value;try{SPK_PROMPT!==SPK_PROMPT_DEFAULT?localStorage.setItem('aqa-spk-prompt-'+spkBase(),SPK_PROMPT):localStorage.removeItem('aqa-spk-prompt-'+spkBase())}catch(_){}const r=$('#spkReset');if(r)r.disabled=SPK_PROMPT===SPK_PROMPT_DEFAULT}});
/* saved call summaries made with an older speaker prompt show as not segmented, so "Segment all" makes them again */
function spkStale(){if(!SPK_PROMPT_DEFAULT||typeof IDX==='undefined')return;let n=0;for(const c of IDX)if(c.spk&&String(c.spk.ver||'').split(' ')[0]!==spkBase()&&!c.spk.reviewed&&!c.spk.edited){c.spk=null;n++}if(n&&typeof renderAll==='function')renderAll()}
fetch('speaker_prompt.txt').then(r=>{if(!r.ok)throw 0;return r.text()}).then(t=>{SPK_PROMPT_DEFAULT=t;let s=null;try{localStorage.removeItem('aqa-spk-prompt');s=localStorage.getItem('aqa-spk-prompt-'+spkBase())}catch(_){}SPK_PROMPT=s||t;spkStale()}).catch(()=>{});
for(const x of document.querySelectorAll('.spkT'))x.checked=SPK_ON;
