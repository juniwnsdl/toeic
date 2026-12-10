const sections=[
  ['reason','정답 근거',/^(?:(?:상세|핵심)\s*)?(?:정답\s*(?:근거|이유|해설)|오답\s*(?:이유|해설)|해설|풀이)$/],
  ['translation','문제 해석',/^(?:문제|문항|질문|문장)\s*(?:한국어\s*)?(?:번역|해석)$/],
  ['meanings','보기 뜻',/^(?:A\s*[~–-]\s*D\s*)?(?:보기|선택지)(?:별)?\s*(?:한국어\s*)?(?:뜻|번역|해석)(?:\s*(?:과|및|과 함께)\s*.{1,24})?$/],
  ['choices','보기별 해설',/^(?:(?:보기|선택지)별\s*(?:상세\s*)?(?:해설|풀이|이유)|오답 보기)$/],
  ['history','지난 풀이 기록',/^(?:(?:내 답|선택 답)(?:과| 및) 정답|정답 (?:및|과) 내 답|지난 풀이 기록)$/],
  ['evidence','지문 근거',/^(?:영어\s*)?지문\s*근거(?:\s*(?:및|와) (?:번역|해석))?$/],
  ['formula','핵심 표현',/^(?:핵심|문법)\s*(?:공식|표현)(?:\s*및\s*.{1,24})?$/],
  ['examples','추가 예문',/^추가\s*(?:영문\s*)?예문(?:\s*(?:과|및)\s*(?:번역|해석))?$/],
  ['tip','풀이 팁',/^(?:풀이 팁|다음에 풀 때 체크\s*포인트|체크\s*포인트)$/]
];
const optionLine=/^(?:\(([A-D])\)|([A-D])[.)·]|([A-D])\s+·)\s*(.+)$/;

function splitExplanation(text){
  const groups=new Map();
  let current='reason';
  for(const raw of String(text||'').split(/\r?\n/)){
    const line=raw.trim();
    if(!line)continue;
    const label=line.replace(/^(?:#{1,4}\s+|[•▸🔹📌✅]\s*)/u,'').replace(/[:：]$/,'').trim();
    const heading=sections.find(([, ,pattern])=>pattern.test(label));
    if(heading){current=heading[0];continue;}
    const evidence=line.match(/^지문 근거\s*[·:：]\s*(.+)$/);
    if(evidence)current='evidence';
    if(current==='reason'&&optionLine.test(line))current='choices';
    if(!groups.has(current))groups.set(current,[]);
    groups.get(current).push(evidence?evidence[1]:line);
  }
  return groups;
}

export function explanationBody(text,answer,esc){
  const groups=splitExplanation(text);
  const meanings=new Map(),reasons=new Map(),other=[];
  for(const [key,entries] of [['meanings',meanings],['choices',reasons]]){
    for(const line of groups.get(key)||[]){
      const match=line.match(optionLine);
      if(!match){other.push(line);continue;}
      const letter=match[1]||match[2]||match[3];
      if(!entries.has(letter))entries.set(letter,[]);
      entries.get(letter).push(match[4]);
    }
  }
  const paragraphs=lines=>lines.map(v=>'<p>'+esc(v)+'</p>').join('');
  const section=(title,body,kind)=>'<section class="explain-section explain-'+kind+'"><h4>'+title+'</h4>'+body+'</section>';
  const parts=[];
  const reason=groups.get('reason')||[];
  if(!reason.length&&reasons.has(answer)){reason.push(...reasons.get(answer));reasons.delete(answer);}
  if(reason.length)parts.push(section('정답 근거',paragraphs(reason),'reason'));
  const translation=groups.get('translation');
  if(translation?.length)parts.push(section('문제 해석',paragraphs(translation),'translation'));
  let rows='';
  for(const letter of 'ABCD'){
    if(!meanings.has(letter)&&!reasons.has(letter))continue;
    const lines=[...(meanings.get(letter)||[]),...(reasons.get(letter)||[])];
    rows+='<div'+(answer===letter?' class="is-answer"':'')+'><dt>'+letter+'</dt><dd>'+paragraphs(lines)+'</dd></div>';
  }
  if(rows||other.length)parts.push(section('보기별 풀이',paragraphs(other)+(rows?'<dl class="explain-options">'+rows+'</dl>':''),'choices'));
  for(const key of ['evidence','formula','examples','tip','history']){
    const lines=groups.get(key);
    if(!lines?.length)continue;
    const title=sections.find(s=>s[0]===key)[1];
    if(key==='history')parts.push('<details class="explain-history"><summary>'+title+'</summary>'+paragraphs(lines)+'</details>');
    else if(key==='evidence')parts.push(section(title,'<div class="evidence-text">'+paragraphs(lines)+'</div>',key));
    else parts.push(section(title,paragraphs(lines),key));
  }
  return '<div class="study-explanation">'+parts.join('')+'</div>';
}

function gradedExplanation(item,chosen,correct,rc,esc){
  const status=correct?'정답':chosen?'오답':'미응답';
  const label=key=>{
    const option=item.options['ABCD'.indexOf(key)];
    return key?(option?key+'. '+option:key):'미응답';
  };
  const answers='<dl class="explain-answers"><div><dt>정답</dt><dd>'+esc(label(item.answer))+'</dd></div>'+
    (!correct?'<div><dt>내 답</dt><dd>'+esc(label(chosen))+'</dd></div>':'')+'</dl>';
  const [meaning,...example]=String(item.explanation||'').split('\n');
  const body=rc?explanationBody(item.explanation,item.answer,esc):
    '<div class="study-explanation"><section class="explain-section"><h4>단어와 뜻</h4><p>'+esc(meaning)+'</p></section>'+
    (example.length?'<section class="explain-section explain-examples"><h4>예문</h4><p lang="en">'+esc(example.join('\n'))+'</p></section>':'')+'</div>';
  return '<details class="solution review-solution" '+(correct?'':'open')+'><summary><span>복습 해설</span> <small>'+status+'</small></summary>'+answers+body+'</details>';
}

export function mountPersonalReview(host,{api,esc,viewer,study,section,done,enqueue}){
  const rc=section==='rc',kind=rc?'오답노트':'단어장',unit=rc?'문제':'개';
  const title=rc?'내 오답 다시 풀기':'내 단어장 복습';
  const payload={viewer,id:study.id,started:study.started,section};
  let bank,pending=0;
  host.innerHTML='<h2>'+title+'</h2><p class="micro" role="status">Notion '+kind+'에서 불러오는 중…</p>';
  const status=message=>{const el=host.querySelector('[role="status"]');if(el)el.textContent=message;};
  function draw(){
    const total=bank.items.length;
    host.dataset.missing=String(bank.answers.filter(a=>!a).length);
    host.dataset.ready=String(total>0&&!bank.submitted);
    let body='';
    bank.items.forEach((item,i)=>{
      const value=bank.answers[i],graded=!!bank.submitted;
      const canonical=v=>String(v??'').normalize('NFKC').trim().toLowerCase().replace(/[’‘]/g,"'").replace(/\s+/g,' ');
      const correct=graded&&canonical(value)===canonical(item.answer);
      const passages=(item.passages||[]).map(p=>'<div class="passage"><div class="passage-text" lang="en">'+esc(p)+'</div></div>').join('');
      const choices=item.options.map((option,j)=>{
        const letter='ABCD'[j],selected=value===letter,valid=graded&&letter===item.answer;
        const label='<span class="option-letter">'+letter+'</span><span>'+esc(option)+'</span>';
        if(graded)return '<div class="option reviewed '+(valid?'correct':selected?'incorrect':'')+'">'+label+(valid?'<small>정답</small>':selected?'<small>내 답</small>':'')+'</div>';
        return '<label class="option"><input type="radio" name="personal-'+i+'" data-personal="'+i+'" value="'+letter+'" '+(selected?'checked':'')+'>'+label+'</label>';
      }).join('');
      const typed=graded?'<p>내 답 · '+esc(value||'미응답')+'</p>':'<label class="personal-typed">영어 답안<input type="text" maxlength="200" autocomplete="off" data-personal="'+i+'" value="'+esc(value||'')+'"></label>';
      const solution=graded?gradedExplanation(item,value,correct,rc,esc):'';
      body+='<article class="question">'+passages+'<div class="question-title"><span class="question-no">'+(i+1)+'.</span><h3 id="personal-stem-'+i+'">'+esc(item.stem)+'</h3></div><div class="choices" role="group" aria-labelledby="personal-stem-'+i+'">'+(choices||typed)+'</div>'+solution+'</article>';
    });
    const empty=rc?'복습 필요한 오답 중 다시 풀 수 있는 문제가 아직 없어요.':'뜻이 등록된 미암기 단어가 아직 없어요.';
    const count=bank.submitted?'복습 결과 '+bank.score+' / '+total:total+unit;
    host.innerHTML='<div class="part-heading"><div><h2>'+title+'</h2></div><small>'+count+'</small></div>'+body+
      (total?'':'<p>'+esc(bank.emptyReason||empty)+'</p>')+
      '<p class="micro" role="status">'+(total?(bank.submitted?'':done?'복습 답안은 따로 제출할 수 있어요.':'아래에서 제출하면 함께 채점됩니다.'):'')+'</p>'+
      (total&&done&&!bank.submitted?'<button type="button" class="secondary" data-personal-submit>복습 답안 제출</button>':'')+
      (bank.warning?'<p class="micro">'+esc(bank.warning)+'</p>':'')+
      (!total||bank.warning?'<button type="button" class="text-action" data-personal-retry>다시 불러오기</button>':'');
  }
  async function open(){
    try{bank=await api('review-open',payload);if(host.isConnected)draw();}
    catch(e){if(host.isConnected)host.innerHTML='<h2>'+title+'</h2><p role="status">'+esc(e.message)+'</p><button type="button" class="text-action" data-personal-retry>복습 다시 불러오기</button>';}
  }
  function save(input){
    const i=Number(input.dataset.personal),value=input.value;
    bank.answers[i]=value.trim()||null;
    host.dataset.missing=String(bank.answers.filter(a=>!a).length);
    pending++;status('복습 답안 저장 중…');
    enqueue(async()=>{
      try{
        const saved=await api('review-answer',{...payload,index:i,answer:value});
        if(!--pending){bank.answers=saved.answers;status('복습 답안 저장됨');}
      }catch(e){
        pending--;
        if(host.isConnected){host.dataset.ready='false';await open();status('저장 실패 · '+e.message);}
      }
    });
  }
  host.addEventListener('change',event=>{if(event.target.matches('[data-personal]'))save(event.target);});
  host.addEventListener('click',event=>{
    if(event.target.closest('[data-personal-retry]')){open();return;}
    const button=event.target.closest('[data-personal-submit]');
    if(!button||button.disabled)return;
    if(bank.answers.some(a=>!a)&&!confirm('미응답 복습 문항은 오답으로 채점됩니다. 제출할까요?'))return;
    host.inert=true;
    enqueue(async()=>{
      try{bank=await api('review-submit',payload);if(host.isConnected)draw();}
      catch(e){status(e.message);}
      finally{host.inert=false;}
    });
  });
  open();
}
