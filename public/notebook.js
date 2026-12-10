import {explanationBody} from './personal-review.js';

export function showNotebook(app, {me,openProfile,api,esc,pronunciationButton,onSessionChange}){
 const header=owner=>`<header class="notebook-heading"><p class="kicker">Notion 학습 기록</p><div><h1>내 학습 기록</h1>${owner}</div></header>`;
 if(!me){
   app.innerHTML='<div class="notebook">'+header('')+'<section class="notebook-prompt"><h2>내 단어장과 오답노트</h2><p>학습자를 선택하면 저장해 둔 기록을 볼 수 있어요.</p><button class="primary">학습자 선택</button></section></div>';
   app.querySelector('button').onclick=openProfile;
   return;
 }
 const owner=`<div class="notebook-owner"><span data-notebook-name>${esc(me.name)}</span>의 개인 기록 <button class="text-action edit-name" type="button" aria-haspopup="dialog">사용자 변경</button></div>`;
 app.innerHTML=`<section class="notebook">${header(owner)}
   <nav class="review-nav" aria-label="학습 기록 종류"><button data-kind="words" aria-current="page">단어장</button><button data-kind="mistakes">문법 오답노트</button></nav>
   <form class="notebook-filters" role="search"><div class="notebook-search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="10" cy="10" r="5"/><path d="m14 14 5 5"/></svg><input type="search" maxlength="120" aria-label="기록 검색"></div><button type="submit" class="primary">검색</button>
   <select aria-label="상태별 보기"><option value="">모든 상태</option></select><p class="notebook-count" role="status"></p></form>
   <div class="notebook-rows"></div>
   <button class="secondary more" type="button" hidden>더 보기</button></section>`;
 const root=app.firstElementChild, search=root.querySelector('input[type=search]'), status=root.querySelector('select'),
       result=root.querySelector('.notebook-rows'), count=root.querySelector('[role=status]'), more=root.querySelector('.more');
 let kind='words', query='',next=null,shown=0,version=0;
 const active=()=>root.isConnected&&location.hash.split('/')[0]==='#notebook';
 const complete=value=>value==='암기 완료'||value==='복습 완료';
 function rowMarkup(row){
   const editor=kind==='words'&&status.options.length>1
     ? '<label>암기 상태 <select class="word-status" data-saved="'+esc(row.status)+'">'+
       (!row.status?'<option value="" disabled selected>상태 선택</option>':'')+
       Array.from(status.options).slice(1).map(o=>'<option value="'+esc(o.value)+'"'+(row.status===o.value?' selected':'')+'>'+esc(o.value)+'</option>').join('')+
       '</select></label> <small class="word-feedback" role="status"></small>' : '';
   const countLabel=kind==='mistakes'&&Number.isInteger(row.reviewCount)?'복습 출제 '+row.reviewCount+'회':'';
   const meta=[row.day&&'Day '+row.day,row.date?.slice(0,10),countLabel].filter(Boolean).map(esc).join(' · ');
   const audio=kind==='words'?pronunciationButton(row.title):'';
   const example=row.example?`<div><h3>예문</h3><p class="pronunciation-line"><span lang="en">${esc(row.example)}</span>${kind==='words'?pronunciationButton(row.example,'예문 듣기'):''}</p></div>`:'';
   const badge=`<span class="note-status${complete(row.status)?' is-complete':''}">${esc(row.status)}</span>`;
   const words=kind==='words';
   const entry=`<details class="note" data-entry="${esc(row.id)}"><summary><div class="note-title"><div><strong${words?' lang="en"':''}>${esc(row.title||'제목 없음')}</strong>${words?'':badge}</div>${row.meaning?'<p>'+esc(row.meaning)+'</p>':''}</div><div class="note-meta">${words?badge:''}<small>${meta}</small></div></summary><div class="note-content">${editor}${example}<div class="note-body"></div></div></details>`;
   return words?`<div class="word-entry${audio?' has-audio':''}">${entry}${audio}</div>`:entry;
 }
 function databaseError(err){
   return err.status===404?'대시보드를 사용하려면 TOEIC 서버 창을 닫고 Start-TOEIC.cmd를 다시 실행해 주세요.':err.message;
 }
 function validViewer(data){
   if(data.viewer===me.id)return true;
   onSessionChange();return false;
 }
 async function load(append=false){
   const ticket=++version;
   if(!append){shown=0;next=null;result.replaceChildren();}
   count.textContent='기록을 불러오는 중…';more.hidden=true;
   const params=new URLSearchParams({kind,q:query,status:status.value});
   if(append&&next)params.set('cursor',next);
   try{
     const data=await api('notebook?'+params);
     if(!active()||ticket!==version||!validViewer(data))return;
     const selected=status.value;
     status.replaceChildren(new Option('모든 상태',''),...data.statuses.map(v=>new Option(v,v)));
     status.value=selected;status.disabled=!data.statuses.length;
     result.insertAdjacentHTML('beforeend',data.rows.map(rowMarkup).join(''));
     shown+=data.rows.length;next=data.next;more.hidden=!next;
     count.textContent=shown?shown+'개 표시'+(next?' · 다음 기록 있음':''):'';
     if(!shown){
       const message=query||selected?'검색 조건에 맞는 기록이 없어요.':kind==='words'?'아직 저장한 단어가 없어요.':'아직 저장한 오답이 없어요.';
       result.innerHTML='<p class="notebook-empty">'+message+'</p>';
     }
   }catch(err){
     if(!active()||ticket!==version)return;
     if(err.status===401){onSessionChange();return;}
     count.textContent=databaseError(err);
     const retry=document.createElement('button');retry.type='button';retry.className='text-action';retry.textContent='다시 불러오기';retry.onclick=()=>load(append);
     count.append(' ',retry);
   }
 }
 async function detail(note){
   const content=note.querySelector('.note-body');
   if(!note.open||content.dataset.loaded)return;
   content.dataset.loaded='loading';content.textContent='내용을 불러오는 중…';
   try{
     const data=await api('notebook?'+new URLSearchParams({kind,entry:note.dataset.entry}));
     if(!active()||!note.isConnected||!validViewer(data))return;
      const answer=data.extra.find(p=>p.label==='정답')?.text;
      const extra=data.extra.map(p=>'<div><h3>'+esc(p.label)+'</h3>'+
        (p.label==='오답 이유'?explanationBody(p.text,answer,esc):'<p>'+esc(p.text)+'</p>')+'</div>').join('');
      const toggle=kind==='mistakes'?data.lines.findIndex(t=>t.length<80&&/해설 보기/.test(t)):-1;
      const lines=toggle<0?data.lines:data.lines.slice(0,toggle);
      const explanation=toggle<0?'':explanationBody(data.lines.slice(toggle+1).join('\n'),answer,esc);
      content.innerHTML=extra+lines.map(t=>'<p>'+esc(t)+'</p>').join('')+explanation+
       (data.partial?'<p class="micro">추가 내용은 Notion 원문에서 확인할 수 있어요.</p>':'')+
       (!extra&&!data.lines.length&&!note.querySelector('.note-content [lang=en]')?'<p class="micro">추가로 작성된 내용이 없어요.</p>':'')+
       '<a class="text-action" href="https://app.notion.com/p/'+encodeURIComponent(note.dataset.entry.replaceAll('-',''))+'" target="_blank" rel="noopener noreferrer">Notion 원문 열기 ↗</a>';
     content.dataset.loaded='done';
   }catch(err){
     if(!active()||!note.isConnected)return;
     if(err.status===401){onSessionChange();return;}
     delete content.dataset.loaded;content.textContent=err.message+' ';
     const retry=document.createElement('button');retry.className='text-action';retry.textContent='다시 불러오기';retry.onclick=()=>detail(note);content.append(retry);
   }
 }
 result.addEventListener('toggle',event=>{if(event.target.matches('details.note'))detail(event.target);},true);
 result.addEventListener('change',async event=>{
   const select=event.target.closest('.word-status');
   if(!select)return;
   const note=select.closest('.note'), feedback=note.querySelector('.word-feedback');
   select.disabled=true;feedback.textContent='저장 중…';
   try{
     const data=await api('notebook-status',{viewer:me.id,entry:note.dataset.entry,status:select.value});
     if(!active()||!validViewer(data))return;
     if(kind==='words'&&status.value&&status.value!==data.status){await load();return;}
     select.dataset.saved=data.status;
     const badge=note.querySelector('.note-status');
     badge.textContent=data.status;badge.classList.toggle('is-complete',complete(data.status));
     feedback.textContent='Notion에 저장됨';
   }catch(err){
     select.value=select.dataset.saved;feedback.textContent=err.message;
     if(err.status===401&&active())onSessionChange();
   }finally{select.disabled=false;}
 });
 function setKind(value){
   result.classList.toggle('word-grid',value==='words');
   kind=value;search.value='';query='';status.replaceChildren(new Option('모든 상태',''));status.disabled=true;
   search.placeholder=kind==='words'?'단어, 뜻 또는 예문 검색':'오답 제목 또는 속성 검색';
   for(const button of root.querySelectorAll('[data-kind]')){
     if(button.dataset.kind===kind)button.setAttribute('aria-current','page');else button.removeAttribute('aria-current');
   }
   load();
 }
 root.querySelector('nav').onclick=event=>{const b=event.target.closest('[data-kind]');if(b&&b.dataset.kind!==kind)setKind(b.dataset.kind);};
 root.querySelector('.edit-name').onclick=openProfile;
 root.querySelector('.notebook-filters').onsubmit=event=>{event.preventDefault();query=search.value.trim();load();};
 search.onsearch=()=>{if(!search.value&&query){query='';load();}};
 status.onchange=()=>{query=search.value.trim();load();};more.onclick=()=>load(true);
 setKind('words');
}
