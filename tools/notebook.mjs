import {locate} from './highlights.mjs';
import {assert,recordKey} from './pack.mjs';

const databases = {
  first: {words:process.env.NOTION_FIRST_WORDS_DATABASE_ID, mistakes:process.env.NOTION_FIRST_MISTAKES_DATABASE_ID},
  second: {words:process.env.NOTION_SECOND_WORDS_DATABASE_ID, mistakes:process.env.NOTION_SECOND_MISTAKES_DATABASE_ID}
};
const isUUID = value => typeof value==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const textOf = rich => (rich||[]).map(span=>span.plain_text||'').join('');
const textBlocks=new Set(['paragraph','heading_1','heading_2','heading_3','bulleted_list_item','numbered_list_item','to_do','toggle','quote','callout','code']);

export async function notion(path,body,method=body?'POST':'GET'){
  const token=process.env.NOTION_NOTEBOOK_TOKEN||process.env.NOTION_TOKEN;
  assert(token,'홈페이지 서버에 Notion 학습 기록 연결을 설정해 주세요.',503);
  let response;
  try{
    response=await fetch('https://api.notion.com/v1/'+path,{
      method,headers:{Authorization:'Bearer '+token,'Notion-Version':'2025-09-03','Content-Type':'application/json'},
      body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(12000)
    });
  }catch{assert(false,'Notion에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.',502);}
  if(method==='PATCH' && response.status===403)assert(false,'Notion 연결의 콘텐츠 업데이트 권한을 확인해 주세요.',403);
  if(path==='pages' && [403,404].includes(response.status))assert(false,'Notion에 저장할 수 없어요. 홈페이지 연결의 콘텐츠 삽입 권한과 해당 학습 DB의 연결을 확인해 주세요.',403);
  if(response.status===404||response.status===403)assert(false,'기록을 읽을 수 없습니다. Notion의 DB 읽기 권한을 확인해 주세요.',403);
  if(response.status===429)throw Object.assign(new Error('Notion 요청이 잠시 밀려 있습니다. 잠시 후 다시 불러와 주세요.'),{status:429,retryAfter:Number(response.headers.get('Retry-After')||1)});
  assert(response.ok,'Notion 학습 기록 '+(path==='pages'?'저장':'조회')+'에 실패했습니다 ('+response.status+').',502);
  return response.json();
}
function valueOf(p){
  if(!p)return '';
  switch(p.type){
    case 'title':case 'rich_text':return textOf(p[p.type]);
    case 'status':case 'select':return p[p.type]?.name||'';
    case 'multi_select':return p.multi_select.map(v=>v.name).join(', ');
    case 'number':return p.number==null?'':String(p.number);
    case 'date':return p.date?.start||'';
    case 'checkbox':return p.checkbox?'완료':'미완료';
    default:return '';
  }
}
function summary(row,fields){
  const p=row.properties;
  return {id:row.id,title:valueOf(p[fields.title]),meaning:valueOf(p['뜻']),example:valueOf(p['예문']),
    reviewCount:p['복습 출제 횟수']?.formula?.number??null,
    status:valueOf(p[fields.status]),day:valueOf(p.Day),date:valueOf(p['출제일'])};
}
const schemaCache=new Map();
async function schemaFor(database,kind,request=notion){
  assert(database,'이 사용자의 단어장 또는 오답노트 DB를 서버에 설정해 주세요.',503);
  const hit=schemaCache.get(database);
  if(hit&&hit.until>Date.now())return hit.value;
  const parent=await request('databases/'+database);
  const sources=parent.data_sources;
  assert(sources?.length===1&&isUUID(sources[0].id),'학습 DB의 데이터 원본을 확인해 주세요.',502);
  const id=sources[0].id;
  const source=await request('data_sources/'+id);
  const props=source.properties;
  const title=Object.keys(props).find(k=>props[k].type==='title');
  assert(title,'Notion DB의 제목 속성을 찾을 수 없습니다.',502);
  const status=kind==='words'?'암기 상태':'복습 상태', statusType=props[status]?.type;
  const statusOptions=props[status]?.[statusType]?.options?.map(v=>v.name)||[];
  const value={id,props,title,status,statusType,statusOptions};
  schemaCache.set(database,{value,until:Date.now()+60000});return value;
}
async function pageText(id,request=notion){
  const lines=[];let calls=0,partial=false;
  async function read(parent,depth){
    let cursor;
    do{
      if(calls>=10||lines.length>=200){partial=true;return;}
      calls++;
      const next=await request('blocks/'+parent+'/children?page_size=100'+(cursor?'&start_cursor='+encodeURIComponent(cursor):''));
      for(const block of next.results){
        if(lines.length>=200){partial=true;return;}
        if(block.in_trash||block.archived)continue;
        const type=block.type;
        if(textBlocks.has(type)){
          const text=textOf(block[type]?.rich_text);
          if(text)lines.push(text);
        }else if(type==='table_row'){
          const text=block.table_row.cells.map(textOf).join(' · ');
          if(text)lines.push(text);
        }else if(type!=='table'&&type!=='column'&&type!=='column_list'&&type!=='divider'){partial=true;continue;}
        if(block.has_children){
          if(depth<3)await read(block.id,depth+1);else partial=true;
        }
      }
      cursor=next.has_more?next.next_cursor:null;
    }while(cursor);
  }
  await read(id,0);return {lines,partial};
}
export async function readNotebook(user,params){
  assert(Object.hasOwn(databases,user),'학습자 로그인이 필요합니다.',401);
  const kind=params.get('kind')||'words';
  assert(Object.hasOwn(databases[user],kind),'기록 종류를 확인해 주세요.',400);
  const schema=await schemaFor(databases[user][kind],kind);
  const entry=params.get('entry');
  if(entry!==null){
    assert(isUUID(entry),'항목 주소를 확인해 주세요.',400);
    const page=await notion('pages/'+entry);
    assert(page.parent?.data_source_id===schema.id&&!page.archived&&!page.in_trash,'이 학습자의 기록에서 항목을 찾을 수 없습니다.',404);
    const visible=new Set([schema.title,schema.status,'뜻','예문','Day','출제일']);
    const extra=Object.entries(page.properties).filter(([label])=>!visible.has(label))
      .map(([label,v])=>({label,text:valueOf(v)})).filter(v=>v.text);
    return {viewer:user,extra,...await pageText(entry)};
  }
  const q=(params.get('q')||'').trim(), status=params.get('status')||'', cursor=params.get('cursor');
  assert(q.length<=120&&(!cursor||cursor.length<=2048),'검색어나 목록 위치를 확인해 주세요.',400);
  const filter=[];
  if(q){
    const columns=[schema.title,...(kind==='words'?['뜻','예문']:Object.keys(schema.props).filter(k=>schema.props[k].type==='rich_text').slice(0,12))];
    const terms=columns.filter(k=>['title','rich_text'].includes(schema.props[k]?.type))
      .map(k=>({property:k,[schema.props[k].type]:{contains:q}}));
    filter.push(terms.length===1?terms[0]:{or:terms});
  }
  if(status){
    assert(schema.statusOptions.includes(status)&&['select','status','multi_select'].includes(schema.statusType),'복습 상태를 다시 선택해 주세요.',400);
    filter.push({property:schema.status,[schema.statusType]:{[schema.statusType==='multi_select'?'contains':'equals']:status}});
  }
  const body={page_size:kind==='words'?60:30,sorts:[schema.props['출제일']?.type==='date'?{property:'출제일',direction:'descending'}:{timestamp:'created_time',direction:'descending'}]};
  if(filter.length)body.filter=filter.length===1?filter[0]:{and:filter};
  if(cursor)body.start_cursor=cursor;
  const result=await notion('data_sources/'+schema.id+'/query',body);
  return {viewer:user,rows:result.results.filter(p=>p.object==='page'&&!p.archived&&!p.in_trash&&p.parent?.data_source_id===schema.id).map(p=>summary(p,schema)),
    next:result.has_more?result.next_cursor:null,statuses:schema.statusOptions};
}

// Both learner profiles share only the daily word cards from the first wordbook.
async function loadFirstWordPool(){
  const words=[];
  const params=new URLSearchParams({kind:'words'});
  let cursor;
  do{
    if(cursor)params.set('cursor',cursor);
    const page=await readNotebook('first',params);
    for(const row of page.rows){
      const en=row.title.trim(),ko=row.meaning.trim();
      if(en&&ko)words.push({en,ko});
    }
    cursor=page.next;
  }while(cursor);
  return words;
}

let wordPoolCache;
export function firstWordPool(){
  if(wordPoolCache&&wordPoolCache.until>Date.now())return wordPoolCache.promise;
  const entry={until:Infinity};
  entry.promise=loadFirstWordPool().then(words=>{
    entry.until=Date.now()+15*60000;
    return words;
  }).catch(()=>{
    entry.until=Date.now()+60000;
    return null;
  });
  wordPoolCache=entry;
  return entry.promise;
}

export async function updateWordStatus(user,entry,status){
  assert(Object.hasOwn(databases,user),'학습자를 선택해 주세요.',401);
  assert(isUUID(entry),'단어 주소를 확인해 주세요.',400);
  const schema=await schemaFor(databases[user].words,'words');
  assert(['status','select'].includes(schema.statusType)&&schema.statusOptions.includes(status),'암기 상태를 다시 선택해 주세요.',400);
  const page=await notion('pages/'+entry);
  assert(page.parent?.data_source_id===schema.id&&!page.archived&&!page.in_trash,'내 단어장에서 항목을 찾을 수 없습니다.',404);
  const updated=await notion('pages/'+entry,{properties:{[schema.status]:{[schema.statusType]:{name:status}}}},'PATCH');
  return {viewer:user,status:valueOf(updated.properties[schema.status])};
}

function richText(text){
  // Notion limits each text run to 2000 UTF-16 code units.
  return (String(text).match(/.{1,950}/gsu)||[]).map(content=>({type:'text',text:{content}}));
}
function formattedNoteText(label,value){
  if(label!=='문제 원문'&&label!=='오답 이유')return richText(value);
  const parts=String(value).split(/^(정답 근거|오답 보기|지문 근거|풀이 팁|[A-D]\.|지문 ·)(?=\s|$)/gm);
  const runs=parts.flatMap((part,i)=>richText(part).map(run=>i%2?{...run,annotations:{bold:true}}:run));
  return runs.length<=100?runs:richText(value);
}
export async function notionWithRetry(...args){
  try{return await notion(...args);}
  catch(error){
    if(error.status!==429)throw error;
    await new Promise(resolve=>setTimeout(resolve,1000*Math.max(1,error.retryAfter||1)));
    return notion(...args);
  }
}
export async function reviewRows(user,kind,expressionsOnly=false){
  assert(Object.hasOwn(databases,user)&&['words','mistakes'].includes(kind),'학습 기록을 확인해 주세요.',403);
  const schema=await schemaFor(databases[user][kind],kind,notionWithRetry);
  const wanted=kind==='words'?'미암기':'복습 필요';
  assert(['select','status','multi_select'].includes(schema.statusType),'Notion의 '+schema.status+' 속성을 확인해 주세요.',409);
  const filter={property:schema.status,[schema.statusType]:{[schema.statusType==='multi_select'?'contains':'equals']:wanted}};
  if(expressionsOnly&&(!schema.props['기록 유형']||!schema.props['뜻']))return [];
  const queryFilter=expressionsOnly?{and:[filter,{property:'기록 유형',rich_text:{equals:'단어·숙어'}},{property:'뜻',rich_text:{is_not_empty:true}}]}:filter;
  const rows=[];
  let cursor;
  do{
    const page=await notionWithRetry('data_sources/'+schema.id+'/query',{filter:queryFilter,page_size:100,...(cursor?{start_cursor:cursor}:{})});
    for(const row of page.results){
      if(row.archived||row.in_trash||row.parent?.data_source_id!==schema.id)continue;
      const p=row.properties;
      rows.push({...summary(row,schema),entryType:valueOf(p['기록 유형']),raw:valueOf(p['문제 원문']),key:valueOf(p['정답']),why:valueOf(p['오답 이유']),
        formula:valueOf(p['문법 공식']),extraExample:valueOf(p['추가 예문']),count:p['복습 출제 횟수']?.formula?.number??0});
    }
    cursor=page.has_more?page.next_cursor:null;
  }while(cursor);
  return rows;
}
export async function reviewBody(id){
  return (await pageText(id,notionWithRetry)).lines.join('\n');
}
export async function recordReviewIssue(user,itemId,key){
  const schema=await schemaFor(databases[user].mistakes,'mistakes',notionWithRetry);
  const field='복습 출제 이력';
  assert(schema.props[field]?.type==='rich_text','오답노트의 복습 출제 이력 속성을 확인해 주세요.',409);
  const page=await notionWithRetry('pages/'+itemId);
  assert(page.parent?.data_source_id===schema.id&&!page.archived&&!page.in_trash,'원본 오답을 찾을 수 없습니다.',404);
  const entries=valueOf(page.properties[field]).split(/\r?\n/).filter(Boolean);
  if(entries.includes(key))return;
  const runs=richText([...entries,key].join('\n'));
  assert(runs.length<=100,'오답 출제 이력을 저장할 공간이 부족합니다.',422);
  await notionWithRetry('pages/'+itemId,{properties:{[field]:{rich_text:runs}}},'PATCH');
}
function studyNote(session,attempt,kind,index){
  assert(Number.isInteger(index)&&index>=0,'저장할 항목을 선택해 주세요.',400);
  if(kind==='highlight'){
    const mark=attempt.highlights?.find(m=>m.key===index);
    assert(mark,'형광펜 표시를 다시 확인하세요.',409);
    const {text,source}=locate(session,mark.field);
    const sentences=[...new Intl.Segmenter('en',{granularity:'sentence'}).segment(text)];
    const example=sentences.filter(v=>v.index<mark.end&&v.index+v.segment.length>mark.start).map(v=>v.segment).join('').trim();
    return {db:'mistakes',title:mark.quote,highlight:true,fields:{'기록 유형':'단어·숙어','문제 원문':example,
      '출처 위치':recordKey(session)+' · '+source+' · '+mark.field+' · '+mark.start+'–'+mark.end}};
  }
  if(kind==='word'||kind==='expression'){
    const word=(kind==='word'?session.words:session.collocations)[index];
    assert(word,'단어 또는 표현을 찾을 수 없습니다.',404);
    return {db:'words',title:word.en,meaning:word.ko,example:word.exampleEn};
  }
  assert(kind==='mistake','저장할 항목 종류를 확인해 주세요.',400);
  const q=session.rc[index];
  assert(q,'문항을 찾을 수 없습니다.',404);
  const chosen=attempt.answers[index];
  assert(chosen!==q.answer,'틀린 문항만 오답노트에 저장할 수 있어요.',409);
  const question=[q.stemEn,q.stemKo,'',...q.options.map((o,i)=>'ABCD'[i]+'. '+o.en+' · '+o.ko)];
  const answerIndex='ABCD'.indexOf(q.answer);
  const wrongOptions=q.options.flatMap((o,i)=>i===answerIndex?[]:['ABCD'[i]+'. '+o.whyKo]);
  const explanation=['정답 근거\n'+q.options[answerIndex].whyKo,'오답 보기\n'+wrongOptions.join('\n')];
  if(q.evidence.length)explanation.push('지문 근거\n'+q.evidence.map(e=>e.quoteEn+'\n'+e.quoteKo).join('\n\n'));
  if(q.tipKo)explanation.push('풀이 팁\n'+q.tipKo);
  for(const id of q.passageIds){
    const p=session.passages.find(item=>item.id===id);
    if(p)question.push('','지문 · '+p.en+'\n'+p.ko);
  }
  return {db:'mistakes',title:session.date+' '+(session.slot==='AM'?'오전':'저녁')+' RC '+q.no+'번'+(recordKey(session).includes('@')?' · '+recordKey(session).split('@')[1].slice(0,10):''),
    fields:{'문제 원문':question.join('\n'),'선택 답':chosen||'미응답','정답':q.answer,'오답 이유':explanation.join('\n\n')}};
}
const saving=new Map();
export async function saveNotebook(user,session,attempt,day,kind,index){
  assert(Object.hasOwn(databases,user),'학습자 로그인이 필요합니다.',401);
  assert(attempt?.submitted,'RC를 제출한 후 저장할 수 있어요.',409);
  const note=studyNote(session,attempt,kind,index);
  const database=databases[user][note.db];
  const key=JSON.stringify([database,note.title,note.fields?.['출처 위치'],note.meaning]);
  if(saving.has(key))return saving.get(key);
  const pending=insertNote(database,note,session.date,day);
  saving.set(key,pending);
  try{return await pending;}finally{saving.delete(key);}
}
async function insertNote(database,note,date,day){
  let schema=await schemaFor(database,note.db);
  if(note.highlight){
    const missing={};
    for(const name of ['기록 유형','뜻','출처 위치']){
      if(!schema.props[name])missing[name]={rich_text:{}};
      else assert(schema.props[name].type==='rich_text',name+' 속성의 텍스트 유형을 확인하세요.',409);
    }
    if(Object.keys(missing).length){
      await notionWithRetry('data_sources/'+schema.id,{properties:missing},'PATCH');
      schemaCache.delete(database);
      schema=await schemaFor(database,note.db);
    }
  }
  const titleFilter={property:schema.title,title:{equals:note.title}};
  const hasMeaning=note.meaning&&schema.props['뜻']?.type==='rich_text';
  const filter=note.highlight?{and:[titleFilter,{property:'출처 위치',rich_text:{equals:note.fields['출처 위치']}}]}:hasMeaning?{and:[titleFilter,{property:'뜻',rich_text:{equals:note.meaning}}]}:titleFilter;
  const matches=await notion('data_sources/'+schema.id+'/query',{filter,page_size:1});
  if(matches.results.length)return {already:true};
  const properties={[schema.title]:{title:richText(note.title)}};
  for(const [label,value] of Object.entries(note.fields||{'뜻':note.meaning,'예문':note.example})){
    if(!value)continue;
    assert(schema.props[label]?.type==='rich_text','Notion 학습 DB에서 '+label+' 텍스트 속성을 확인해 주세요.',409);
    const runs=formattedNoteText(label,value);
    assert(runs.length<=100,'저장할 '+label+' 내용이 너무 깁니다.',422);
    properties[label]={rich_text:runs};
  }
  const initial=note.db==='words'?'미암기':'복습 필요';
  if(['status','select'].includes(schema.statusType)&&schema.statusOptions.includes(initial))properties[schema.status]={[schema.statusType]:{name:initial}};
  if(schema.props['출제일']?.type==='date')properties['출제일']={date:{start:date}};
  if(schema.props.Day?.type==='number')properties.Day={number:day};
  else if(schema.props.Day?.type==='rich_text')properties.Day={rich_text:richText(day)};
  const payload={parent:{type:'data_source_id',data_source_id:schema.id},properties};
  assert(Buffer.byteLength(JSON.stringify(payload))<500000,'항목이 Notion에 저장할 수 있는 크기를 초과합니다.',422);
  const created=await notion('pages',payload);
  assert(isUUID(created.id),'Notion 저장 결과를 확인할 수 없어요. 다시 시도해 주세요.',502);
  return {already:false};
}
