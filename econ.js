// AQA Economics: everything around the trainer engine. Spec map (ratings, PMT links, lessons), Past papers (marks, topics,
// feedback from both people, uploaded answers), Insights (topic × mark-type, feedback patterns), sign-in and sync.
// Loaded in <head>, before the engine: it provides window.claude.use('db') so the engine's lesson progress syncs too.
const EC=(()=>{
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const CFG=typeof EC_CFG!=='undefined'?EC_CFG:{};const LIVE=!!(CFG.url&&CFG.key&&window.supabase);
const LV={strong:'Strong',mixed:'Mixed',weak:'Weak','':'Not rated'};
let role=null,me=null,sb=null;
const D={R:{},P:{},Q:{},H:{},files:{}};   // ratings, papers, question log, homework, answer files (per paper)
let readyRes;const ready=new Promise(r=>readyRes=r);

// ---------------- storage: Supabase when configured, else this browser (for trying it out) ----------------
const LKEY='aqa-econ-local';
const local={load(){try{const x=JSON.parse(localStorage.getItem(LKEY)||'{}');Object.assign(D,{R:x.R||{},P:x.P||{},Q:x.Q||{},H:x.H||{},files:x.files||{}})}catch(e){}
   if(!Object.keys(D.R).length&&typeof DEV_SEED!=='undefined'){for(const[k,v]of Object.entries(DEV_SEED))D.R[k]={level:v[0],note:v[1]||'',by_role:'tutee'};local.save()}},
  save(){try{localStorage.setItem(LKEY,JSON.stringify(D))}catch(e){toast('This browser is out of space; large uploads are not kept in the try-out mode.')}}};
async function loadAll(){
 if(!LIVE){local.load();return}
 const [r,p,q,h]=await Promise.all(['ratings','papers','qlog','homework'].map(t=>sb.from(t).select('*')));
 for(const x of [r,p,q])if(x.error)throw x.error;
 D.R=Object.fromEntries(r.data.map(x=>[x.code,x]));D.P=Object.fromEntries(p.data.map(x=>[x.id,x]));D.Q=Object.fromEntries(q.data.map(x=>[x.id,x]));
 D.H=h.error?{}:Object.fromEntries(h.data.map(x=>[x.id,x]))}
async function put(table,row,keyName){const map={ratings:D.R,papers:D.P,qlog:D.Q,homework:D.H}[table],k=row[keyName];map[k]={...(map[k]||{}),...row};
 if(!LIVE){local.save();return}
 setSync('Saving…');const {data,error}=await sb.from(table).upsert(map[k]).select().single();
 if(error){setSync('Not saved: '+error.message);toast('Not saved: '+error.message);return}
 map[k]=data;setSync('Saved')}
async function listFiles(pid){if(!LIVE)return D.files[pid]||[];
 const {data,error}=await sb.storage.from('answers').list(pid,{sortBy:{column:'created_at',order:'asc'}});if(error)return [];
 const out=[];for(const f of data){const {data:u}=await sb.storage.from('answers').createSignedUrl(pid+'/'+f.name,3600);out.push({name:f.name,url:u&&u.signedUrl})}return out}
async function upload(pid,file){const name=Date.now()+'-'+file.name.replace(/[^\w.\-]+/g,'_');
 if(!LIVE){if(file.size>1.5e6){toast('Try-out mode keeps files up to 1.5 MB. With sync set up, any size works.');return}
  const url=await new Promise(ok=>{const r=new FileReader();r.onload=()=>ok(r.result);r.readAsDataURL(file)});(D.files[pid]=D.files[pid]||[]).push({name,url});local.save();return}
 const {error}=await sb.storage.from('answers').upload(pid+'/'+name,file);if(error)toast('Upload failed: '+error.message)}
async function delFile(pid,name){if(!LIVE){D.files[pid]=(D.files[pid]||[]).filter(f=>f.name!==name);local.save();return}
 const {error}=await sb.storage.from('answers').remove([pid+'/'+name]);if(error)toast('Could not delete: '+error.message)}

// ---------------- the engine's progress sync (lessons), via window.claude.use('db') ----------------
const PDB={doc:id=>({
 async get(){const {data,error}=await sb.from('progress').select('state').eq('id',id).maybeSingle();if(error)throw error;return {exists:!!data,data:()=>data?{state:data.state}:null}},
 async set(obj){if(role!=='tutee')return;   // the tutor sees the tutee's lessons but never writes them
  let st=obj.state;try{const {data}=await sb.from('progress').select('state').eq('id',id).maybeSingle();
   if(data&&data.state&&typeof merge==='function'){st=merge(normalize(JSON.parse(JSON.stringify(data.state))),st)}}catch(e){}
  const {error}=await sb.from('progress').upsert({id,state:st,updated_at:new Date().toISOString()});if(error)throw error}})};
if(LIVE)window.claude={use:async n=>{await ready;return n==='db'&&role?PDB:null}};

// ---------------- helpers over the data ----------------
const lvl=code=>(D.R[code]&&D.R[code].level)||'';
const chip=(l,extra='')=>`<span class="ec-chip ec-${l||'none'}" ${extra}>${LV[l]}</span>`;
const qsOf=pid=>{const pp=PAPERS.find(x=>x.id===pid),L=layout(pp.p),base=L.qs.map(x=>({...x,id:pid+'|'+x.q,custom:false}));
 const extra=Object.values(D.Q).filter(r=>r.paper===pid&&!base.some(b=>b.id===r.id)).map(r=>({q:r.q,max:r.max,id:r.id,custom:true}));return [...base,...extra]};
const pct=(s,m)=>m?s/m:null;
// which questions of a paper count (the chosen context / essay, or every question if no choice made yet)
function shown(pid){const pp=PAPERS.find(x=>x.id===pid),L=layout(pp.p),ch=(D.P[pid]&&D.P[pid].choice)||{};
 return qsOf(pid).filter(x=>!x.grp||!ch[x.grp]||ch[x.grp]===x.opt)}
function scored(){const out=[];for(const r of Object.values(D.Q)){if(r.score==null||r.score===''||!r.max)continue;const q=qsOf(r.paper).find(x=>x.id===r.id);if(!q)continue;
  if(!shown(r.paper).some(x=>x.id===r.id))continue;out.push({...r,mcq:!!q.mcq,p:+r.score/r.max})}return out}
function perfBy(code){const xs=scored().filter(r=>(r.topics||[]).some(t=>t===code||t.startsWith(code+'.')));if(!xs.length)return null;
 return {n:xs.length,p:xs.reduce((a,r)=>a+r.score,0)/xs.reduce((a,r)=>a+r.max,0)}}
const lessonsFor=code=>typeof T==='undefined'?[]:T.filter(t=>t.spec===code||(t.also||[]).includes(code));
// the student's own ratings nudge where the placement test starts looking; the answers decide
globalThis.EXT=globalThis.EXT||{};globalThis.EXT.plPrior=id=>{const t=T.find(x=>x.id===id),l=t&&D.R[t.spec]&&D.R[t.spec].level;return l==='strong'?.8:l==='weak'?-.6:0};
const isLearned=id=>{try{return typeof learned==='function'&&learned(id)}catch(e){return false}};
const W={weak:1,mixed:.6,strong:.15};
function focus(){const out=[];for(const s of SPEC.subs){const l=lvl(s.code),pf=perfBy(s.code);if(!l&&!pf)continue;
  const parts=[];if(l)parts.push(W[l]);if(pf)parts.push(1-pf.p);const sc=parts.reduce((a,b)=>a+b,0)/parts.length;
  const why=[l?`rated ${LV[l].toLowerCase()}`:'',pf?`${Math.round(pf.p*100)}% on ${pf.n} past-paper question${pf.n>1?'s':''}`:''].filter(Boolean).join(', ');
  if(sc>=.45)out.push({s,sc,why})}return out.sort((a,b)=>b.sc-a.sc)}

// ---------------- page shell: nav links, views, sign-in ----------------
function mount(){const nav=$('header nav');if(!nav||$('#t-spec'))return;
 const learn=$('#t-learn');learn.insertAdjacentHTML('afterend','<a href="#homework" id="t-homework" class="ec-nav">Homework<span id="ec-hwn" class="ec-badge" hidden></span></a><a href="#spec" id="t-spec" class="ec-nav">Spec map</a><a href="#papers" id="t-papers" class="ec-nav">Past papers</a><a href="#insights" id="t-insights" class="ec-nav">Insights</a>');
 // the lesson map is reached from the % circle on Learn; plan and course pages aren't used here
 for(const id of ['t-map','t-plan','t-course']){const a=$('#'+id);if(a)a.classList.add('ec-off')}
 const anchor=$('#v-plan');anchor.insertAdjacentHTML('afterend','<main id="v-homework" class="ec" hidden></main><main id="v-spec" class="ec" hidden></main><main id="v-papers" class="ec" hidden></main><main id="v-insights" class="ec" hidden></main>');
 hwBadge();
 document.body.insertAdjacentHTML('beforeend',`<div id="ec-bar" class="ec-bar" role="status"></div><div id="ec-toast" class="ec-toast" role="alert" hidden></div>`);
 addEventListener('hashchange',()=>setTimeout(ecRoute,0));ecRoute();bar();   // after the engine's own hashchange handler
 // the engine loads after this and routes unknown hashes to Learn: re-apply ours once it's there
 const w=setInterval(()=>{if(typeof renderNext==='function'){clearInterval(w);ecRoute()}},60);setTimeout(()=>clearInterval(w),15000)}
const VIEWS=['homework','spec','papers','insights'];
function ecRoute(){const h=location.hash.slice(1),v=h.split('/')[0];const mine=VIEWS.includes(v);
 for(const x of VIEWS){const el=$('#v-'+x);if(el)el.hidden=x!==v;const a=$('#t-'+x);if(a){if(x===v)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current')}}
 if(mine){for(const m of $$('body>main:not(.ec),#v-map'))m.hidden=true;for(const a of $$('header nav a:not(.ec-nav)'))a.removeAttribute('aria-current');paint(v)}}
function paint(v=location.hash.slice(1).split('/')[0]){hwBadge();if(v==='homework')homeworkView();else if(v==='spec')specView();else if(v==='papers')papersView();else if(v==='insights')insightsView()}
function bar(){const b=$('#ec-bar');if(!b)return;
 b.innerHTML=LIVE?`<span>${role==='tutor'?'Tutor (the Learn tab shows your student\'s lessons, view only)':role==='tutee'?'Student':''}${me?' · '+esc(me):''}</span><span id="ec-sync"></span>${role?'<button type="button" class="btn ghost" id="ec-out">Sign out</button>':''}`
  :`<span>Try-out mode: data is kept in this browser only.</span><label>View as <select id="ec-role"><option value="tutor">Tutor</option><option value="tutee">Student</option></select></label>`;
 const o=$('#ec-out');if(o)o.onclick=async()=>{await sb.auth.signOut();location.reload()};
 const s=$('#ec-role');if(s){s.value=role;s.onchange=()=>{role=s.value;try{localStorage.setItem(LKEY+'-role',role)}catch(e){}paint()}}}
const setSync=x=>{const e=$('#ec-sync');if(e)e.textContent=x};
function toast(x){const t=$('#ec-toast');if(!t)return;t.textContent=x;t.hidden=false;clearTimeout(toast.t);toast.t=setTimeout(()=>t.hidden=true,5000)}
function gate(msg){let g=$('#ec-gate');if(!g){document.body.insertAdjacentHTML('beforeend','<div id="ec-gate" class="ec-gate"></div>');g=$('#ec-gate')}
 g.innerHTML=`<div class="ec-gbox"><h2>AQA Economics</h2>${msg}</div>`;return g}
function signIn(note=''){const g=gate(`<p>Sign in with your email. We'll send you a sign-in email.</p>${note}
 <form id="ec-sf"><input type="email" id="ec-em" required placeholder="you@example.com" autocomplete="email"><button class="btn go">Email me</button></form><p class="note" id="ec-sm" role="status"></p>
 <form id="ec-cf" hidden><input id="ec-code" required placeholder="Code from the email" autocomplete="one-time-code" autocapitalize="off" aria-label="Code from the email"><button class="btn go">Sign in</button></form>`);
 // a Home Screen app doesn't share Safari's sign-in, so the emailed code (or the pasted link) can be entered here
 $('#ec-cf').onsubmit=async e=>{e.preventDefault();const x=$('#ec-code').value.trim(),em=$('#ec-em').value.trim();let q;
  try{const u=new URL(x);q={token_hash:u.searchParams.get('token_hash')||u.searchParams.get('token')||'',type:u.searchParams.get('type')||'magiclink'}}catch(_){q={email:em,token:x.replace(/\s/g,''),type:'email'}}
  $('#ec-sm').textContent='Signing in…';const {error}=await sb.auth.verifyOtp(q);if(error)$('#ec-sm').textContent='Could not sign in: '+error.message;else location.reload()};
 $('#ec-sf').onsubmit=async e=>{e.preventDefault();const em=$('#ec-em').value.trim();$('#ec-sm').textContent='Sending…';
  const {error}=await sb.auth.signInWithOtp({email:em,options:{emailRedirectTo:location.origin+location.pathname}});
  $('#ec-sm').textContent=error?'Could not send: '+error.message:'Check your inbox.';if(!error)$('#ec-cf').hidden=false}}

async function boot(){
 if(!LIVE){try{role=localStorage.getItem(LKEY+'-role')||'tutor'}catch(e){role='tutor'}await loadAll();readyRes();return}
 sb=window.supabase.createClient(CFG.url,CFG.key,{auth:{persistSession:true,detectSessionInUrl:true}});
 const {data:{session}}=await sb.auth.getSession();
 if(!session){readyRes();const w=setInterval(()=>{if(document.body){clearInterval(w);signIn()}},50);return}
 me=session.user.email;const {data:r,error}=await sb.rpc('my_role');role=error?null:r;
 if(!role){readyRes();const w=setInterval(()=>{if(document.body){clearInterval(w);gate(`<p>You're signed in as <b>${esc(me)}</b>, but this email isn't on the list for this app. Ask your tutor to add it.</p><button class="btn" id="ec-o2">Sign out</button>`);$('#ec-o2').onclick=async()=>{await sb.auth.signOut();location.reload()}}},50);return}
 try{await loadAll()}catch(e){toast('Could not load: '+(e.message||e))}readyRes();
 // live updates from the other person (re-paint unless you're typing)
 let tm;const again=()=>{clearTimeout(tm);tm=setTimeout(async()=>{try{await loadAll()}catch(e){return}const a=document.activeElement;if(a&&a.closest&&a.closest('main.ec')&&/INPUT|TEXTAREA|SELECT/.test(a.tagName)){again();return}paint()},800)};
 sb.channel('ec').on('postgres_changes',{event:'*',schema:'public'},again).subscribe();
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)again()})}
boot();
document.addEventListener('DOMContentLoaded',async()=>{await ready;mount()});

// ---------------- Spec map ----------------
let specFilter='all',specQ='';
function specView(){const el=$('#v-spec'),tut=role==='tutor';
 const cnt=part=>{const c={strong:0,mixed:0,weak:0,'':0};for(const s of part.secs)for(const x of s.subs)c[lvl(x.code)]++;return c};
 const F=focus().slice(0,6);
 const want=x=>{const l=lvl(x.code);if(specFilter==='work'&&!(l==='weak'||l==='mixed'||(perfBy(x.code)||{p:1}).p<.5))return false;if(specFilter==='none'&&l)return false;
  if(specQ&&!(x.code+' '+x.n+' '+x.pts.join(' ')).toLowerCase().includes(specQ))return false;return true};
 const ptRow=(x,i)=>{const k=x.code+'#'+i,l=lvl(k),n=D.R[k]&&D.R[k].note;return `<li>${tut?sel(k,l,true):chip(l)}<span>${esc(x.pts[i])}${n?`<span class="note"> · ${esc(n)}</span>`:''}</span></li>`};
 const sub=x=>{const l=lvl(x.code),pf=perfBy(x.code),ls=lessonsFor(x.code),note=(D.R[x.code]&&D.R[x.code].note)||'';
  return `<details class="ec-sub" data-c="${x.code}"><summary><span class="ec-code">${x.code}</span><span class="ec-nm">${esc(x.n)}</span>${chip(l)}
   ${pf?`<span class="ec-perf ${pf.p<.5?'lo':pf.p<.7?'mid':'hi'}" title="Past-paper questions on this topic">${Math.round(pf.p*100)}% · ${pf.n}q</span>`:''}${ls.length?`<span class="ec-les" title="Lessons in the trainer">${ls.filter(t=>isLearned(t.id)).length}/${ls.length} lessons</span>`:''}</summary>
   <div class="ec-body">${tut?`<div class="ec-row"><b>Rating</b> ${sel(x.code,l)}</div>`:''}
   <ul class="ec-pts">${x.pts.map((_,i)=>ptRow(x,i)).join('')}</ul>
   <div class="ec-links"><a href="${x.notes}" target="_blank" rel="noopener">PMT notes</a><a href="${x.parent.defs}" target="_blank" rel="noopener">Definitions</a><a href="${x.parent.cards}" target="_blank" rel="noopener">Flashcards</a></div>
   ${ls.length?`<p class="ec-row"><b>Lessons:</b> ${ls.map(t=>`<a href="#learn">${isLearned(t.id)?'✓ ':''}${esc(t.n)}</a>`).join(' · ')}</p>`:''}
   ${tut?`<label class="ec-row"><b>Tutor note</b><textarea data-note="${x.code}" rows="2" placeholder="Visible to both of you">${esc(note)}</textarea></label>`:note?`<p class="ec-row"><b>Tutor note:</b> ${esc(note)}</p>`:''}
   </div></details>`};
 el.innerHTML=`<div class="ec-wrap"><h2>Spec map</h2>
  <p class="note">Every AQA 7136 spec point, rated from the self-assessment and updated by your tutor. Past-paper marks on each topic are shown beside it. ${tut?'You can change any rating: pick from the menu.':'Only your tutor can change ratings.'}</p>
  ${F.length?`<div class="ec-focus"><h3>Focus next</h3><ol>${F.map(f=>`<li><a href="#spec" data-open="${f.s.code}"><b>${f.s.code}</b> ${esc(f.s.n)}</a> <span class="note">${esc(f.why)}</span></li>`).join('')}</ol></div>`:''}
  <div class="ec-tools"><div class="ec-seg" role="group" aria-label="Filter">${[['all','All'],['work','Needs work'],['none','Not rated']].map(([k,n])=>`<button type="button" class="btn ghost ${specFilter===k?'on':''}" data-f="${k}" aria-pressed="${specFilter===k}">${n}</button>`).join('')}</div>
  <input type="search" id="ec-q" placeholder="Search the spec" value="${esc(specQ)}"></div>
  ${SPEC.parts.map(p=>{const c=cnt(p);return `<section class="ec-part"><h3>${p.code} ${esc(p.n)} <span class="ec-side">${p.code==='4.1'?'Micro':'Macro'}</span></h3>
   <p class="ec-counts">${['strong','mixed','weak',''].map(k=>`${chip(k)} ${c[k]}`).join(' ')}</p>
   ${p.secs.map(s=>{const subs=s.subs.filter(want);if(!subs.length)return '';return `<details class="ec-sec" ${specFilter!=='all'||specQ?'open':''}><summary><span class="ec-code">${s.code}</span><span class="ec-nm">${esc(s.n)}</span><span class="ec-strip">${s.subs.map(x=>`<i class="ec-${lvl(x.code)||'none'}" title="${x.code} ${esc(x.n)}: ${LV[lvl(x.code)]}"></i>`).join('')}</span></summary>${subs.map(sub).join('')}</details>`}).join('')}</section>`}).join('')}</div>`;
 for(const b of $$('[data-f]',el))b.onclick=()=>{specFilter=b.dataset.f;specView()};
 const q=$('#ec-q',el);q.oninput=()=>{specQ=q.value.trim().toLowerCase();const pos=q.selectionStart;specView();const n=$('#ec-q');n.focus();n.setSelectionRange(pos,pos)};
 for(const a of $$('[data-open]',el))a.onclick=e=>{e.preventDefault();const c=a.dataset.open,d=$(`.ec-sub[data-c="${c}"]`);if(!d){specFilter='all';specQ='';specView()}const d2=$(`.ec-sub[data-c="${c}"]`);d2.closest('.ec-sec').open=true;d2.open=true;d2.scrollIntoView({block:'center',behavior:'smooth'})};
 for(const s of $$('select[data-r]',el))s.onchange=async()=>{await put('ratings',{code:s.dataset.r,level:s.value,by_role:role},'code');specView()};
 for(const t of $$('textarea[data-note]',el))t.onchange=()=>put('ratings',{code:t.dataset.note,level:lvl(t.dataset.note),note:t.value,by_role:role},'code')}
const sel=(code,l,small)=>`<select class="ec-sel ec-${l||'none'}${small?' sm':''}" data-r="${code}" aria-label="Rating for ${code}">${Object.entries(LV).map(([k,n])=>`<option value="${k}" ${k===l?'selected':''}>${n}</option>`).join('')}</select>`;

// ---------------- Past papers ----------------
function papersView(){const id=location.hash.split('/')[1];if(id&&PAPERS.some(p=>p.id===id))return paperView(id);
 const el=$('#v-papers');const cell=pp=>{const P=D.P[pp.id]||{},xs=shown(pp.id).map(q=>D.Q[q.id]).filter(r=>r&&r.score!=null&&r.score!=='');
  const s=xs.reduce((a,r)=>a+ +r.score,0),m=xs.reduce((a,r)=>a+r.max,0),st=P.status||'todo';
  return `<a class="ec-pc ec-st-${st}" href="#papers/${pp.id}"><span>${{todo:'Not started',doing:'In progress',done:'Marked'}[st]}</span>${m?`<b>${s}/${m}</b><span>${Math.round(s/m*100)}%</span>`:''}</a>`};
 el.innerHTML=`<div class="ec-wrap"><h2>Past papers</h2><p class="note">Every AQA A-level Economics paper on Physics &amp; Maths Tutor. Open one to log marks per question, tag the spec topics, upload the answers and write feedback. Both of you see everything; each writes only their own feedback.</p>
 <div class="ec-grid"><div></div>${[1,2,3].map(p=>`<div class="ec-gh">${PAPER_INFO[p].short}<span class="note">${p===3?'all content':p===1?'micro':'macro'}</span></div>`).join('')}
 ${SERIES.map(s=>`<div class="ec-gs">${s}${SERIES_NOTE[s]?`<span class="note" title="${SERIES_NOTE[s]}">*</span>`:''}</div>${[1,2,3].map(p=>cell(PAPERS.find(x=>x.p===p&&x.series===s))).join('')}`).join('')}</div>
 <p class="note">* PMT labels these "June", but they were sat in the autumn series.</p></div>`}
function paperView(pid){const el=$('#v-papers'),pp=PAPERS.find(x=>x.id===pid),L=layout(pp.p),P=D.P[pid]||{id:pid,status:'todo',choice:{}},tut=role==='tutor';
 const mine=tut?'tutor':'tutee',other=tut?'tutee':'tutor',lab={tutor:'Tutor',tutee:'Student'};
 const opts=SPEC.subs.map(x=>`<option value="${x.code}">${x.code} ${esc(x.n)}</option>`).join('');
 const qs=shown(pid);let s=0,m=0;for(const q of qs){const r=D.Q[q.id];if(r&&r.score!=null&&r.score!==''){s+= +r.score;m+=q.max}}
 const grpHead={};const card=q=>{const r=D.Q[q.id]||{},tags=x=>r[x+'_tags']||[];let h='';
  if(q.grp&&!grpHead[q.grp+q.opt]){grpHead[q.grp+q.opt]=1;h+=`<h4 class="ec-gt">${esc(L.groups[q.grp].name)} · ${esc(L.groups[q.grp].opts[q.opt])}</h4>`}
  return h+`<div class="ec-q" data-q="${q.id}"><div class="ec-qh"><b>${q.label?esc(q.label):'Question '+esc(q.q)}</b><span class="note">${q.max} mark${q.max>1?'s':''}</span>
   <label class="ec-score"><input type="number" min="0" max="${q.max}" step="1" inputmode="numeric" data-k="score" value="${r.score??''}" aria-label="Marks for ${esc(q.q)}"> / ${q.max}</label>
   ${q.custom?`<button type="button" class="btn ghost ec-x" data-del="${q.id}" title="Remove this question">Remove</button>`:''}</div>
   ${q.mcq?`<label class="ec-row">Wrong answers (question numbers)<input type="text" data-k="wrong" value="${esc(r.wrong||'')}" placeholder="e.g. 4, 11, 17"></label>`:''}
   <div class="ec-topics">${(r.topics||[]).map(t=>`<span class="ec-tag">${esc(t)} ${esc((SPEC.by[t]||{}).n||'')}<button type="button" data-rmt="${esc(t)}" aria-label="Remove topic ${esc(t)}">×</button></span>`).join('')}
    <select data-addt aria-label="Add a spec topic"><option value="">+ Spec topic…</option>${opts}</select></div>
   <div class="ec-fb">${[mine,other].map(w=>`<div class="ec-fbc ${w===mine?'mine':''}"><b>${lab[w]} feedback</b>
     ${w===mine?`<textarea data-k="${w}_fb" rows="3" placeholder="${tut?'What went well, what to fix':'How it went, what you found hard'}">${esc(r[w+'_fb']||'')}</textarea>`:`<p class="ec-ro">${esc(r[w+'_fb']||'')||'<span class="note">Nothing yet.</span>'}</p>`}
     <div class="ec-tags">${FB_TAGS.map(t=>{const on=tags(w).includes(t),both=on&&tags(w===mine?other:mine).includes(t);return w===mine?`<button type="button" class="ec-ft ${on?'on':''} ${both?'both':''}" data-ft="${esc(t)}" aria-pressed="${on}">${esc(t)}</button>`:on?`<span class="ec-ft on ${both?'both':''}">${esc(t)}</span>`:''}).join('')}</div></div>`).join('')}</div></div>`};
 el.innerHTML=`<div class="ec-wrap"><p><a href="#papers">← All papers</a></p><h2>${esc(PAPER_INFO[pp.p].name)} · ${esc(pp.series)}</h2>
  <div class="ec-links"><a href="${pp.qp}" target="_blank" rel="noopener">Question paper</a><a href="${pp.ms}" target="_blank" rel="noopener">Mark scheme</a>${pp.ins?`<a href="${pp.ins}" target="_blank" rel="noopener">Insert (extracts)</a>`:''}</div>
  ${pp.note?`<p class="note">Labelled ${esc(pp.series)} on PMT; ${esc(pp.note)}.</p>`:''}
  <div class="ec-meta"><label>Status <select id="ec-st">${[['todo','Not started'],['doing','In progress'],['done','Marked']].map(([k,n])=>`<option value="${k}" ${P.status===k?'selected':''}>${n}</option>`).join('')}</select></label>
   <label>Sat on <input type="date" id="ec-dt" value="${P.done_on||''}"></label>
   ${Object.entries(L.groups).map(([g,G])=>`<label>${esc(G.name.split(':')[0])} answered <select data-grp="${g}"><option value="">Not chosen</option>${Object.entries(G.opts).map(([k,n])=>`<option value="${k}" ${(P.choice||{})[g]===k?'selected':''}>${esc(n)}</option>`).join('')}</select></label>`).join('')}
   <span class="ec-total">${m?`Total <b>${s}/${m}</b> (${Math.round(s/m*100)}%)`:'No marks yet'}</span></div>
  <section class="ec-up"><h3>Answers</h3><div id="ec-files" class="note">Loading…</div><label class="btn">Upload photos or PDF<input type="file" id="ec-file" multiple accept="image/*,application/pdf" hidden></label></section>
  <section><h3>Questions</h3>${L.groups.A&&!(P.choice||{}).A?'<p class="note">Pick which context and essay were answered (above), and only those questions are shown and counted.</p>':''}${qs.map(card).join('')}
  <details class="ec-addq"><summary>+ Add a question</summary><div class="ec-row"><input id="ec-nq" placeholder="Question number, e.g. 34"><input id="ec-nm" type="number" min="1" placeholder="Marks"><button type="button" class="btn" id="ec-aq">Add</button></div>${L.edit?'<p class="note">Paper 3 Section B parts vary by year: check the marks against the question paper and add or remove parts to match.</p>':''}</details></section>
  <section class="ec-notes"><h3>Overall feedback on this paper</h3><div class="ec-fb">${[mine,other].map(w=>`<div class="ec-fbc ${w===mine?'mine':''}"><b>${lab[w]}</b>${w===mine?`<textarea id="ec-pn" rows="4">${esc(P[w+'_note']||'')}</textarea>`:`<p class="ec-ro">${esc(P[w+'_note']||'')||'<span class="note">Nothing yet.</span>'}</p>`}</div>`).join('')}</div></section></div>`;
 const savP=x=>put('papers',{id:pid,status:P.status||'todo',choice:P.choice||{},...x},'id');
 $('#ec-st').onchange=e=>savP({status:e.target.value});$('#ec-dt').onchange=e=>savP({done_on:e.target.value||null});
 for(const g of $$('[data-grp]',el))g.onchange=async()=>{await savP({choice:{...(P.choice||{}),[g.dataset.grp]:g.value}});paperView(pid)};
 $('#ec-pn').onchange=e=>savP({[mine+'_note']:e.target.value});
 const row=qid=>{const q=qsOf(pid).find(x=>x.id===qid);return {id:qid,paper:pid,q:q.q,max:q.max,...(D.Q[qid]||{}),id:qid}};
 const savQ=(qid,x)=>put('qlog',{...row(qid),...x},'id');
 for(const c of $$('.ec-q',el)){const qid=c.dataset.q;
  for(const i of $$('[data-k]',c))i.onchange=async()=>{let v=i.value;if(i.dataset.k==='score'){const mx=+i.max;v=v===''?null:Math.max(0,Math.min(mx,+v));if(v!=null)i.value=v;
    if(v!=null&&(D.P[pid]||{}).status!=='done'&&(D.P[pid]||{}).status!=='doing')await savP({status:'doing'})}await savQ(qid,{[i.dataset.k]:v});if(i.dataset.k==='score')paperView(pid)};
  $('[data-addt]',c).onchange=async e=>{const t=e.target.value;if(!t)return;const cur=row(qid).topics||[];if(!cur.includes(t))await savQ(qid,{topics:[...cur,t]});paperView(pid)};
  for(const b of $$('[data-rmt]',c))b.onclick=async()=>{await savQ(qid,{topics:(row(qid).topics||[]).filter(t=>t!==b.dataset.rmt)});paperView(pid)};
  for(const b of $$('[data-ft]',c))b.onclick=async()=>{const k=mine+'_tags',cur=row(qid)[k]||[],t=b.dataset.ft;await savQ(qid,{[k]:cur.includes(t)?cur.filter(x=>x!==t):[...cur,t]});paperView(pid)};
  const d=$('[data-del]',c);if(d)d.onclick=async()=>{if(!confirm('Remove this question and its marks and feedback?'))return;delete D.Q[qid];if(LIVE)await sb.from('qlog').delete().eq('id',qid);else local.save();paperView(pid)}}
 $('#ec-aq').onclick=async()=>{const q=$('#ec-nq').value.trim(),mx=+$('#ec-nm').value;if(!q||!mx){toast('Give the question number and its marks.');return}
  const id=pid+'|'+q;if(qsOf(pid).some(x=>x.id===id)){toast('That question is already listed.');return}await put('qlog',{id,paper:pid,q,max:mx},'id');paperView(pid)};
 const files=async()=>{const f=await listFiles(pid),box=$('#ec-files');if(!box)return;
  box.innerHTML=f.length?f.map(x=>`<span class="ec-file"><a href="${x.url}" target="_blank" rel="noopener">${esc(x.name.replace(/^\d+-/,''))}</a><button type="button" class="btn ghost" data-df="${esc(x.name)}" aria-label="Delete ${esc(x.name)}">×</button></span>`).join(''):'No answers uploaded yet.';
  for(const b of $$('[data-df]',box))b.onclick=async()=>{if(!confirm('Delete this file for both of you?'))return;await delFile(pid,b.dataset.df);files()}};
 files();$('#ec-file').onchange=async e=>{const fs=[...e.target.files];toast(`Uploading ${fs.length} file${fs.length>1?'s':''}…`);for(const f of fs)await upload(pid,f);e.target.value='';files();toast('Uploaded.')}}

// ---------------- Insights ----------------
function insightsView(){const el=$('#v-insights'),xs=scored();
 const codes=[...new Set(xs.flatMap(r=>r.topics||[]))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
 const cellOf=(rs)=>{if(!rs.length)return '<td class="ec-hm"></td>';const p=rs.reduce((a,r)=>a+ +r.score,0)/rs.reduce((a,r)=>a+r.max,0);return `<td class="ec-hm" style="--p:${p}" title="${rs.length} question${rs.length>1?'s':''}">${Math.round(p*100)}%<small>${rs.length}</small></td>`};
 const band=(rs,f)=>rs.filter(r=>f({max:r.max,mcq:r.mcq}));
 const rowsHTML=codes.map(c=>{const rs=xs.filter(r=>(r.topics||[]).includes(c));return `<tr><th><a href="#spec" data-open="${c}">${c}</a> <span class="note">${esc((SPEC.by[c]||{}).n||'')}</span></th>${chipCell(c)}${BANDS.map(([,f])=>cellOf(band(rs,f))).join('')}${cellOf(rs)}</tr>`}).join('');
 const all=BANDS.map(([,f])=>cellOf(band(xs,f))).join('')+cellOf(xs);
 // feedback tags: how often each side used them, and how often both agreed on the same question
 const allQ=Object.values(D.Q);const tg=FB_TAGS.map(t=>{const a=allQ.filter(r=>(r.tutor_tags||[]).includes(t)).length,b=allQ.filter(r=>(r.tutee_tags||[]).includes(t)).length,both=allQ.filter(r=>(r.tutor_tags||[]).includes(t)&&(r.tutee_tags||[]).includes(t)).length;return {t,a,b,both}}).filter(x=>x.a||x.b).sort((x,y)=>y.a+y.b-x.a-x.b);
 const gaps=SPEC.subs.map(s=>({s,l:lvl(s.code),pf:perfBy(s.code)})).filter(x=>x.pf&&x.pf.n>=2&&((x.l==='strong'&&x.pf.p<.5)||(x.l==='weak'&&x.pf.p>=.7)));
 const recent=allQ.filter(r=>r.tutor_fb||r.tutee_fb).sort((a,b)=>String(b.updated_at||'').localeCompare(String(a.updated_at||''))).slice(0,12);
 const pl=typeof S!=='undefined'&&S.pl&&typeof plTable==='function'?S.pl:null;
 el.innerHTML=`<div class="ec-wrap"><h2>Insights</h2>
  ${pl?`<h3>Placement test</h3><p class="note">${pl.done?`Finished ${new Date(pl.done).toLocaleDateString('en-GB',{day:'numeric',month:'short'})}, ${pl.a.length} questions. ✓ shown · ○ to learn`:`${pl.a.length} question${pl.a.length===1?"":"s"} done so far.`}</p>${pl.done?plTable():''}`:''}
  ${xs.length?`<h3>Marks by topic and question type</h3><p class="note">Average mark on past-paper questions tagged with each topic, split by question size. A topic can be fine on 4-markers and weak on 25-markers. The small number is how many questions.</p>
  <div class="ec-tw"><table class="ec-mx"><thead><tr><th>Topic</th><th>Rating</th>${BANDS.map(([b])=>`<th>${b==='MCQ'?'MCQ':b+'-mark'}</th>`).join('')}<th>All</th></tr></thead><tbody>${rowsHTML}<tr class="ec-allr"><th>All marked questions</th><td></td>${all}</tr></tbody></table></div>`
  :'<p class="note">Log some past-paper marks (and tag each question with its spec topics) to see the breakdown by topic and question type here.</p>'}
  ${gaps.length?`<h3>Rating and marks disagree</h3><ul>${gaps.map(g=>`<li><a href="#spec" data-open="${g.s.code}">${g.s.code} ${esc(g.s.n)}</a>: rated <b>${LV[g.l].toLowerCase()}</b>, but ${Math.round(g.pf.p*100)}% across ${g.pf.n} questions. ${g.l==='strong'?'A blind spot?':'Maybe stronger than rated.'}</li>`).join('')}</ul>`:''}
  <h3>Feedback patterns</h3>${tg.length?`<table class="ec-ft-t"><thead><tr><th>Feedback point</th><th>Tutor</th><th>Student</th><th>Both on the same question</th></tr></thead><tbody>${tg.map(x=>`<tr><td>${esc(x.t)}</td><td>${x.a}</td><td>${x.b}</td><td>${x.both}</td></tr>`).join('')}</tbody></table><p class="note">Where the tutor tags a point that the student didn't, that's something the student isn't spotting in their own work yet.</p>`:'<p class="note">Tag feedback points on past-paper questions to see which ones keep coming up, and whether you both notice the same things.</p>'}
  ${recent.length?`<h3>Latest feedback</h3>${recent.map(r=>{const pp=PAPERS.find(x=>x.id===r.paper);return `<div class="ec-rf"><a href="#papers/${r.paper}">${pp?esc(PAPER_INFO[pp.p].short+' '+pp.series):esc(r.paper)} · Q${esc(r.q)}</a>${r.score!=null?` <span class="note">${r.score}/${r.max}</span>`:''}<div class="ec-fb">${r.tutor_fb?`<div class="ec-fbc"><b>Tutor</b><p class="ec-ro">${esc(r.tutor_fb)}</p></div>`:''}${r.tutee_fb?`<div class="ec-fbc"><b>Student</b><p class="ec-ro">${esc(r.tutee_fb)}</p></div>`:''}</div></div>`}).join('')}`:''}</div>`;
 for(const a of $$('[data-open]',el))a.onclick=e=>{e.preventDefault();specFilter='all';specQ='';location.hash='spec';setTimeout(()=>{const d=$(`.ec-sub[data-c="${a.dataset.open}"]`);if(d){d.closest('.ec-sec').open=true;d.open=true;d.scrollIntoView({block:'center'})}},50)}}
const chipCell=c=>`<td>${SPEC.by[c]&&SPEC.by[c].lvl===3?chip(lvl(c)):''}</td>`;

// ---------------- Homework ----------------
const today=()=>{const d=new Date();return new Date(d-d.getTimezoneOffset()*6e4).toISOString().slice(0,10)};
function dueText(d){if(!d)return '';const n=Math.round((new Date(d)-new Date(today()))/864e5),f=new Date(d+'T12:00').toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short'});
 return n<0?`<span class="ec-due late">Overdue · ${f}</span>`:n===0?`<span class="ec-due soon">Due today</span>`:n===1?`<span class="ec-due soon">Due tomorrow</span>`:`<span class="ec-due">Due ${f}</span>`}
function hwBadge(){const b=$('#ec-hwn');if(!b)return;const n=Object.values(D.H).filter(h=>role==='tutor'?h.status==='done':h.status==='set').length;
 b.hidden=!n;b.textContent=n;b.title=role==='tutor'?`${n} to check`:`${n} to do`}
let hwDraft={topics:[]};
function homeworkView(){const el=$('#v-homework'),tut=role==='tutor',hs=Object.values(D.H);
 const byDue=(a,b)=>(a.due||'9999').localeCompare(b.due||'9999')||String(a.created_at||'').localeCompare(String(b.created_at||''));
 const groups=[['set','To do'],['done',tut?'Done: check these':'Done: waiting for your tutor to check'],['checked','Checked']];
 const opts=SPEC.subs.map(x=>`<option value="${x.code}">${x.code} ${esc(x.n)}</option>`).join('');
 const popts=PAPERS.map(pp=>`<option value="${pp.id}" ${hwDraft.paper===pp.id?'selected':''}>${esc(PAPER_INFO[pp.p].short+' · '+pp.series)}</option>`).join('');
 const F=focus().slice(0,5);
 const card=h=>{const pp=h.paper&&PAPERS.find(x=>x.id===h.paper);
  return `<div class="ec-hw ec-hw-${h.status}" data-h="${h.id}"><div class="ec-qh"><b>${esc(h.title)}</b>${h.status==='set'?dueText(h.due):''}</div>
   ${h.details?`<p class="ec-hwd">${esc(h.details)}</p>`:''}
   ${(h.topics||[]).length||pp||h.link?`<div class="ec-links">${(h.topics||[]).map(t=>`<a href="#spec" data-open="${esc(t)}">${esc(t)} ${esc((SPEC.by[t]||{}).n||'')}</a>`).join('')}${pp?`<a href="#papers/${pp.id}">${esc(PAPER_INFO[pp.p].short+' '+pp.series)}</a><a href="${pp.qp}" target="_blank" rel="noopener">Question paper</a>`:''}${h.link?`<a href="${esc(h.link)}" target="_blank" rel="noopener">Link</a>`:''}</div>`:''}
   <div class="ec-fb">${['tutee','tutor'].map(w=>{const mine=(w==='tutor')===tut;return `<div class="ec-fbc ${mine?'mine':''}"><b>${w==='tutor'?'Tutor':'Student'} note</b>${mine?`<textarea data-hn="${w}" rows="2" placeholder="${tut?'Feedback on this homework':'How it went, anything you got stuck on'}">${esc(h[w+'_note']||'')}</textarea>`:`<p class="ec-ro">${esc(h[w+'_note']||'')||'<span class="note">Nothing yet.</span>'}</p>`}</div>`}).join('')}</div>
   <div class="ec-hwa">${tut?(h.status==='done'?'<button type="button" class="btn go" data-hs="checked">Mark checked</button><button type="button" class="btn ghost" data-hs="set">Send back</button>':h.status==='checked'?'<button type="button" class="btn ghost" data-hs="done">Undo check</button>':'<span class="note">Waiting for the student.</span>')+'<button type="button" class="btn ghost ec-x" data-hdel>Delete</button>'
     :h.status==='set'?'<button type="button" class="btn go" data-hs="done">Mark done</button>':h.status==='done'?'<button type="button" class="btn ghost" data-hs="set">Not done yet</button>':'<span class="note">Checked by your tutor.</span>'}</div></div>`};
 el.innerHTML=`<div class="ec-wrap"><h2>Homework</h2><p class="note">${tut?'Set work here; it shows up for your student straight away. They tick it off and add a note, then you check it.':'Work set by your tutor. Tick it off when it\'s done and leave a note on how it went.'}</p>
  ${tut?`<details class="ec-hwf" ${hs.length?'':'open'}><summary>+ Set homework</summary><div class="ec-hwform">
   <label>Title<input type="text" id="hw-t" value="${esc(hwDraft.title||'')}" placeholder="e.g. Oligopoly: 2 lessons + 15-mark essay"></label>
   ${F.length?`<p class="note">From the focus list: ${F.map(f=>`<button type="button" class="btn ghost sm" data-sug="${f.s.code}">${f.s.code} ${esc(f.s.n)}</button>`).join(' ')}</p>`:''}
   <label>Due<input type="date" id="hw-d" value="${esc(hwDraft.due||'')}"></label>
   <label>Details<textarea id="hw-x" rows="3" placeholder="What to do, how long to spend, what to hand in">${esc(hwDraft.details||'')}</textarea></label>
   <div class="ec-topics">${hwDraft.topics.map(t=>`<span class="ec-tag">${esc(t)} ${esc((SPEC.by[t]||{}).n||'')}<button type="button" data-hrt="${esc(t)}" aria-label="Remove topic ${esc(t)}">×</button></span>`).join('')}<select id="hw-sp" aria-label="Add a spec topic"><option value="">+ Spec topic…</option>${opts}</select></div>
   <label>Past paper (optional)<select id="hw-p"><option value="">None</option>${popts}</select></label>
   <label>Link (optional)<input type="url" id="hw-l" value="${esc(hwDraft.link||'')}" placeholder="https://…"></label>
   <button type="button" class="btn go" id="hw-add">Set homework</button></div></details>`:''}
  ${hs.length?groups.map(([k,n])=>{const xs=hs.filter(h=>h.status===k).sort(byDue);if(!xs.length)return '';const body=xs.map(card).join('');
    return k==='checked'?`<details class="ec-hwg"><summary><h3>${n} <span class="note">${xs.length}</span></h3></summary>${body}</details>`:`<section class="ec-hwg"><h3>${n} <span class="note">${xs.length}</span></h3>${body}</section>`}).join('')
   :`<p class="note">${tut?'No homework set yet.':'No homework yet.'}</p>`}</div>`;
 const keep=()=>{if(!tut)return;hwDraft.title=$('#hw-t').value;hwDraft.due=$('#hw-d').value;hwDraft.details=$('#hw-x').value;hwDraft.paper=$('#hw-p').value;hwDraft.link=$('#hw-l').value};
 if(tut){for(const i of ['#hw-t','#hw-d','#hw-x','#hw-p','#hw-l'])$(i).onchange=keep;
  $('#hw-sp').onchange=e=>{keep();const t=e.target.value;if(t&&!hwDraft.topics.includes(t))hwDraft.topics.push(t);homeworkView();$('.ec-hwf').open=true};
  for(const b of $$('[data-hrt]',el))b.onclick=()=>{keep();hwDraft.topics=hwDraft.topics.filter(t=>t!==b.dataset.hrt);homeworkView();$('.ec-hwf').open=true};
  for(const b of $$('[data-sug]',el))b.onclick=()=>{keep();const c=b.dataset.sug,x=SPEC.by[c],ls=lessonsFor(c);if(!hwDraft.topics.includes(c))hwDraft.topics.push(c);
   if(!hwDraft.title)hwDraft.title=x.n;if(!hwDraft.details)hwDraft.details=`Read the PMT notes on ${c} ${x.n}${ls.length?` and do the ${ls.length} lesson${ls.length>1?'s':''} on it in Learn`:''}. Note anything that doesn't make sense.`;homeworkView();$('.ec-hwf').open=true};
  $('#hw-add').onclick=async()=>{keep();if(!hwDraft.title.trim()){toast('Give the homework a title.');return}
   const id=(crypto.randomUUID?crypto.randomUUID():Date.now()+'-'+Math.random().toString(36).slice(2));
   await put('homework',{id,title:hwDraft.title.trim(),details:hwDraft.details||'',due:hwDraft.due||null,topics:hwDraft.topics,paper:hwDraft.paper||'',link:hwDraft.link||'',status:'set',created_at:new Date().toISOString()},'id');
   hwDraft={topics:[]};hwBadge();homeworkView()}}
 for(const c of $$('.ec-hw',el)){const id=c.dataset.h,h=D.H[id];
  for(const b of $$('[data-hs]',c))b.onclick=async()=>{await put('homework',{...h,status:b.dataset.hs},'id');hwBadge();homeworkView()};
  for(const t of $$('[data-hn]',c))t.onchange=()=>put('homework',{...h,[t.dataset.hn+'_note']:t.value},'id');
  const d=$('[data-hdel]',c);if(d)d.onclick=async()=>{if(!confirm('Delete this homework for both of you?'))return;delete D.H[id];if(LIVE){const {error}=await sb.from('homework').delete().eq('id',id);if(error)toast('Could not delete: '+error.message)}else local.save();hwBadge();homeworkView()}}
 for(const a of $$('[data-open]',el))a.onclick=e=>{e.preventDefault();openSpec(a.dataset.open)}}
function openSpec(code){specFilter='all';specQ='';location.hash='spec';setTimeout(()=>{const d=$(`.ec-sub[data-c="${code}"]`);if(d){d.closest('.ec-sec').open=true;d.open=true;d.scrollIntoView({block:'center'})}},50)}

return {D,ready,get role(){return role},paint};
})();
