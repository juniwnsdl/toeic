import {digest,assert,letters,sessionId,weekOf} from './pack.mjs';
import {reviewRows,reviewBody,recordReviewIssue} from './notebook.mjs';

const clean=v=>String(v??'').normalize('NFKC').replace(/\r\n?/g,'\n').trim();
const norm=v=>clean(v).toLowerCase().replace(/[’‘]/g,"'").replace(/\s+/g,' ');
const ranked=(rows,seed)=>rows.map(row=>({row,tie:digest([seed,row.id])}))
  .sort((a,b)=>(a.row.count||0)-(b.row.count||0)||a.tie.localeCompare(b.tie)).map(x=>x.row);
const hangul=/[ㄱ-ㅎㅏ-ㅣ가-힣]/;
const answerKey=/^\s*[\[(]?([A-D])(?:[\])\s.:·\-]|$)/i;

// Only the content above a legacy solution toggle belongs in the unanswered question.
const solutionStart=/^[ \t]*[^\p{L}\p{N}\n]*(?:(?:해석|정답|해설)(?:[ \t·/및,]+(?:해석|정답|해설))*[ \t]*보기|(?:문제|보기|선택지|A[~–-]D 보기)\s*(?:해석|번역)|내 답과 정답|정답 및 내 답|(?:내 답|선택 답|정답|풀이|오답 이유|해설)(?=[ \t]*[:·]|[ \t]*$))/imu;
const bodyAnswer=/(?:^|[\s/·])정답[ \t]*(?:[:·]\s*|\n\s*)[(\[]?([A-D])(?=[\s.)\]·:/-]|$)/im;

function parseMistake(row,material,key,details){
  if(!material||!key)return null;
  const boundary=material.search(solutionStart);
  const question=boundary<0?material:material.slice(0,boundary);
  const passages=[...question.matchAll(/(?:^|\n)지문\s*·\s*([\s\S]*?)(?=\n지문\s*·|$)/g)]
    .map(m=>m[1].split('\n').filter(line=>!hangul.test(line)).join('\n').trim()).filter(Boolean);
  const prompt=question.split(/(?:^|\n)\s*지문(?: 근거)?\s*[:·]/m)[0]
    .replace(/^\s*(?:문제(?: 원문)?|질문)\s*[:：·]\s*/,'');
  const marks=[...prompt.matchAll(/(?:^|\s)(?:\(([A-D])\)|([A-D])[.)])\s*/g)];
  const lines=prompt.slice(0,marks[0]?.index??prompt.length).split('\n').map(clean).filter(line=>line&&!hangul.test(line));
  const part=lines[0]?.match(/^Part\s+([567])\s*[·:–-]\s*Question\s+\d+\s*$/i);
  if(part)lines.shift();
  const separatePassage=part&&part[1]!=='5'&&lines.length>1&&!passages.length;
  const stem=separatePassage?lines.pop():lines.join('\n');
  if(separatePassage)passages.push(lines.join('\n'));
  if(!/[a-z]{2}/i.test(stem)||/(?:정답|해설|correct answer|answer key)\s*[:：·]/i.test(stem))return null;
  const explanation=[row.why||details,row.formula&&'핵심 공식\n'+row.formula,row.extraExample&&'추가 예문\n'+row.extraExample].filter(Boolean);
  const item={id:row.id,stem,passages,explanation:explanation.join('\n\n')};
  if(marks.length===4&&marks.map(m=>m[1]||m[2]).join('')==='ABCD'){
    const options=marks.map((m,i)=>prompt.slice(m.index+m[0].length,marks[i+1]?.index??prompt.length).split(/[·\n]/)[0].trim());
    if(options.some(v=>!v)||new Set(options.map(norm)).size!==4)return null;
    const letter=letters[options.findIndex(v=>norm(v)===norm(key))]||key.match(answerKey)?.[1]?.toUpperCase();
    if(!letter)return null;
    if(row.raw&&material===clean(row.raw)){
      const translation=prompt.slice(0,marks[0].index).split('\n').filter(line=>hangul.test(line)).join('\n');
      const meanings=marks.flatMap((m,i)=>{
        const line=prompt.slice(m.index+m[0].length,marks[i+1]?.index??prompt.length).split('\n')[0];
        const separator=line.indexOf(' · ');
        return separator<0?[]:[letters[i]+'. '+line.slice(separator+3)];
      });
      item.explanation=[...explanation,translation&&'문제 해석\n'+translation,meanings.length&&'보기 뜻\n'+meanings.join('\n')].filter(Boolean).join('\n\n');
    }
    return {...item,options,answer:letter};
  }
  if(!marks.length&&/_{2,}|-{3,}|\(\s*\)/.test(stem)&&!answerKey.test(key)&&/^[a-z][a-z '-]{0,99}$/i.test(key))
    return {...item,options:[],answer:key};
  return null;
}

export function mistakeItem(row,body=''){
  const raw=clean(row.raw),legacy=clean(body);
  const key=clean(row.key)||legacy.match(bodyAnswer)?.[1]?.toUpperCase();
  const boundary=legacy.search(solutionStart);
  const details=boundary<0?'':legacy.slice(boundary).replace(/^[^\n]*(?:다시 풀어본 후 펼치기|해설 보기)[^\n]*\n/i,'').trim();
  return parseMistake(row,raw,key,details)||parseMistake(row,legacy,key,details);
}

export function wordItems(rows,session,seed){
  const words=new Map(session.words.map(w=>[w.id,w]));
  const regular=new Map(session.newQuiz.map((q,i)=>[norm(words.get(q.wordId).en),i%2===0]));
  const selected=[],seen=new Set();
  const candidates=ranked(rows,seed).sort((a,b)=>Number(regular.has(norm(a.title)))-Number(regular.has(norm(b.title))));
  const pool=[...candidates.map(r=>({en:r.title,ko:r.meaning})),...session.words];
  for(const row of candidates){
    const en=clean(row.title),ko=clean(row.meaning);
    if(!en||!ko||seen.has(norm(en)))continue;
    const reverse=regular.get(norm(en))===true;
    const target=reverse?en:ko,options=[target],seenChoices=new Set([norm(target)]);
    const choices=ranked(pool.map(w=>({...w,id:w.en})),[seed,row.id]);
    for(const w of choices){
      const option=clean(reverse?w.en:w.ko);
      if(!option||norm(w.en)===norm(en)||norm(w.ko)===norm(ko)||seenChoices.has(norm(option)))continue;
      seenChoices.add(norm(option));options.push(option);
      if(options.length===4)break;
    }
    const item={id:row.id,explanation:[en+' · '+ko,row.example].filter(Boolean).join('\n')};
    if(options.length===4){
      const mixed=ranked(options.map(id=>({id})),[seed,row.id,'choices']).map(v=>v.id);
      selected.push({...item,stem:reverse?ko:en,options:mixed,answer:letters[mixed.indexOf(target)]});
    }else selected.push({...item,stem:ko,options:[],answer:en});
    seen.add(norm(en));
    if(selected.length===5)break;
  }
  return selected;
}

export async function selectReview(user,section,s){
  const seed=[user,sessionId(s),digest(s),section];
  if(section==='quiz'){
    const words=await reviewRows(user,'words');
    const expressions=await reviewRows(user,'mistakes',true);
    return {items:wordItems([...words,...expressions.map(r=>({...r,example:r.raw}))],s,seed)};
  }
  const rows=(await reviewRows(user,'mistakes')).filter(r=>r.entryType!=='단어·숙어');
  const selected=[],seen=new Set(s.rc.map(q=>norm(q.stemEn)+'|'+q.options.map(o=>norm(o.en)).join('|')));
  let unreadable=0;
  for(const row of ranked(rows,seed)){
    let item=mistakeItem(row);
    if(!item)item=mistakeItem(row,await reviewBody(row.id));
    if(!item){unreadable++;continue;}
    const fingerprint=norm(item.stem)+'|'+item.options.map(norm).join('|');
    if(seen.has(fingerprint))continue;
    selected.push(item);seen.add(fingerprint);
    if(selected.length===2)break;
  }
  if(selected.length)return {items:selected};
  const reason=!rows.length?'내 오답노트에 ‘복습 필요’로 표시된 오답이 없어요.':
    '‘복습 필요’ '+rows.length+'건을 확인했어요. '+[unreadable&&('문제 원문과 정답을 확인할 수 없는 오답 '+unreadable+'건'),(rows.length-unreadable)&&('이번 회차와 겹치는 오답 '+(rows.length-unreadable)+'건')].filter(Boolean).join(', ')+'입니다.';
  return {items:[],emptyReason:reason};
}
export function newReview(items){
  return {items,answers:Array(items.length).fill(null),submitted:null};
}
export function chooseReview(bank,index,value){
  assert(!bank.submitted,'이미 제출한 복습입니다.',409);
  const q=Number.isInteger(index)&&bank.items[index];
  assert(q&&typeof value==='string'&&(q.options.length?/^[ABCD]$/.test(value):value.length<=200),'복습 문항과 답안을 확인해 주세요.');
  bank.answers[index]=value.trim()||null;
}
export function gradeReview(bank){
  if(!bank?.items.length||bank.submitted)return;
  bank.score=bank.items.filter((q,i)=>norm(q.answer)===norm(bank.answers[i])).length;
  bank.submitted=Date.now();
}
export function publicReview(bank){
  return {items:bank.items.map(({stem,options,passages,answer,explanation})=>({stem,options,passages,
    ...(bank.submitted?{answer,explanation}:{})})),answers:bank.answers,submitted:bank.submitted,score:bank.score,
    ...(bank.emptyReason?{emptyReason:bank.emptyReason}:{})};
}
export async function markReviewIssues(user,s,bank){
  let failure;
  for(const item of bank.items){
    const key=[user,weekOf(s.date),'web-'+sessionId(s),item.id].join('/');
    try{await recordReviewIssue(user,item.id,key);}
    catch(error){failure??=error;}
  }
  if(failure)throw failure;
}
