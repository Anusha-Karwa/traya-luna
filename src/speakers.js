/* ---------- speaker pass: who said each line (Coach / Customer / …), run before the audit ----------
   The prompt is app/speaker_prompt.txt. Its result is saved on the call (st.spk) and the audit reads the labelled
   transcript instead of working the speakers out itself. QA can change any label in the Speakers panel. */
const SPK={C:'Coach',K:'Customer',S:'Other staff',O:'Other person','?':'Unclear'},SPK_CODES=['C','K','S','O','?'];
let SPK_ON=(()=>{try{return localStorage.getItem('aqa-spk')!=='0'}catch(_){return true}})();
let SPK_PROMPT_DEFAULT='',SPK_PROMPT='',SPK_KEY='',SPK_FILT='all';const SPK_BUSY={};
function spkVer(){return 'S-v2'+(SPK_PROMPT&&SPK_PROMPT!==SPK_PROMPT_DEFAULT?' (edited)':'')}
function spkHash(s){s=String(s||'');let h=0;for(let i=0;i<s.length;i++)h=(h*31+s.charCodeAt(i))>>>0;return h.toString(36)+'.'+s.length}
/* the spoken lines of a transcript: header lines in [brackets] and silence markers are left out */
function tLines(t){const out=[];String(t||'').split('\n').forEach((raw,i)=>{let s=raw.trim();if(!s||/^\[(Transcript:|No coach|Speakers labelled)/.test(s)||/\(no speech transcribed/.test(s))return;
  let ts='';const m=s.match(/^\[(\d{1,2}:\d{2}(?::\d{2})?)\]\s*/);if(m){ts=m[1];s=s.slice(m[0].length)}
  let sp='';const lm=s.match(/^([^:\[\]{}]{1,24}):\s+(.*)$/);if(lm&&/^(coach|customer|agent|client|caller|staff|speaker|spk|other|unclear|receptionist|कोच|ग्राहक|कस्टमर|s\d|\d)/i.test(lm[1].trim())){sp=lm[1].trim();s=lm[2]}
  if(s.trim())out.push({i,ts,sp,text:s.trim()})});return out}
function spkValid(st){const p=st?.spk;return !!(p&&p.sig===spkHash(st.transcript)&&Array.isArray(p.codes)&&p.codes.length)}
function spkCut(text,at){return[text.slice(0,at).trim(),text.slice(at).trim()]}
/* the transcript the audit reads: every line carries its speaker */
function spkTranscript(st){const t=st?.transcript||'';if(!SPK_ON||!spkValid(st))return t;const L=tLines(t),p=st.spk,ed=p.edited||{},by={};L.forEach((x,k)=>by[x.i]=k);
  const out=[`[Speakers labelled before the audit by the speaker pass ${p.ver||'S-v2'}${Object.keys(ed).length?', corrected by QA where marked (QA)':''}: Coach, Customer, Other staff, Other person, Unclear. Trust these labels; for Unclear lines decide from the content and tag Transcript risk.]`];
  t.split('\n').forEach((raw,i)=>{if(/^\s*\[No coach \/ customer labels/.test(raw))return;const k=by[i];if(k==null){out.push(raw);return}
    const x=L[k],tag=x.ts?`[${x.ts}] `:'',q=ed[k]?' (QA)':'',lab=SPK[p.codes[k]]||'Unclear',sp=p.split?.[k];
    if(sp&&sp.at>0&&sp.at<x.text.length){const[a,b]=spkCut(x.text,sp.at);out.push(`${tag}${lab}${q}: ${a}`);out.push(`${tag}${SPK[sp.code]||'Unclear'}${q}: ${b}`)}
    else out.push(`${tag}${lab}${q}: ${x.text}`)});return out.join('\n')}
function spkInput(st){const L=tLines(st.transcript);
  const num=L.map((x,k)=>`{${k+1}} ${x.ts?'['+x.ts+'] ':''}${x.sp?'‹file: '+x.sp+'› ':''}${x.text}`).join('\n');
  return{L,input:(SPK_PROMPT||SPK_PROMPT_DEFAULT).replace(/^<!--[\s\S]*?-->\s*/,'').replace(/\{\{LINE_COUNT\}\}/g,String(L.length)).replace('{{TRANSCRIPT}}',num)}}
async function runSpeakers(st,prog,ctl){if(!SPK_PROMPT&&!SPK_PROMPT_DEFAULT)throw new Error('The speaker prompt is still loading.');
  const{L,input}=spkInput(st);if(!L.length)throw new Error('No transcript lines to label.');
  const j=await ask(input,t=>prog&&prog(String(t).replace(' and the rubric','')),ctl);
  const codes=Array(L.length).fill('?'),conf=Array(L.length).fill('L');let got=0;
  for(const e of(j.speakers||[])){const n=+(Array.isArray(e)?e[0]:e.n)-1,c=String((Array.isArray(e)?e[1]:e.s)||'').toUpperCase().slice(0,1);if(n>=0&&n<L.length&&SPK[c]){codes[n]=c;conf[n]=String((Array.isArray(e)?e[2]:e.c)||'M').toUpperCase().slice(0,1);got++}}
  const split={};for(const x of(j.split||[])){if(!Array.isArray(x))continue;const k=+x[0]-1,ph=String(x[1]||'').trim();if(!L[k]||!ph||!SPK[x[2]])continue;const at=L[k].text.toLowerCase().indexOf(ph.toLowerCase());if(at>0)split[k]={at,code:x[2]}}
  const notes=[...(Array.isArray(j.notes)?j.notes:[])];if(got<L.length)notes.unshift(`GPT left ${L.length-got} of ${L.length} lines without a speaker: they are marked Unclear.`);
  st.spk={ver:spkVer(),sig:spkHash(st.transcript),codes,conf,auto:codes.slice(),split,voices:String(j.voices||''),notes,edited:{},at:Date.now()};st.spkErr='';return st.spk}
/* before an audit: label the speakers once if the option is on; a failure is noted and the audit goes on unlabelled */
async function spkEnsure(st,prog,ctl){if(!SPK_ON||spkValid(st))return'';
  try{SPK_BUSY[st.id]=1;prog&&prog('Step 1 of 2: segmenting coach and customer…');await runSpeakers(st,t=>prog&&prog('Step 1 of 2, speakers: '+t),ctl);await saveCall(st);return''}
  catch(e){if(e?.name==='AbortError'||e?.code==='aborted')throw e;st.spkErr=e.message||String(e);return`Speaker pass failed (${st.spkErr}): the rubric was filled from the unlabelled transcript.`}
  finally{delete SPK_BUSY[st.id]}}
function spkSum(st){if(!spkValid(st))return null;const n={};for(const c of st.spk.codes)n[c]=(n[c]||0)+1;return{n,edited:Object.keys(st.spk.edited||{}).length,ver:st.spk.ver}}
const spkSumTxt=s=>s?SPK_CODES.filter(c=>s.n[c]).map(c=>`${s.n[c]} ${SPK[c]}`).join(' · ')+(s.edited?` · ${s.edited} corrected`:''):'';

/* ---------- the Speakers panel ---------- */
async function spkOpen(key){SPK_KEY=key;SPK_FILT='all';await renderSpeakers();$('#spkOut')?.scrollIntoView({behavior:'smooth',block:'start'})}
async function spkCall(){if(!SPK_KEY)return null;if(S.id===SPK_KEY)return S;return await loadCallState(SPK_KEY)}
async function spkRun(keys){keys=keys.filter(k=>!SPK_BUSY[k]);if(!keys.length)return;const pr=$('#spkProg');let done=0,failed=0;
  for(const k of keys)SPK_BUSY[k]='Waiting';renderPipeline();
  const N=Math.max(1,Math.min(5,+($('#conc')?.value||2))),Q=[...keys];
  const worker=async()=>{while(Q.length){const k=Q.shift();try{const st=S.id===k?S:await loadCallState(k);if(!st)throw new Error('This call is no longer saved.');if(!String(st.transcript||'').trim())throw new Error('No transcript on this call.');
      SPK_BUSY[k]='Segmenting…';renderPipeline();await runSpeakers(st,t=>{SPK_BUSY[k]=t;const el=document.querySelector(`[data-spkst="${CSS.escape(k)}"]`);if(el)el.textContent='Speakers: '+t});await saveCall(st);if(S.id===k)S.spk=st.spk;done++}
    catch(e){failed++;const el=$('#spkInfo');if(el)el.textContent=`Could not segment ${k}: ${e.message||e}`}
    finally{delete SPK_BUSY[k];renderPipeline();if(SPK_KEY===k)renderSpeakers();if(pr)pr.textContent=`Speakers: ${done} segmented${failed?`, ${failed} failed`:''}${Q.length?` · ${Q.length} waiting`:''}`}}};
  await Promise.all(Array.from({length:N},worker))}
async function spkSet(k,code){const st=await spkCall();if(!st||!spkValid(st))return;st.spk.codes[k]=code;st.spk.edited=st.spk.edited||{};if(code===st.spk.auto?.[k])delete st.spk.edited[k];else st.spk.edited[k]=1;await saveCall(st);if(S.id===st.id)S.spk=st.spk;renderSpeakers()}
function spkDownload(st){const blob=new Blob([spkTranscript({...st,transcript:st.transcript})],{type:'text/plain;charset=utf-8'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`${st.vars?.CALL_ID||st.id} speakers.txt`;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},500)}
async function renderSpeakers(){const el=$('#spkOut');if(!el)return;if(!SPK_KEY){el.innerHTML='';return}const st=await spkCall();
  if(!st){el.innerHTML='';SPK_KEY='';return}
  const id=st.vars?.CALL_ID||st.id,busy=SPK_BUSY[st.id],ok=spkValid(st),L=ok?tLines(st.transcript):[],p=st.spk,sum=spkSum(st);
  const head=`<div class="cardh"><h2>Speakers · ${esc(id)}</h2><div class="row"><button class="btn sm" data-spkrun="${esc(st.id)}" ${busy?'disabled':''}>${ok?'Segment again':'Segment coach / customer'}</button>${ok?`<button class="btn sm ghost" data-spkdl="${esc(st.id)}">Download labelled transcript</button>`:''}<button class="btn sm ghost" data-spkclose="1">Close</button></div>
    <p class="note">${busy?esc(typeof busy==='string'?busy:'Segmenting…'):ok?`${esc(spkSumTxt(sum))} · ${esc(p.ver||'')} · ${new Date(p.at).toLocaleString(undefined,{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}${st.audit?' · change a label, then Re-fill the rubric to use it':''}`:st.spk?'The transcript changed since the speakers were labelled: segment again.':st.spkErr?'Last try failed: '+esc(st.spkErr):'Not segmented yet.'}</p>
    ${ok&&p.voices?`<p class="note">GPT: ${esc(p.voices)}</p>`:''}${ok&&p.notes?.length?`<details class="more"><summary class="note">${p.notes.length} note${p.notes.length>1?'s':''} from GPT</summary><ul class="note">${p.notes.map(n=>`<li>${esc(n)}</li>`).join('')}</ul></details>`:''}</div>`;
  const cnt=f=>L.filter((x,k)=>f(k)).length,F={all:()=>true,C:k=>p.codes[k]==='C',K:k=>p.codes[k]==='K',other:k=>['S','O'].includes(p.codes[k]),'?':k=>p.codes[k]==='?',low:k=>p.conf?.[k]==='L',edited:k=>p.edited?.[k],split:k=>p.split?.[k]};
  const FL={all:'All',C:'Coach',K:'Customer',other:'Other',['?']:'Unclear',low:'Low confidence',edited:'Corrected',split:'Two speakers'};
  const rows=ok?L.map((x,k)=>({x,k})).filter(({k})=>F[SPK_FILT](k)):[];
  const sel=k=>`<select data-spkline="${k}" class="spk spk-${p.codes[k]==='?'?'U':p.codes[k]}" aria-label="Speaker of line ${k+1}">${SPK_CODES.map(c=>`<option value="${c}" ${p.codes[k]===c?'selected':''}>${SPK[c]}</option>`).join('')}</select>`;
  const txt=(x,k)=>{const s=p.split?.[k];if(s){const[a,b]=spkCut(x.text,s.at);return `${esc(a)} <span class="spk-split">→ ${esc(SPK[s.code])}:</span> ${esc(b)}`}return esc(x.text)};
  el.innerHTML=`<div class="card" style="margin-top:14px;border-left:4px solid var(--accent)">${head}
    ${ok?`<div class="chips" style="margin:8px 0">${Object.keys(F).map(f=>`<button data-spkf="${f}" aria-pressed="${SPK_FILT===f}">${FL[f]} (${cnt(F[f])})</button>`).join('')}</div>
    <div class="scroll" style="max-height:560px"><table class="stack"><thead><tr><th class="num">#</th><th>Time</th><th>Speaker</th><th></th><th>Line</th></tr></thead><tbody>${rows.map(({x,k})=>`<tr><td class="num note">${k+1}</td><td class="ts">${esc(x.ts)}</td><td>${sel(k)}</td><td class="note">${p.edited?.[k]?'QA':p.conf?.[k]==='L'?'low':''}</td><td>${x.sp?`<span class="note">‹${esc(x.sp)}›</span> `:''}${txt(x,k)}</td></tr>`).join('')||'<tr><td colspan="5" class="note">No lines match this filter.</td></tr>'}</tbody></table></div>`:''}
    <details class="more" style="margin-top:10px"><summary>View and edit the speaker prompt <span class="note">${esc(spkVer())}</span></summary><textarea class="big" id="spkTa" spellcheck="false" style="margin-top:8px;min-height:420px">${esc(SPK_PROMPT)}</textarea><div class="row" style="margin-top:8px"><button class="btn sm ghost" id="spkReset" type="button" ${SPK_PROMPT===SPK_PROMPT_DEFAULT?'disabled':''}>Reset to app/speaker_prompt.txt</button><span class="note">Edits are kept in this browser and used for every new segmentation.</span></div></details>
  </div>`}
document.addEventListener('click',async e=>{const b=e.target.closest('button');if(!b)return;
  if(b.dataset.spk){spkOpen(b.dataset.spk)}
  else if(b.dataset.spkrun){spkRun([b.dataset.spkrun]).then(renderSpeakers);renderSpeakers()}
  else if(b.dataset.spkdl){const st=await spkCall();if(st)spkDownload(st)}
  else if(b.dataset.spkclose){SPK_KEY='';renderSpeakers()}
  else if(b.dataset.spkf){SPK_FILT=b.dataset.spkf;renderSpeakers()}
  else if(b.id==='spkSel'){spkRun([...SEL].filter(k=>IDX.some(c=>c.key===k)))}
  else if(b.id==='spkReset'){SPK_PROMPT=SPK_PROMPT_DEFAULT;try{localStorage.removeItem('aqa-spk-prompt')}catch(_){}renderSpeakers()}});
document.addEventListener('change',e=>{const s=e.target.closest('[data-spkline]');if(s)spkSet(+s.dataset.spkline,s.value);
  if(e.target.classList?.contains('spkT')){SPK_ON=e.target.checked;for(const x of document.querySelectorAll('.spkT'))x.checked=SPK_ON;try{localStorage.setItem('aqa-spk',SPK_ON?'1':'0')}catch(_){}}});
document.addEventListener('input',e=>{if(e.target.id==='spkTa'){SPK_PROMPT=e.target.value;try{SPK_PROMPT!==SPK_PROMPT_DEFAULT?localStorage.setItem('aqa-spk-prompt',SPK_PROMPT):localStorage.removeItem('aqa-spk-prompt')}catch(_){}const r=$('#spkReset');if(r)r.disabled=SPK_PROMPT===SPK_PROMPT_DEFAULT}});
fetch('speaker_prompt.txt').then(r=>{if(!r.ok)throw 0;return r.text()}).then(t=>{SPK_PROMPT_DEFAULT=t;let s=null;try{s=localStorage.getItem('aqa-spk-prompt')}catch(_){}SPK_PROMPT=s||t}).catch(()=>{});
for(const x of document.querySelectorAll('.spkT'))x.checked=SPK_ON;
