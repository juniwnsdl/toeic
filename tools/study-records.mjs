import {notionWithRetry as request} from './notebook.mjs';
import {assert,digest,letters,sessionId} from './pack.mjs';

export const source=()=>process.env.NOTION_STUDY_DATA_SOURCE_ID;
const rich=value=>({rich_text:(String(value).match(/[\s\S]{1,900}/gu)||[]).map(content=>({text:{content}}))});
const read=prop=>prop.rich_text.map(t=>t.plain_text??t.text.content).join('');
const date=value=>({date:value?{start:new Date(value).toISOString()}:null});
const eq=(field,value)=>({property:field,rich_text:{equals:value}});
const key=(user,id,version,started)=>[user,id,version,started].join('/');
const reviewField='개인 복습';
const reviewSchemas=new Map();
async function ensureReviewField(fieldName=reviewField){
  const id=source();
  const cacheKey=id+fieldName;
  if(!reviewSchemas.has(cacheKey))reviewSchemas.set(cacheKey,(async()=>{
    const schema=await request('data_sources/'+id);
    const field=schema.properties[fieldName];
    if(field){assert(field.type==='rich_text',fieldName+' 속성은 텍스트여야 합니다.',409);return;}
    await request('data_sources/'+id,{properties:{[fieldName]:{rich_text:{}}}},'PATCH');
  })().catch(e=>{reviewSchemas.delete(cacheKey);throw e;}));
  await reviewSchemas.get(cacheKey);
}

export async function queryRows(user,filters=[]){
  const results=[];
  let cursor;
  do{
    const terms=[eq('학습자 ID',user),...filters];
    const page=await request('data_sources/'+source()+'/query',{filter:terms.length===1?terms[0]:{and:terms},page_size:100,...(cursor?{start_cursor:cursor}:{})});
    results.push(...page.results.filter(row=>!row.in_trash&&!row.archived&&row.parent?.data_source_id===source()&&read(row.properties['학습자 ID'])===user));
    cursor=page.has_more?page.next_cursor:null;
  }while(cursor);
  return results;
}
export function decode(row,user,s){
  const p=row.properties,id=sessionId(s),version=digest(s),attemptId=read(p['풀이 ID']);
  const started=Number(attemptId.split('/').at(-1));
  assert(attemptId===key(user,id,version,started)&&Number.isSafeInteger(started)&&started>0,'풀이 ID를 확인해 주세요.',409);
  const a={started,pageId:row.id,answers:JSON.parse(read(p['RC 답안'])),submitted:Date.parse(p['RC 제출 시각'].date?.start)||null,lastQuestion:p['RC 마지막 문항'].number};
  if(p['형광펜 표시']?.rich_text){
    const notes=JSON.parse(read(p['형광펜 표시'])||'{}');
    a.highlights=notes.marks||[];
    a.notebookSaved=notes.saved||[];
  }
  const review=p[reviewField]?.rich_text&&read(p[reviewField]);
  if(review)a.review=JSON.parse(review);
  if(a.submitted){
    const quiz=JSON.parse(read(p['단어 퀴즈 답안']));
    const words=new Map(s.words.map(w=>[w.id,w]));
    a.score=p['RC 점수'].number;
    a.quiz=quiz.map((x,i)=>{
      if(x.legacy)return x.legacy;
      const forward=i%2===0, correctId=s.newQuiz[i].wordId, optionIds=x.order;
      return {optionIds,correctId,forward,stem:words.get(correctId)[forward?'en':'ko'],
        options:optionIds.map(id=>words.get(id)[forward?'ko':'en']),answer:letters[optionIds.indexOf(correctId)]};
    });
    a.quizAnswers=quiz.map(x=>x.choice);
    a.quizSubmitted=Date.parse(p['단어 퀴즈 제출 시각'].date?.start)||null;
    if(a.quizSubmitted)a.quizScore=p['단어 퀴즈 점수'].number;
  }
  return a;
}
export async function syncAttempts(user,name,s,local){
  const id=sessionId(s),version=digest(s);
  const rows=await queryRows(user,[eq('회차 ID',id),eq('문제팩 버전',version)]);
  const byStart=new Map();
  for(const row of rows){
    const a=decode(row,user,s);
    assert(!byStart.has(a.started),'동일한 풀이 ID가 두 개 있습니다. 풀이 기록 DB를 확인해 주세요.',409);
    byStart.set(a.started,a);
  }
  for(const old of local?[...(local.previous||[]),local]:[]){
    const remote=byStart.get(old.started);
    if(remote){remote.notebookSaved??=old.notebookSaved;continue;}
    assert(!old.pageId,'이전에 연결한 풀이 행을 찾을 수 없습니다. Notion 기록을 확인해 주세요.',409);
    await writeAttempt(user,name,s,old);
    byStart.set(old.started,old);
  }
  const all=[...byStart.values()].sort((a,b)=>a.started-b.started);
  const current=all.pop();
  if(current)current.previous=all.map(({previous,...a})=>a);
  return current;
}
async function noteProperties(a){
  const value=rich(JSON.stringify({marks:a.highlights||[],saved:a.notebookSaved||[]}));
  assert(value.rich_text.length<=100,'이 회차의 형광펜 저장 공간이 가득 찼어요.',422);
  await ensureReviewField('형광펜 표시');
  return {'형광펜 표시':value};
}
export async function writeNotes(a){
  await request('pages/'+a.pageId,{properties:await noteProperties(a)},'PATCH');
}
export async function writeAttempt(user,name,s,a,reviewChanged=false){
  const id=sessionId(s),version=digest(s);
  const firstBlank=a.answers.indexOf(null);
  const props={
    '기록명':{title:[{text:{content:name+' · '+id+' · '+new Date(a.started).toISOString()}}]},
    '학습자 ID':rich(user),'회차 ID':rich(id),'문제팩 버전':rich(version),'풀이 ID':rich(key(user,id,version,a.started)),
    'RC 답안':rich(JSON.stringify(a.answers)),'RC 상태':{select:{name:a.submitted?'제출 완료':'풀이 중'}},
    'RC 마지막 문항':{number:a.lastQuestion??s.rc[firstBlank<0?s.rc.length-1:firstBlank].no},'RC 점수':{number:a.score??null},'RC 제출 시각':date(a.submitted),
    '단어 퀴즈 답안':rich(JSON.stringify((a.quiz||[]).map((q,i)=>({...(q.optionIds?{order:q.optionIds}:{legacy:q}),choice:a.quizAnswers[i]})))),
    '단어 퀴즈 상태':{select:{name:a.quizSubmitted?'제출 완료':a.quizAnswers?.some(Boolean)?'풀이 중':'시작 전'}},
    '단어 퀴즈 점수':{number:a.quizScore??null},'단어 퀴즈 제출 시각':date(a.quizSubmitted)
  };
  if(!a.pageId&&a.highlights?.length){
    Object.assign(props,await noteProperties(a));
  }
  if(a.review&&(reviewChanged||!a.pageId)){
    await ensureReviewField();
    props[reviewField]=rich(JSON.stringify(a.review));
    assert(props[reviewField].rich_text.length<=100,'복습 자료가 너무 길어 저장할 수 없습니다.',422);
  }
  const page=a.pageId?await request('pages/'+a.pageId,{properties:props},'PATCH'):await request('pages',{parent:{type:'data_source_id',data_source_id:source()},properties:props});
  a.pageId=page.id;
}
export async function weekProgress(user,sessions){
  const ids=sessions.map(sessionId);
  if(!ids.length)return {};
  const rows=await queryRows(user,[{or:ids.map(id=>eq('회차 ID',id))}]);
  return Object.fromEntries(sessions.map(s=>{
    const id=sessionId(s),version=digest(s);
    const candidates=rows.filter(row=>read(row.properties['회차 ID'])===id&&read(row.properties['문제팩 버전'])===version);
    const latest=candidates.map(row=>decode(row,user,s)).sort((a,b)=>b.started-a.started)[0];
    return [id,latest];
  }));
}
