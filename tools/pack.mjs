import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const dataRoot = process.env.TOEIC_DATA_DIR || root;
export const maxBytes = 8 * 1024 * 1024;
export const letters = 'ABCD';
export const parts = ['P5','P6','P7S','P7M'];
const dayMs = 86400000;
export function assert(ok, message, status = 422) {
  if (!ok) throw Object.assign(new Error(message), {status});
}
const obj = x => x && typeof x === 'object' && !Array.isArray(x);
const nonempty = x => typeof x === 'string' && x.trim().length > 0;
const unique = list => new Set(list).size === list.length;
const norm = s => s.trim().toLowerCase().normalize('NFKC');
const sorted = x => Array.isArray(x) ? x.map(sorted) : obj(x) ?
  Object.fromEntries(Object.keys(x).sort().map(k => [k,sorted(x[k])])) : x;
const canonical = x => JSON.stringify(sorted(x));
export const sessionId = s => s.date + '-' + s.slot;
export function dayNumber(start, day) {
  return Math.round((Date.parse(day) - Date.parse(start)) / dayMs) + 1;
}
export function isDate(s) {
  return typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s;
}
export const kstDate = (now = Date.now()) => new Date(+now + 9*3600000).toISOString().slice(0,10);
export function weekOf(day) {
  const d = new Date(day);
  d.setUTCDate(d.getUTCDate() - (d.getUTCDay()+6)%7);
  return d.toISOString().slice(0,10);
}
export function slots(week) {
  return Array.from({length:7}, (_,i) => {
    const date = new Date(Date.parse(week) + i * dayMs).toISOString().slice(0,10);
    return (i === 1 || i === 3 ? ['AM','PM'] : ['AM']).map(slot => ({date,slot}));
  }).flat();
}
export function sessionNumber(session) {
  const firstWeek='2026-12-07', week=weekOf(session.date);
  if(week<firstWeek)return null;
  const schedule=slots(week);
  const position=schedule.findIndex(s=>sessionId(s)===sessionId(session));
  if(position<0)return null;
  return (Date.parse(week)-Date.parse(firstWeek))/(7*dayMs)*schedule.length+position+1;
}
export const pm = process.env.TOEIC_EVENING_TIME || '19:00';
assert(/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(pm),'저녁 회차 시각 형식은 HH:MM입니다.');
export const releaseAt = s => s.date + 'T' + (s.slot === 'AM' ? '09:30' : pm) + ':00+09:00';
export const isOpen = (s, now = Date.now()) => +now >= Date.parse(releaseAt(s));

export function validate(pack) {
  assert(obj(pack) && pack.version === 1,'주간팩의 version은 숫자 1이어야 합니다.');
  assert(isDate(pack.weekStart) && weekOf(pack.weekStart) === pack.weekStart,'weekStart에는 시작 월요일 날짜를 입력하세요.');
  assert(Array.isArray(pack.sessions) && pack.sessions.length >= 1 && pack.sessions.length <= 9,'한 파일에 완성 회차 1~9개가 필요합니다.');
  const allowed = slots(pack.weekStart).map(sessionId);
  const seenSessions = new Set(), allIds = new Set();
  for (const [i,s] of pack.sessions.entries()) {
    assert(obj(s),'회차 ' + (i+1) + '의 형식을 확인하세요.');
    const id = sessionId(s);
    const check = (ok, label) => assert(ok, id + ' · ' + label);
    const fields = (x, keys) => obj(x) && keys.every(k => nonempty(x[k]));
    check(allowed.includes(id),'해당 주의 월~일 오전 또는 화·목 저녁만 등록할 수 있습니다.');
    check(!seenSessions.has(id),'파일 안에 같은 회차가 두 번 있습니다.');
    seenSessions.add(id);
    check(nonempty(s.difficulty),'난이도가 필요합니다.');
    for (const key of ['passages','rc','words','collocations','newQuiz']) check(Array.isArray(s[key]),key + ' 배열이 필요합니다.');
    check(s.words.length===30 && s.collocations.length>=4 && s.collocations.length<=6 && s.newQuiz.length===15,'단어 30개, 표현 4~6개, 신규 퀴즈 15개가 필요합니다.');
    for (const [type,rows,keys] of [['지문',s.passages,['id','en','ko']],['단어',s.words,['id','en','ko','exampleEn']],['표현',s.collocations,['id','en','ko','exampleEn']]]) {
      for (const [n,item] of rows.entries()) {
        check(fields(item,keys),type + ' ' + (n+1) + '의 필수 문자열이 누락됐습니다.');
        check(!allIds.has(item.id),'중복 ID ' + item.id);
        allIds.add(item.id);
      }
    }
    check(unique(s.words.map(w=>norm(w.en))),'회차 안에 중복 영단어가 있습니다.');
    const doc = new Map(s.passages.map(p=>[p.id,p]));
    const word = new Map(s.words.map(w=>[w.id,w]));
    const stats = Object.fromEntries(parts.map(p=>[p,0]));
    const groups = new Map();
    for (const [n,q] of s.rc.entries()) {
      const qc = (ok,msg) => check(ok, 'RC ' + (n+1) + '번 · ' + msg);
      qc(fields(q,['part','stemEn','stemKo','answer','tipKo']) && q.no===n+1 && parts.includes(q.part),'번호·영문·번역·파트·풀이 팁을 확인하세요.');
      stats[q.part]++;
      qc(/^[A-D]$/.test(q.answer) && Array.isArray(q.options) && q.options.length===4 && q.options.every(o=>fields(o,['en','ko','whyKo'])) && unique(q.options.map(o=>norm(o.en))),'정답 A~D, 서로 다른 보기 4개와 번역·이유가 필요합니다.');
      qc(Array.isArray(q.passageIds) && q.passageIds.every(k=>doc.has(k)) && unique(q.passageIds),'지문 ID 참조를 확인하세요.');
      const k=q.passageIds.length;
      qc(q.part==='P5'?k===0:q.part==='P7M'?(k===2||k===3):k===1,'파트에 맞는 지문 수를 확인하세요.');
      if(q.part!=='P5') {
        const key=JSON.stringify(q.passageIds);
        qc(!groups.has(q.part)||groups.get(q.part)===key,'같은 파트는 하나의 지문 세트를 참조해야 합니다.');
        groups.set(q.part,key);
      }
      qc(Array.isArray(q.evidence) && (q.part==='P5'?q.evidence.length===0:q.evidence.length>0),'근거 목록을 확인하세요.');
      for(const e of q.evidence) qc(fields(e,['passageId','quoteEn','quoteKo']) && q.passageIds.includes(e.passageId) && doc.get(e.passageId).en.replace(/\s+/g,' ').includes(e.quoteEn.replace(/\s+/g,' ')),'영문 근거가 참조 지문에 있는지 확인하세요.');
    }
    check(stats.P5===5 && stats.P6===4 && stats.P7S>=2 && stats.P7S<=4 && stats.P7M===5,'파트별 문항 수는 5 / 4 / 2~4 / 5입니다.');
    check(s.rc.filter(q=>q.part==='P7M' && new Set(q.evidence.map(e=>e.passageId)).size>=2).length>=2,'복수 지문에는 문서 간 근거를 연결하는 문항이 두 개 이상 필요합니다.');
    for (const [n,q] of s.newQuiz.entries()) {
      check(obj(q) && Array.isArray(q.distractorIds) && q.distractorIds.length===3,'퀴즈 ' + (n+1) + '번 · 오답 ID가 3개 필요합니다.');
      const ids=[q.wordId, ...q.distractorIds];
      check(unique(ids) && ids.every(k=>word.has(k)) && unique(ids.map(k=>norm(word.get(k).ko))),'퀴즈 ' + (n+1) + '번 · 단어 참조 또는 중복 뜻을 확인하세요.');
    }
    check(unique(s.newQuiz.map(q=>q.wordId)),'퀴즈 정답 단어 15개는 서로 달라야 합니다.');
  }
  return pack;
}

const packs = path.join(dataRoot,'packs');
export const inbox = path.join(dataRoot,'inbox');
// Hosted deployments run from a read-only code folder and never write packs or the inbox.
if (!process.env.VERCEL) { fs.mkdirSync(packs,{recursive:true}); fs.mkdirSync(inbox,{recursive:true}); }
export function readPack(week) {
  assert(isDate(week) && weekOf(week) === week,'주 시작일이 올바르지 않습니다.');
  const f = path.join(packs,'toeic-week-' + week + '.json');
  return fs.existsSync(f) ? validate(JSON.parse(fs.readFileSync(f,'utf8'))) : {version:1,weekStart:week,sessions:[]};
}
export const weeks = () => (fs.existsSync(packs) ? fs.readdirSync(packs) : []).filter(n=>/^toeic-week-\d{4}-\d\d-\d\d\.json$/.test(n)).map(n=>n.slice(11,21)).sort().reverse();
export function parseText(text) {
  assert(typeof text === 'string' && Buffer.byteLength(text) <= maxBytes,'8MB 이하의 JSON 파일을 선택하세요.',413);
  try {return JSON.parse(text.replace(/^\uFEFF/,''));} catch {throw Object.assign(new Error('JSON 문법을 확인하세요. 출제 프롬프트 대신 완성된 .json 파일이 필요합니다.'),{status:422});}
}
export function inspection(pack, published=false) {
  validate(pack);
  const previous=readPack(pack.weekStart);
  const map=new Map(previous.sessions.map(s=>[sessionId(s),s]));
  const rows=pack.sessions.map(s=>{
    const old=map.get(sessionId(s));
    return {id:sessionId(s),rc:s.rc.length,words:s.words.length,quiz:s.newQuiz.length,state:!old?'new':canonical(old)===canonical(s)?'same':'conflict'};
  });
  const merged=new Map(map);
  for(const s of pack.sessions) if(!merged.has(sessionId(s))) merged.set(sessionId(s),s);
  const combined=published?pack:{version:1,weekStart:pack.weekStart,sessions:[...merged.values()].sort((a,b)=>sessionId(a).localeCompare(sessionId(b)))};
  validate(combined);
  return {week:pack.weekStart,rows,missing:slots(pack.weekStart).map(sessionId).filter(k=>!merged.has(k)),combined};
}
export function atomicJson(file, value) {
  const tmp=file+'.'+randomUUID()+'.tmp';
  try {fs.writeFileSync(tmp,JSON.stringify(value,null,2),'utf8');fs.renameSync(tmp,file);}
  finally {fs.rmSync(tmp,{force:true});}
}
const revisions=path.join(packs,'revisions');
export const digest=value=>createHash('sha256').update(canonical(value)).digest('hex');
const baselineFile=week=>path.join(revisions,week+'-baseline.json');
export function recordKey(session){
  const id=sessionId(session),file=baselineFile(weekOf(session.date));
  if(!fs.existsSync(file))return id;
  const baseline=JSON.parse(fs.readFileSync(file,'utf8'))[id];
  if(!baseline)return id;
  const hash=digest(session);
  return hash===baseline?id:id+'@'+hash;
}
function archivePublished(previous){
  fs.mkdirSync(revisions,{recursive:true});
  const file=baselineFile(previous.weekStart);
  const baseline=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{};
  for(const session of previous.sessions)baseline[sessionId(session)]??=digest(session);
  const snapshot=path.join(revisions,previous.weekStart+'-'+digest(previous)+'.json');
  if(!fs.existsSync(snapshot))atomicJson(snapshot,previous);
  atomicJson(file,baseline);
}
export function ingest(pack,{published=false}={}) {
  validate(pack);
  const dest=path.join(packs,'toeic-week-'+pack.weekStart+'.json');
  const lock=dest+'.lock';
  const claim=f=>fs.writeFileSync(f,String(process.pid),{flag:'wx'});
  let acquired=false;
  try {
    try {claim(lock); acquired=true;} catch(e) {
      if(e.code!=='EEXIST') throw e;
      // Reclaim an abandoned writer only when its process has exited.
      const repair=lock+'.repair';
      let repairing=false;
      try {
        claim(repair);repairing=true;
        if(fs.existsSync(lock) && fs.statSync(lock).mtimeMs<Date.now()-60000){
          const pid=Number(fs.readFileSync(lock,'utf8'));
          let dead=false;
          try {process.kill(pid,0);} catch(err) {dead=err.code==='ESRCH';}
          if(dead) fs.unlinkSync(lock);
        }
        claim(lock);acquired=true;
      } catch(err) {if(err.code!=='EEXIST' && err.code!=='ENOENT') throw err;}
      finally {if(repairing) fs.rmSync(repair,{force:true});}
      assert(acquired,'같은 주차를 다른 작업에서 등록 중입니다. 잠시 후 다시 시도하세요.',409);
    }
    const {combined,...report}=inspection(pack,published);
    if(published){
      const previous=readPack(pack.weekStart);
      if(canonical(previous)!==canonical(pack)){
        if(previous.sessions.length)archivePublished(previous);
        atomicJson(dest,pack);
      }
      return report;
    }
    const conflicts=report.rows.filter(r=>r.state==='conflict');
    assert(!conflicts.length,'기존 문제와 내용이 다른 회차가 있습니다. ' + conflicts.map(r=>r.id).join(', '),409);
    if(report.rows.some(r=>r.state==='new')) atomicJson(dest,combined);
    return report;
  } finally {if(acquired) fs.rmSync(lock,{force:true});}
}
export function readInput(file) {
  assert(fs.statSync(file).size<=maxBytes,'8MB 이하의 JSON 파일이 필요합니다.',413);
  return parseText(fs.readFileSync(file,'utf8'));
}
