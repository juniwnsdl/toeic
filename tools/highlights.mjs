import {assert} from './pack.mjs';

export function locate(session,field){
  const [kind,i,j]=String(field).split(':');
  const q=session.rc[i];
  if(kind==='p'){
    const p=session.passages[i];
    if(p)return {text:p.en.replace(/\r\n?/g,'\n'),source:session.rc.filter(v=>v.passageIds.includes(p.id)).map(v=>v.no).join(', ')+'번 지문'};
  }
  if(kind==='q'&&q)return {text:q.stemEn.replace(/\r\n?/g,'\n'),source:q.no+'번 문제'};
  if(kind==='o'&&q?.options[j])return {text:q.options[j].en.replace(/\r\n?/g,'\n'),source:q.no+'번 보기 '+'ABCD'[j]};
  assert(false,'표시할 문장을 찾을 수 없어요.',400);
}
export function editHighlight(session,attempt,b){
  assert(Number.isSafeInteger(b.key)&&b.key>0,'표시 번호를 확인하세요.',400);
  const marks=attempt.highlights??=[];
  const index=marks.findIndex(m=>m.key===b.key);
  if(b.action==='remove'){if(index>=0)marks.splice(index,1);return;}
  assert(b.action==='add'&&/^(?:[pq]:\d+|o:\d+:[0-3])$/.test(b.field),'표시 위치를 확인하세요.',400);
  const {text,source}=locate(session,b.field);
  const {start,end}=b;
  assert(Number.isInteger(start)&&Number.isInteger(end)&&start>=0&&end<=text.length&&end>start&&end-start<=1800,'한 번에 1,800자까지 선택할 수 있어요.',400);
  const quote=text.slice(start,end);
  assert(quote.trim()&&quote===b.quote,'선택한 구절을 다시 확인하세요.',409);
  if(index>=0){const old=marks[index];assert(old.field===b.field&&old.start===start&&old.end===end,'표시 번호가 겹쳤어요. 다시 선택하세요.',409);return;}
  assert(!marks.some(m=>m.field===b.field&&m.start<end&&start<m.end),'이미 표시된 부분과 겹쳐요.',409);
  marks.push({key:b.key,field:b.field,start,end,quote,source});
}
