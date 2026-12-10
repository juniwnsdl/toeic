import {paintHighlights,setupHighlighter} from './highlights.js';
import {mountPersonalReview} from './personal-review.js';
const $=s=>document.querySelector(s);
const app=$('#app'), dialog=$('#login'), letters='ABCD';
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const stateText={missing:'미등록',locked:'예정',open:'시작',started:'이어서',done:'완료',source:'원문 풀기'};
const labels={new:'신규',same:'이미 등록',conflict:'기존 회차와 충돌'};
let home,week='',study,section='rc',pending=null,report=null,afterLogin=null,work=false,noticeTimer,renderSeq=0;
function notify(message){$('#notice').textContent=message;clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>$('#notice').textContent='',5500);}
async function api(endpoint,payload){
 const response=await fetch('/api/'+endpoint,payload===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
 const result=await response.json();if(!response.ok)throw Object.assign(new Error(result.error||'요청을 처리할 수 없습니다.'),{status:response.status});return result;
}
const fmt=d=>d.slice(5).replace('-','.');
const weekday=d=>['일','월','화','수','목','금','토'][new Date(d).getUTCDay()];
const shift=(d,n)=>new Date(Date.parse(d)+86400000*n).toISOString().slice(0,10);
function page(){return location.hash.slice(1).split('/')[0]||'home';}
const accountEvents=typeof BroadcastChannel==='function'?new BroadcastChannel('reading-desk-account'):null;
accountEvents?.addEventListener('message',()=>{
  if(dialog.open)dialog.close();
  study=null;pending=null;report=null;
  if(page()==='study')location.hash='home';else refresh();
});
window.addEventListener('pageshow',event=>{if(event.persisted&&page()==='notebook')refresh();});
function setNav(route){
 for(const id of ['home','notebook','packs']){
   const link=$('#nav-'+id), active=(route==='study'?'home':route)===id;
   if(active)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');
 }
 $('#profile-name').textContent=home?.me?.name||'학습자 선택';
 $('#profile').setAttribute('aria-label',home?.me?home.me.name+' · 사용자 관리':'학습자 선택');
}

const slotName=slot=>slot==='AM'?'오전':'저녁';
const monthDay=date=>Number(date.slice(5,7))+'월 '+Number(date.slice(-2))+'일';
const shortDate=date=>Number(date.slice(5,7))+'. '+Number(date.slice(-2))+'.';
const num=value=>String(value).padStart(2,'0');
const arrow='<span aria-hidden="true">→</span>';
const completedIcon='<svg class="entry-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m8 12 2.6 2.6L16 9"/></svg>';
const speech=window.speechSynthesis;
function pronunciationButton(text,label='발음 듣기'){
 return speech&&typeof window.SpeechSynthesisUtterance==='function'&&text?.trim()
   ?`<button type="button" class="pronunciation" data-speak="${esc(text)}" aria-label="${esc(text)} ${label}" title="${label}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5Zm4 4a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12"/></svg></button>`:'';
}
let speaking;
function pronounce(text){
 const utterance=new SpeechSynthesisUtterance(text);
 utterance.lang='en-US';
 utterance.rate=0.9;
 utterance.onend=()=>{if(speaking===utterance)speaking=null;};
 utterance.onerror=({error})=>{
   if(speaking!==utterance)return;
   speaking=null;
   if(error!=='canceled'&&error!=='interrupted')notify('발음을 재생할 수 없어요. 기기의 영어 음성 설정을 확인해 주세요.');
 };
 speech.cancel();
 speaking=utterance;
 speech.speak(utterance);
}
function weekSchedule(rows){
 return Array.from({length:7},(_,i)=>{
   const date=shift(home.week,i), today=date===home.today;
   const entries=rows.filter(s=>s.date===date).map(s=>{
     const active=['open','started','done','source'].includes(s.state);
     const series=s.number?s.number+'회':'';
     const title=slotName(s.slot)+' '+s.release.slice(11,16);
     const label=s.state==='locked'?'공개 예정':s.state==='started'?'이어서 풀기':s.state==='done'?'결과 보기':s.state==='open'?'풀기':stateText[s.state];
     const status=label+(active?arrow:'');
     const body=`<span class="entry-time">${series?`<strong class="entry-number">${series}</strong>`: ''}<span class="entry-meta">${s.release.slice(11,16)}${s.rc?` <span class="entry-count">· ${s.rc}문항</span>`:''}${s.state==='done'?completedIcon:''}</span></span><span class="entry-status">${status}</span>`;
     const action=s.state==='done'?'완료 · 결과 보기':label;
     return active?`<button class="entry live${today&&s.state==='open'?' current-entry':''}${s.state==='done'?' completed-entry':''}" data-study="${esc(s.id)}" aria-label="${series} ${weekday(date)}요일 ${title} ${action}"${s.state==='done'?' title="완료 · 결과 보기"':''}>${body}</button>`:`<div class="entry">${body}</div>`;
   }).join('');
   return `<li class="agenda-day${today?' is-today':''}"><div class="day-date"><time datetime="${date}"${today?' aria-current="date"':''}>${shortDate(date)} ${weekday(date)}</time></div><div class="entries">${entries}</div></li>`;
 }).join('');
}
let todayCache;
async function withToday(data){
 const viewer=data.me?.id||null;
 const isCurrentWeek=data.today>=data.week&&data.today<=shift(data.week,6);
 if(!isCurrentWeek&&todayCache?.date===data.today&&todayCache.viewer===viewer&&Date.now()-todayCache.time<60000){
   return {...data,todaysSessions:todayCache.sessions,dailyVocabulary:todayCache.vocabulary};
 }
 const current=isCurrentWeek?data:await api('home');
 const sameViewer=(current.me?.id||null)===viewer;
 const sessions=sameViewer?current.sessions.filter(s=>s.date===data.today):[];
 const vocabulary=sameViewer?current.dailyVocabulary:null;
 todayCache={viewer,date:data.today,time:Date.now(),sessions,vocabulary};
 return {...data,todaysSessions:sessions,dailyVocabulary:vocabulary};
}
function todayPractice(){
 const sessions=home.todaysSessions.filter(s=>s.state!=='missing');
 const session=sessions.find(s=>s.state==='started')||sessions.filter(s=>['open','source'].includes(s.state)).at(-1)
   ||sessions.filter(s=>s.state==='done').at(-1)||sessions[0];
 const title=session?weekday(session.date)+'요일 '+slotName(session.slot)+' 리딩':'등록된 회차가 없어요';
 let action='';
 if(session?.state==='locked'){
   action=`<p class="release-note">${session.release.slice(11,16)} 공개 예정</p>`;
 }else if(session){
   const label=session.state==='started'?'이어서 풀기':session.state==='done'?'풀이 결과 보기':'문제 풀기';
   action=`<button class="cover-action" data-study="${esc(session.id)}">${label}${arrow}</button>`;
 }
 let subtitle='';
 if(session && !session.originalUrl){
   const labels={P5:'Part 5 단문 빈칸',P6:'Part 6 장문 빈칸',P7S:'Part 7 단일 지문',P7M:'Part 7 복수 지문'};
   const breakdown=Object.entries(labels).filter(([part])=>session.partCounts?.[part])
     .map(([part,label])=>label+' '+session.partCounts[part]+'문항').join(' · ');
   subtitle=`<p class="muted">${breakdown}</p>
     <p class="muted">리딩 끝에는 내 오답노트에서 최대 2문제를 다시 풀어요. 제출 후 단어 퀴즈 ${session.quiz}문항에는 내 단어장 복습이 최대 5개 더해져요.</p>`;
 }
 const counts=session&&!session.originalUrl?`<span>RC ${session.rc}문항 · 단어 퀴즈 ${session.quiz}문항</span>`:'';
 return `<section class="welcome" aria-labelledby="today-heading"><div class="today-label"><span>오늘의 회차${session?.number?' · '+session.number+'회':''}${session?' · '+monthDay(session.date):''}</span>${counts}</div><div class="welcome-content"><div><h1 id="today-heading">${title}</h1>${subtitle}</div>${action}</div></section>`;
}
const mobileVocab={date:null,index:0};
function vocabularySlides({words,phrases}){
 return [...words.map(card=>({...card,kind:'단어'})),...phrases.map(card=>({...card,kind:'숙어'}))];
}
function vocabularySlide({kind,en,ko}){
 return `<div><p class="vocab-type">${kind}</p><h3 lang="en">${esc(en)}</h3><p>${esc(ko)}</p></div>${pronunciationButton(en)}`;
}
function mobileVocabulary(vocabulary){
 const slides=vocabularySlides(vocabulary);
 if(mobileVocab.date!==home.today){mobileVocab.date=home.today;mobileVocab.index=0;}
 mobileVocab.index=Math.min(mobileVocab.index,Math.max(0,slides.length-1));
 const controls=slides.length>1?`<div class="vocab-controls"><button type="button" data-vocab-step="-1" aria-label="이전 단어·숙어">‹</button><span class="vocab-counter">${mobileVocab.index+1} / ${slides.length}</span><button type="button" data-vocab-step="1" aria-label="다음 단어·숙어">›</button></div>`:'';
 const body=slides.length?vocabularySlide(slides[mobileVocab.index]):`<p class="muted">${esc(vocabulary.wordsMessage)}</p>`;
 return `<section class="mobile-vocabulary" aria-labelledby="mobile-vocab-title"><header><h2 id="mobile-vocab-title">오늘의 단어 · 숙어</h2>${controls}</header><article class="vocab-slide" aria-live="polite">${body}</article>${!vocabulary.words.length&&slides.length?`<p class="micro">${esc(vocabulary.wordsMessage)}</p>`:''}</section>`;
}
function vocabularyCards(vocabulary){
 if(!vocabulary)return '';
 const group=(title,cards,kind,message)=>{
   const body=cards.length?`<dl class="daily-cards ${kind}">${cards.map(({en,ko})=>`<div><dt><span lang="en">${esc(en)}</span>${pronunciationButton(en)}</dt><dd>${esc(ko)}</dd></div>`).join('')}</dl>`:`<p class="muted">${esc(message)}</p>`;
   return `<section><h2>${title}</h2>${body}</section>`;
 };
 return '<div class="daily-vocabulary">'+group('오늘의 단어',vocabulary.words,'daily-words',vocabulary.wordsMessage)+group('오늘의 숙어',vocabulary.phrases,'daily-phrases')+'</div>'+mobileVocabulary(vocabulary);
}
function progressHome(){
 const rows=home.sessions,registered=rows.filter(s=>s.rc&&s.state!=='source');
 const finished=registered.filter(s=>s.state==='done');
 const graded=finished.filter(s=>Number.isFinite(s.score));
 const totalGraded=graded.reduce((sum,s)=>sum+s.rc,0);
 const correct=graded.reduce((sum,s)=>sum+s.score,0);
 const noSubmission='<small>아직 제출 전</small>';
 const accuracy=home.me&&totalGraded?Math.round(100*correct/totalGraded)+'%':finished.length?'<small>집계 전</small>':noSubmission;
 const end=shift(home.week,6);
 const range=`${home.week.slice(0,4)}. ${fmt(home.week)} – ${end.slice(0,4)===home.week.slice(0,4)?fmt(end):end.replaceAll('-','.')}`;
 const weekTitle=home.week<=home.today&&home.today<=end?'이번 주 학습 현황':'주간 학습 현황';
 app.innerHTML=`<div class="dashboard">
   <section class="week-summary"><h2>${weekTitle} <span class="summary-dates">(${shortDate(home.week)} – ${shortDate(end)})</span></h2><dl class="week-stats">
   <div><dt>등록 회차</dt><dd>${registered.length}<small> / ${rows.length}회</small></dd></div>
   <div><dt>전체 문항</dt><dd>${rows.reduce((n,s)=>n+s.rc,0)}<small>문항</small></dd></div>
   <div><dt>학습 완료</dt><dd>${home.me&&finished.length?finished.length+'<small>회</small>':noSubmission}</dd></div>
   <div><dt>평균 정답률</dt><dd>${accuracy}</dd></div></dl></section>
   ${todayPractice()}
   ${vocabularyCards(home.dailyVocabulary)}
   <section class="schedule week-layout"><div class="weeknav">
   <button type="button" data-week="-7" aria-label="이전 주"><span aria-hidden="true">‹</span><span>이전 주</span></button>
   <div class="schedule-period"><h2>주간 학습 일정</h2><p>${range}</p></div>
   <button type="button" data-week="7" aria-label="다음 주"><span>다음 주</span><span aria-hidden="true">›</span></button>
   </div><ol class="agenda">${weekSchedule(rows)}</ol></section></div>`;
}
function importReport(){
 if(!report)return '';
 const conflicts=report.rows.some(r=>r.state==='conflict'), fresh=report.rows.filter(r=>r.state==='new').length;
 return `<div class="panel"><div class="row"><h2>${report.saved?'등록 결과':'등록 전 확인'}</h2><span class="tag">${esc(report.week)} 주차</span></div><div class="tablewrap"><table><thead><tr><th>회차</th><th>RC</th><th>단어</th><th>퀴즈</th><th>상태</th></tr></thead><tbody>${report.rows.map(r=>`<tr><td>${esc(r.id)}</td><td>${r.rc}</td><td>${r.words}</td><td>${r.quiz}</td><td>${r.state==='new'&&report.saved?'등록 완료':labels[r.state]}</td></tr>`).join('')}</tbody></table></div><p class="muted">${report.missing.length?'미등록 회차 · '+report.missing.map(esc).join(', '):'9개 회차가 모두 갖춰집니다.'}</p>${conflicts?'<p class="error">내용이 다른 기존 회차가 있습니다. 기존 문제와 풀이 기록을 보존했습니다.</p>':''}${!report.saved&&fresh&&!conflicts?`<button class="primary topgap" id="commit">신규 ${fresh}회 등록</button>`:''}${report.saved||(!fresh&&!conflicts)?'<a class="secondary topgap" href="#home">학습 홈으로</a>':''}</div>`;
}
function packPage(){
 const received=home.inbox.length?`<section class="panel flow"><h2>받은 폴더 처리 결과</h2>${home.inbox.map(r=>`<p class="${r.ok?'muted':'error'}">${esc(r.name)} · ${r.ok?(r.added?'신규 '+r.added+'회':'이미 등록'):esc(r.error)}</p>`).join('')}</section>`:'';
 app.innerHTML=`<div class="page-title"><h1>문제팩 관리</h1></div><section class="panel flow"><div><h2>주간 JSON 가져오기</h2><p class="muted">완성된 회차만 먼저 등록할 수 있습니다. 신규 회차와 중복 여부를 확인한 뒤 반영합니다.</p></div><div class="upload" id="drop"><strong>문제팩 파일을 여기에 놓으세요</strong><p>toeic-week-YYYY-MM-DD.json · 최대 8MB</p><input type="file" id="file" accept=".json,application/json" aria-label="주간 JSON 선택"></div><details><summary>JSON 텍스트 붙여넣기</summary><textarea class="topgap" id="paste" rows="6" aria-label="주간팩 JSON"></textarea><button id="check-text" class="secondary topgap">내용 확인</button></details><p id="import-error" class="error" role="alert"></p></section>${importReport()}${received}<section class="panel flow"><h2>폴더로 받기</h2><p class="muted">이 PC의 <code>TOEIC/inbox</code>에 JSON을 넣으면 홈페이지가 실행되는 동안 자동으로 검증하고 등록합니다. 같은 파일을 다시 넣어도 기존 회차는 유지됩니다.</p></section>`;
 $('#drop').ondragover=e=>{e.preventDefault();$('#drop').classList.add('drag');};
 $('#drop').ondragleave=()=>$('#drop').classList.remove('drag');
 $('#drop').ondrop=e=>{e.preventDefault();$('#drop').classList.remove('drag');if(e.dataTransfer.files[0])handleFile(e.dataTransfer.files[0]);};
 $('#file').onchange=e=>{if(e.target.files[0])handleFile(e.target.files[0]);};
 $('#check-text').onclick=()=>inspectText($('#paste').value);
 if($('#commit'))$('#commit').onclick=async()=>{try{$('#commit').disabled=true;report={...await api('import',{pack:pending}),saved:true};pending=null;week=report.week;await refresh();notify('새 회차를 등록했습니다.');}catch(e){await refresh();showImportError(e);}};
}
function showImportError(e){if($('#import-error'))$('#import-error').textContent=e.message;else notify(e.message);}
function resetReport(){pending=null;report=null;if(page()==='packs')packPage();}
async function handleFile(file){if(file.size>8*1024*1024 || !/\.json$/i.test(file.name)){resetReport();showImportError(new Error('8MB 이하의 .json 문제팩을 선택하세요.'));return;}try{await inspectText(await file.text());}catch(e){resetReport();showImportError(e);}}
async function inspectText(text){
 let parsed;try{parsed=JSON.parse(text.replace(/^\uFEFF/,''));}catch{resetReport();showImportError(new Error('JSON 문법을 확인하세요. 출제 프롬프트 대신 완성된 JSON을 넣어주세요.'));return;}
 if(home.me?.id!=='first'){openLogin(()=>inspectText(text),true);return;}
 try{const result=await api('inspect',{pack:parsed});pending=parsed;report=result;packPage();}catch(e){resetReport();showImportError(e);}
}
function openLogin(callback=null,owner=false){
 afterLogin=callback;
 const choices=home.profiles.filter(p=>!owner||p.owner);
 const selected=choices.some(p=>p.id===home.me?.id)?home.me.id:choices[0].id;
 $('#accounts').innerHTML=choices.map(p=>`<label class="account-choice"><input type="radio" name="account" value="${esc(p.id)}" ${p.id===selected?'checked':''}><span>${esc(p.name)}</span></label>`).join('');
 $('#login-info').textContent='이 기기에서 사용할 학습자를 고르세요. 선택은 이 브라우저에 기억됩니다.';
 $('#login-error').textContent='';
 if(!dialog.open)dialog.showModal();
}
$('.close').onclick=()=>dialog.close();
async function openProfile(){
 if(work)return;
 try{await answerWrites;const identity=await api('profiles');home={...home,...identity};setNav(page());openLogin();}
 catch(e){notify(e.message);}
}
$('#profile').onclick=openProfile;
$('#login-form').onsubmit=async e=>{e.preventDefault();
 const id=new FormData(e.currentTarget).get('account');
 if(!id)return;
 try{
   await api('learner',{id});
   accountEvents?.postMessage('changed');dialog.close();study=null;report=null;pending=null;
   const cb=afterLogin;afterLogin=null;await refresh();if(cb)await cb();
 }catch(err){$('#login-error').textContent=err.message;}
};
const partTitles={P5:'단문 빈칸 채우기',P6:'장문 빈칸 채우기',P7S:'단일 지문',P7M:'복수 지문'};
const partNumbers={P5:'5',P6:'6',P7S:'7',P7M:'7'};
let answerWrites=Promise.resolve();
const saveStates=new WeakMap();
function questionGroups(items){
 const groups=new Map();
 items.forEach((q,index)=>{
   const key=JSON.stringify([q.part,q.passageIds]);
   if(!groups.has(key))groups.set(key,{part:q.part,passages:q.passageIds,indices:[]});
   groups.get(key).indices.push(index);
 });
 return [...groups.values()];
}
function passageMarkup(p,index,multiple,submitted,expand){
 return `<div class="passage">${multiple?'<p class="doc-label">지문 '+(index+1)+'</p>':''}<div class="passage-text" data-highlight-field="p:${study.passages.indexOf(p)}" lang="en">${esc(p.en)}</div>${submitted?`<details class="translation"${expand?' open':''}><summary>지문 번역</summary><p>${esc(p.ko)}</p></details>`:''}</div>`;
}
function solution(q,expand){
 const evidence=q.evidence.map(e=>`<blockquote><span lang="en">${esc(e.quoteEn)}</span><p>${esc(e.quoteKo)}</p></blockquote>`).join('');
 return `<details class="solution"${expand?' open':''}><summary>한국어 해설</summary><div class="explanation"><p>${esc(q.stemKo)}</p><p class="tip">${esc(q.tipKo)}</p><dl>${q.options.map((o,i)=>`<div><dt>${letters[i]}</dt><dd>${esc(o.ko)}<small>${esc(o.whyKo)}</small></dd></div>`).join('')}</dl>${evidence?'<h4>지문 근거</h4>'+evidence:''}</div></details>`;
}
function selectionFor(s){
 if(!s.notePanel){
   const keys=new Set();
   s.notePanel={keys,message:''};
 }
 return s.notePanel;
}
function noteCheckbox(kind,index,label,name){
 return `<label class="note-choice"><input type="checkbox" data-note="${kind}" data-item="${index}" aria-label="${esc(name)}"><span>${esc(label)}</span><small lang="ko" hidden>저장됨</small></label>`;
}
function noteToolbar(){
 const final=section==='quiz'&&study.quizSubmitted;
 const nextView=section==='rc'?'words':'quiz';
 const nextLabel=section==='rc'?'단어·표현 보기':study.quizSubmitted?'단어 퀴즈 결과 보기':'단어 퀴즈로 가기';
 const save='<button type="button" id="save-notes" disabled class="'+(final?'primary':'secondary')+'">'+(final?'선택 항목 저장':'지금 저장')+'</button>';
 const details='<details class="note-basket"><summary>담은 항목</summary><div class="basket-items"></div><label class="note-choice"><input type="checkbox" id="all-notes">화면 항목 전체 선택</label>'+(study.submitted&&!final?save:'')+'</details>';
 const action=study.submitted&&section!=='quiz'?'<button type="button" class="primary" data-view="'+nextView+'">'+nextLabel+' →</button>':final? save+'<a class="secondary" href="#home" id="finish-study">학습 홈으로</a>':'';
 return '<section class="note-collection"><div class="ink-list"></div><div class="note-toolbar study-actions">'+details+'<div class="study-next">'+action+'</div><p role="status" class="note-feedback"></p></div></section>';
}
function basketLabel(key){
 const [kind,index]=key.split('-');
 if(kind==='mistake')return study.rc[index].no+'번 오답 · '+study.rc[index].stemEn;
 if(kind==='highlight')return study.highlights.find(m=>String(m.key)===index)?.quote;
 return (kind==='word'?study.words:study.collocations)?.[index]?.en;
}
function drawInk(){
 const box=app.querySelector('.ink-list');
 if(!box)return;
 const marks=study.highlights||[], open=box.firstElementChild?.open;
 box.innerHTML=marks.length?`<details ${open?'open':''}><summary>형광펜 친 표현 (${marks.length})</summary><p class="micro">체크를 해제하면 형광펜은 남고 오답노트에는 저장되지 않아요. ×를 누르면 형광펜이 지워지고 저장할 목록에서도 빠져요.</p>${marks.map(m=>`<div class="ink-row">${noteCheckbox('highlight',m.key,m.quote,m.quote+' 저장 선택')}<small>${esc(m.source)}</small><button type="button" data-erase="${m.key}" aria-label="${esc(m.quote)} 형광펜 지우기">×</button></div>`).join('')}</details>`:'';
 paintHighlights(app,marks);
}
let inkBatch;
function changeInk(action){
 const s=study,viewer=home.me?.id;
 if(!s||!viewer||work||s.savingNotes)return;
 if(inkBatch?.study===s&&inkBatch.changes.length<100){inkBatch.changes.push(action);return;}
 const batch={study:s,changes:[action]};
 inkBatch=batch;
 const ready=new Promise(resolve=>setTimeout(resolve,250));
 answerWrites=answerWrites.then(async()=>{
   await ready;
   if(inkBatch===batch)inkBatch=null;
   try{
     const result=await api('highlight',{id:s.id,viewer,started:s.started,changes:batch.changes});
     const panel=selectionFor(s);
     s.highlights=result.highlights;
     for(const change of batch.changes){
       const key='highlight-'+change.key;
       if(change.action==='add')panel.keys.add(key);else panel.keys.delete(key);
     }
     if(study===s&&page()==='study'){drawInk();syncNotePanel();}
   }catch(e){notify(e.message);}
 });
}
setupHighlighter(app,changeInk);
function review(q,quiz,chosen){
 const wrong=chosen!==q.answer;
 if(!quiz)return solution(q,wrong);
 if(!wrong)return '';
 const meaning=q.options[letters.indexOf(q.answer)];
 const wordIndex=study.words.findIndex(w=>q.forward?w.en===q.stem&&w.ko===meaning:w.ko===q.stem&&w.en===meaning);
 if(wordIndex<0)return '';
 const word=study.words[wordIndex];
 return noteCheckbox('word',wordIndex,'단어 선택',word.en+' 선택')+`<details class="solution" open><summary>단어 해설</summary><p><span lang="en">${esc(word.en)}</span> · ${esc(word.ko)}</p><p lang="en">${esc(word.exampleEn)}</p></details>`;
}
function renderQuestion(q,index,quiz,chosen,done){
 const label=quiz?q.stem:q.stemEn, no=quiz?index+1:q.no;
 const options=q.options.map((o,i)=>{
   const letter=letters[i],selected=chosen===letter,correct=done&&q.answer===letter;
   const words=esc(quiz?o:o.en);
   const text=`<span class="option-letter" aria-hidden="true">${letter}</span><span${quiz?'':' data-highlight-field="o:'+index+':'+i+'"'}${quiz&&q.forward?'':' lang="en"'}>${words}</span>`;
   if(done)return `<div class="option reviewed ${correct?'correct':selected?'incorrect':''}">${text}${correct||selected?`<small>${correct?(selected?'내 답 · 정답':'정답'):'내 답 · 오답'}</small>`:''}</div>`;
   return `<label class="option"><input type="radio" name="q-${index}" value="${letter}" data-index="${index}" aria-label="${letter}. ${words}" ${selected?'checked':''}>${text}</label>`;
 }).join('');
 const gradedRC=done&&!quiz;
 const number=`<span class="question-no">${num(no)}.</span>`;
 const verdict=!chosen?'미응답':chosen===q.answer?'정답':'오답';
 const addMistake=gradedRC&&chosen!==q.answer?noteCheckbox('mistake',index,'오답노트에 담기',no+'번 오답노트에 담기'):'';
 const header=gradedRC?`<div class="graded-question-bar"><div>${number}<span class="question-result ${chosen===q.answer?'':'unanswered'}">${verdict}</span></div>${addMistake}</div>`:number;
 const longOptions=!quiz&&!done&&q.options.some(option=>option.en.trim().length>48);
 return `<article class="question" id="item-${index}" tabindex="-1"><div class="question-title${gradedRC?' graded-question-title':''}">${header}<h3 id="stem-${index}" ${quiz?'':'data-highlight-field="q:'+index+'"'} ${quiz&&!q.forward?'':'lang="en"'}>${esc(label)}</h3></div><div class="choices${longOptions?' sentence-choices':''}" ${done?'':'role="radiogroup" aria-labelledby="stem-'+index+'"'}>${options}</div>${done?`<div class="answer-review">${quiz&&!chosen?'<span class="unanswered">미응답</span>':''}${review(q,quiz,chosen)}</div>`:''}</article>`;
}
function questionPage(){
 if(!study)return;
 const s=study, quiz=section==='quiz', vocab=section==='words', done=quiz?s.quizSubmitted:s.submitted;
 const items=quiz?s.quiz:s.rc, answers=quiz?s.quizAnswers:s.answers;
 const date=s.id.slice(0,10);
 const back='<a class="back" href="#home"><span aria-hidden="true">←</span> 주간 리딩</a>';
 const title=vocab?'단어와 표현':quiz?'단어 퀴즈':s.submitted?'RC 채점 결과':weekday(date)+'요일 '+slotName(s.id.slice(-2))+' 리딩';
 const score=section==='rc'&&s.submitted?`<div class="result-line study-score"><b>${s.score}<small> / ${s.rc.length} 정답</small></b><span>정답률 ${Math.round(100*s.score/s.rc.length)}%</span><button class="text-action" id="retake">다시 풀기 ↗</button></div>`:'';
 const history=section==='rc'&&s.previousScores?.length?`<p class="micro">이전 RC 점수 · ${s.previousScores.map(v=>v+'/'+s.rc.length).join(', ')}</p>`:'';
 const nav=s.submitted?`<nav aria-label="제출 후 학습" class="review-nav">${[['rc','문제와 해설'],['words','단어·표현'],['quiz','단어 퀴즈']].map(([key,label])=>`<button data-view="${key}" ${section===key?'aria-current="page"':''}>${label}</button>`).join('')}</nav>`:'';
 const heading=`${back}<header class="exam-heading"><p class="kicker">${s.number?s.number+'회 <i></i> ':''}Day ${s.day} <i></i> ${monthDay(date)} (${weekday(date)}) <i></i> ${slotName(s.id.slice(-2))}</p><h1>${title}</h1>${score}${history}</header>${nav}`;
 if(vocab){app.innerHTML=`<div class="exam study-followup">${heading}<section class="word-section"><h2>신규 단어 <small>${s.words.length}</small></h2>${vlist(s.words,'word')}</section><section class="word-section"><h2>함께 자주 쓰는 표현 <small>${s.collocations.length}</small></h2>${vlist(s.collocations,'expression')}</section>${noteToolbar()}</div>`;drawInk();syncNotePanel();return;}
 const count=answers.filter(Boolean).length;
 const solvingRC=!quiz&&!done;
 const countLabel=`<span id="response-count">${count} / ${items.length} 응답</span>`;
 const meter=`<progress id="progress" max="${items.length}" value="${count}" aria-label="응답 진행률"></progress>`;
 const firstBlank=`<button class="text-action" id="first-blank" ${count===items.length?'disabled':''}>미응답으로 ↓</button>`;
 const sessionHeading=solvingRC?`<div class="solve-session"><a class="back" href="#home"><span aria-hidden="true">←</span> 학습 홈</a><h1>${title}${s.number?' · '+s.number+'회':''}</h1></div>`:'';
 const toolbar=done?(quiz?`<div class="study-score quiz-result"><b>${s.quizScore}<small> / ${items.length} 정답</small></b><span>퀴즈 결과</span></div>`:''):
   `<header class="solve-bar"><div class="solve-controls">${sessionHeading}<div class="solve-actions">${countLabel}${firstBlank}<button id="submit" class="primary" type="button" ${quiz&&count!==items.length?'disabled':''}>${quiz?'채점하기':'제출하기'}</button></div></div>${meter}<p id="save-status" class="micro" role="status">${count?'답안 저장됨':'보기 선택 시 자동 저장'}</p></header>`;
 const question=i=>renderQuestion(items[i],i,quiz,answers[i],done);
 const docs=new Map(s.passages.map(p=>[p.id,p]));
 const body=quiz?items.map((_,i)=>question(i)).join(''):questionGroups(items).map((g,index,groups)=>{
   const range=g.indices.length>1?items[g.indices[0]].no+'–'+items[g.indices.at(-1)].no:items[g.indices[0]].no;
   const expand=done&&g.indices.some(i=>answers[i]!==items[i].answer);
   const passages=g.passages.map((id,i)=>passageMarkup(docs.get(id),i,g.passages.length>1,done,expand)).join('');
   const newPart=index>0&&partNumbers[g.part]!==partNumbers[groups[index-1].part];
   return `<section class="part${newPart?' part-transition':''}"><div class="part-heading"><div><h2 lang="en">Part ${partNumbers[g.part]}</h2><span>${partTitles[g.part]}</span></div><small>${range}번</small></div>${passages?'<div class="reading">'+passages+'</div>':''}${g.indices.map(question).join('')}</section>`;
 }).join('');
 const examStyle=solvingRC?'solving-rc':quiz&&!done?'study-followup solving-quiz':'study-followup';
 app.innerHTML=`<div class="exam ${examStyle}">${solvingRC?'':heading}${toolbar}${body}<section class="personal-review" aria-label="개인 복습"></section>${noteToolbar()}</div>`;
 mountPersonalReview(app.querySelector('.personal-review'),{api,esc,viewer:home.me.id,study:s,section,done,enqueue:action=>{answerWrites=answerWrites.then(action);}});
 drawInk();syncNotePanel();
}
function vlist(rows,kind){return `<dl class="word-list">${rows.map((w,i)=>`<div><dt>${noteCheckbox(kind,i,w.en,w.en+' 선택')}</dt><dd class="word-meaning">${esc(w.ko)}</dd><dd class="word-audio">${pronunciationButton(w.en)}</dd>${w.exampleEn?`<dd class="word-example pronunciation-line"><span lang="en">${esc(w.exampleEn)}</span>${pronunciationButton(w.exampleEn,'예문 듣기')}</dd>`:''}</div>`).join('')}</dl>`;}
const noteKey=input=>input.dataset.note+'-'+input.dataset.item;
function syncNotePanel(){
 const bar=app.querySelector('.note-toolbar');
 if(!bar||!study)return;
 const inputs=app.querySelectorAll('input[data-note]'), panel=selectionFor(study);
 bar.hidden=!study.submitted&&!inputs.length&&!panel.keys.size;
 let available=0, selected=0;
 for(const input of inputs){
   const key=noteKey(input), saved=study.notebookSaved?.includes(key);
   if(saved)panel.keys.delete(key);
   else available++;
   input.checked=panel.keys.has(key);
   if(input.checked)selected++;
   input.disabled=!!saved||!!study.savingNotes;
   input.parentElement.querySelector('small').hidden=!saved;
 }
 const all=bar.querySelector('#all-notes'), button=bar.querySelector('#save-notes');
 all.disabled=available===0||!!study.savingNotes;all.checked=available>0&&selected===available;
 all.indeterminate=selected>0&&selected<available;
 const keys=[...panel.keys], total=keys.length, final=section==='quiz'&&study.quizSubmitted;
 const counts=[['오답',keys.filter(k=>k.startsWith('mistake-')).length],['단어',keys.filter(k=>/^(word|expression)-/.test(k)).length],['형광펜 표현',keys.filter(k=>k.startsWith('highlight-')).length]];
 const basket=bar.querySelector('.note-basket');
 basket.querySelector('summary').textContent=final&&total?counts.filter(([,n])=>n).map(([label,n])=>label+' '+n+'개').join(' · '):'담은 항목 '+total+'개';
 basket.querySelector('.basket-items').innerHTML=keys.map(key=>'<label class="note-choice"><input type="checkbox" checked data-basket="'+esc(key)+'" '+(study.savingNotes?'disabled':'')+'><span>'+esc(basketLabel(key))+'</span></label>').join('');
 all.parentElement.hidden=!available;
 if(button){
   button.disabled=!total||!!study.savingNotes;
   button.hidden=!total;
   button.textContent=study.savingNotes?'저장 중…':final?'선택한 '+total+'개 학습 노트에 저장':'지금 저장';
 }
 const homeLink=bar.querySelector('#finish-study');
 if(homeLink)homeLink.hidden=!!total;
 const nextButton=bar.querySelector('.study-next [data-view]');
 if(nextButton)nextButton.disabled=!!study.savingNotes;
 bar.querySelector('[role=status]').textContent=panel.message||(total&&!final?(study.submitted?'퀴즈 후 한 번에 저장해요.':'RC 제출 후 저장할 수 있어요.'):'');
}
function selectNotes(input){
 if(!study||study.savingNotes)return;
 const panel=selectionFor(study);
 const inputs=input.id==='all-notes'?app.querySelectorAll('input[data-note]:enabled'):[input];
 for(const box of inputs){
   if(input.checked)panel.keys.add(noteKey(box));else panel.keys.delete(noteKey(box));
 }
 panel.message='';syncNotePanel();
}
async function storeSelectedNotes(){
 const s=study, viewer=home.me.id, route=location.hash, panel=selectionFor(s);
 if(s.savingNotes||!panel.keys.size)return;
 const keys=[...panel.keys], saved=s.notebookSaved??=[];
 const current=()=>study===s&&home?.me?.id===viewer&&location.hash===route;
 let added=0, existing=0, reason='';
 s.savingNotes=panel;
 try{
   for(const [i,key] of keys.entries()){
     if(!current())break;
     panel.message=(i+1)+' / '+keys.length+' 처리 중';syncNotePanel();
     const [kind,rawIndex]=key.split('-');
     const payload={id:s.id,started:s.started,viewer,kind,index:Number(rawIndex)};
     try{
       let result;
       try{result=await api('notebook-save',payload);}
       catch(e){
         if(e.status!==429)throw e;
         await new Promise(resolve=>setTimeout(resolve,1500));
         if(!current())break;
         result=await api('notebook-save',payload);
       }
       if(result.already)existing++;else added++;
       if(!saved.includes(key))saved.push(key);
       panel.keys.delete(key);
     }catch(e){
       reason=e.status===404?'TOEIC 서버를 다시 시작해 주세요.':e.message;
       if([401,403,404,409,429,503].includes(e.status)||!e.status)break;
     }
   }
 }finally{
   s.savingNotes=null;
   const counts=[added&&('저장 '+added+'개'),existing&&('이미 저장됨 '+existing+'개'),panel.keys.size&&('미저장 '+panel.keys.size+'개')].filter(Boolean);
   panel.message=added&&!existing&&!reason&&!panel.keys.size?added+'개를 저장했어요.':counts.join(' · ')+(reason?' — '+reason:'');
   if(current())syncNotePanel();
 }
}
function updateProgress(answers,quiz,message){
 const count=answers.filter(Boolean).length;
 $('#response-count').textContent=count+' / '+answers.length+' 응답';
 $('#progress').value=count;
 $('#first-blank').disabled=count===answers.length;
 $('#submit').disabled=work||(quiz&&count!==answers.length);
 $('#save-status').textContent=message;
}
function saveChoice(input){
 const s=study, quiz=section==='quiz', answers=quiz?s.quizAnswers:s.answers, route=location.hash, view=section;
 const i=Number(input.dataset.index), value=input.value;
 if(!saveStates.has(answers))saveStates.set(answers,{confirmed:[...answers],latest:[],pending:0});
 const state=saveStates.get(answers), revision=(state.latest[i]||0)+1;
 state.latest[i]=revision;state.pending++;
 answers[i]=value;
 updateProgress(answers,quiz,'답안 저장 중…');
 const current=()=>study===s&&section===view&&location.hash===route&&$('#progress');
 answerWrites=answerWrites.then(async()=>{
   let failed=false;
   try{
     await api(quiz?'quiz-answer':'answer',{id:s.id,started:s.started,index:i,answer:value,wordId:quiz?s.quiz[i].optionIds?.[letters.indexOf(value)]:undefined});
     state.confirmed[i]=value;
   }catch(err){
     failed=true;
     if(state.latest[i]===revision){
       answers[i]=state.confirmed[i];
       if(current())for(const radio of app.querySelectorAll('input[name="q-'+i+'"]'))radio.checked=radio.value===answers[i];
     }
     if(current())notify(err.message);
   }finally{
     state.pending--;
     if(current())updateProgress(answers,quiz,state.pending?'답안 저장 중…':failed?'저장 실패 · 보기를 다시 선택하세요':'답안 저장됨');
   }
 });
}
app.addEventListener('change',event=>{
 if(event.target.matches('input[data-basket]')){
   if(!study.savingNotes){
     const panel=selectionFor(study);
     panel.keys.delete(event.target.dataset.basket);panel.message='';
     syncNotePanel();app.querySelector('.note-basket summary')?.focus({preventScroll:true});
   }
   return;
 }
 if(event.target.matches('input[data-note],#all-notes')){selectNotes(event.target);return;}
 const input=event.target.closest('input[data-index]');
 if(input&&!work)saveChoice(input);
});
async function refresh(){
 const seq=++renderSeq;
 const route=page();
 if(route==='notebook'||app.querySelector('.notebook'))app.innerHTML='<p class="loading">학습 화면을 불러오는 중…</p>';
 try{
 await answerWrites;
 if(route==='notebook'){
   let identity;
   try{identity=await api('profiles');}
   catch(e){if(e.status===404)throw new Error('대시보드를 적용하려면 기존 TOEIC 서버 창을 닫고 Start-TOEIC.cmd를 다시 실행해 주세요.');throw e;}
   const {showNotebook}=await import('/notebook.js');
   if(seq!==renderSeq||page()!==route)return;
   home={...home,...identity};setNav(route);
   showNotebook(app,{me:identity.me,openProfile,api,esc,pronunciationButton,onSessionChange:refresh});return;
 }
 const selected=await api('home'+(week?'?week='+encodeURIComponent(week):''));
 const data=route==='study'||route==='packs'?selected:await withToday(selected);if(seq!==renderSeq)return;home=data;week=home.week;
 setNav(route);
 if(route==='packs'){packPage();return;}
 if(route==='study'){
 const key=location.hash.split('/')[1];if(!home.me){location.hash='home';return;}
 const opening=!study||study.id!==key;
 if(opening){const s=await api('open',{id:key});if(seq!==renderSeq)return;study=s;section='rc';}
 questionPage();
 if(opening&&!study.submitted&&study.lastQuestion!=null){
   const i=study.rc.findIndex(q=>q.no===study.lastQuestion);
   if(i>=0)document.getElementById('item-'+i)?.scrollIntoView({block:'start'});
 }
 return;}
 progressHome();
 }catch(e){if(seq===renderSeq){app.innerHTML=`<section class="panel flow"><h2>화면을 열 수 없습니다</h2><p>${esc(e.message)}</p><button class="secondary" id="retry">다시 불러오기</button> <a class="back" href="#home">학습 홈</a></section>`;}}
}
app.addEventListener('click',async event=>{
 const el=event.target.closest('button');
 if(el?.dataset.speak){pronounce(el.dataset.speak);return;}
 if(!el||el.disabled||work)return;
 if(el.dataset.vocabStep){
   const slides=vocabularySlides(home.dailyVocabulary);
   if(slides.length>1){
     mobileVocab.index=(mobileVocab.index+Number(el.dataset.vocabStep)+slides.length)%slides.length;
     const carousel=el.closest('.mobile-vocabulary');
     carousel.querySelector('.vocab-counter').textContent=(mobileVocab.index+1)+' / '+slides.length;
     carousel.querySelector('.vocab-slide').innerHTML=vocabularySlide(slides[mobileVocab.index]);
   }
   return;
 }
 if(el.dataset.erase){changeInk({action:'remove',key:Number(el.dataset.erase)});return;}
 if(el.id==='save-notes'){await answerWrites;await storeSelectedNotes();return;}
 if(el.id==='retry'){await refresh();return;}
 if(el.dataset.week){
   const step=el.dataset.week;week=shift(week,Number(step));await refresh();
   if(page()==='home'&&(!document.activeElement||document.activeElement===document.body))app.querySelector('[data-week="'+step+'"]')?.focus({preventScroll:true});
   return;
 }
 if(el.dataset.study){
   const selected=home.sessions.find(s=>s.id===el.dataset.study)||home.todaysSessions?.find(s=>s.id===el.dataset.study);
   if(selected?.originalUrl){location.assign(selected.originalUrl);return;}
   const open=()=>{study=null;location.hash='study/'+el.dataset.study;};
   if(!home.me){openLogin(open);return;}open();return;
 }
 if(el.dataset.view){await answerWrites;section=el.dataset.view;questionPage();window.scrollTo(0,0);return;}
 if(el.id==='first-blank'){
   const i=(section==='quiz'?study.quizAnswers:study.answers).findIndex(a=>!a);
   const target=document.getElementById('item-'+i);
   if(target){target.focus({preventScroll:true});target.scrollIntoView({block:'start'});}
   return;
 }
 if(el.id!=='submit'&&el.id!=='retake')return;
 const s=study, view=section, route=location.hash, quiz=view==='quiz';
 work=true;el.disabled=true;app.inert=true;
 try{
   await answerWrites;
   if(study!==s||location.hash!==route)return;
   if(el.id==='retake'){
     if(!confirm('현재 점수를 보관하고 새 답안으로 다시 풀까요?'))return;
     const next=await api('retake',{id:s.id,started:s.started});
     if(location.hash!==route||study!==s)return;
     study=next;section='rc';
   }else{
     const answers=quiz?s.quizAnswers:s.answers, missing=answers.filter(a=>!a).length;
     if(quiz&&missing){notify('모든 단어 퀴즈에 응답해 주세요.');return;}
     const personal=app.querySelector('.personal-review'),includeReview=personal?.dataset.ready==='true';
     const reviewMissing=includeReview?Number(personal.dataset.missing):0;
     const blanks=[missing&&('기본 '+missing+'문항'),reviewMissing&&('복습 '+reviewMissing+'문항')].filter(Boolean).join(', ');
     if(blanks&&!confirm('미응답('+blanks+')은 오답으로 채점됩니다. 제출할까요?'))return;
     const next=await api(quiz?'quiz-submit':'submit',{id:s.id,started:s.started,includeReview});
     if(location.hash!==route||study!==s)return;
     next.notePanel=s.notePanel;study=next;notify(quiz?'단어 퀴즈 채점이 완료됐어요.':'RC 채점이 완료됐어요.');
   }
   questionPage();window.scrollTo(0,0);app.focus({preventScroll:true});
 }catch(err){notify(err.message);}
 finally{work=false;app.inert=false;if(el.isConnected)el.disabled=el.id==='submit'&&quiz&&s.quizAnswers.some(a=>!a);}
});
$('.skip').addEventListener('click',event=>{event.preventDefault();app.focus();});
window.addEventListener('hashchange',()=>{refresh();window.scrollTo(0,0);});
setInterval(async()=>{
 if(page()!=='home'||dialog.open||document.hidden||!home)return;
 try{
   const current=await withToday(await api('home?week='+week));
   if(page()!=='home'||current.week!==week||dialog.open)return;
   if(JSON.stringify([current.sessions,current.today,current.me,current.packSource,current.todaysSessions,current.dailyVocabulary])!==JSON.stringify([home.sessions,home.today,home.me,home.packSource,home.todaysSessions,home.dailyVocabulary])){home=current;setNav('home');progressHome();}
 }catch{}
},10000);
refresh().then(()=>{if(!home?.me)openProfile();});
