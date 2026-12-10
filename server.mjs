import {editHighlight} from './tools/highlights.mjs';
import {dailyVocabulary} from './tools/daily-vocabulary.mjs';
import {loadWeek} from './tools/notion.mjs';
import {firstWordPool,readNotebook,saveNotebook,updateWordStatus} from './tools/notebook.mjs';
import {source as studySource,syncAttempts,weekProgress,writeNotes,writeAttempt} from './tools/study-records.mjs';
import {newReview,selectReview,chooseReview,gradeReview,publicReview,markReviewIssues} from './tools/personal-review.mjs';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import {createHash, randomInt} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {root,dataRoot,recordKey,inbox,assert,maxBytes,letters,sessionId,sessionNumber,weeks,slots,readPack,ingest,inspection,parseText,readInput,releaseAt,isOpen,kstDate,weekOf,dayNumber,atomicJson,isDate,pm} from './tools/pack.mjs';

const local=path.join(dataRoot,'.local');
const profiles={
  first:{name:process.env.LEARNER_FIRST_NAME||'준이',start:'2026-11-11'},
  second:{name:process.env.LEARNER_SECOND_NAME||'어진',start:process.env.LEARNER_SECOND_START||'2026-11-11'}
};
const accounts=['first','second'];
const inboxState=new Map();
const studyLocks=new Map();
const siteUrl=process.env.TOEIC_SITE_URL||'';
const siteHosts=new Set([siteUrl,process.env.VERCEL_PROJECT_PRODUCTION_URL,process.env.VERCEL_URL].filter(Boolean)
  .map(value=>new URL(/^https?:\/\//.test(value)?value:'https://'+value).host));
async function lockStudy(id){
  const prior=studyLocks.get(id);
  let release;
  const next=new Promise(resolve=>{release=resolve;});
  studyLocks.set(id,next);
  await prior;
  return ()=>{release();if(studyLocks.get(id)===next)studyLocks.delete(id);};
}
const profileInfo=id=>({id,name:profiles[id].name,owner:id==='first'});
const recordFile=id=>path.join(local,id+'-study.json');
function legacyRecords(id){return fs.existsSync(recordFile(id)) ? JSON.parse(fs.readFileSync(recordFile(id),'utf8')) : {};}
// Notion holds the attempts once configured; the local file is only a pre-Notion cache.
function records(id){return id && !studySource() ? legacyRecords(id) : {};}
function saveRecords(id,data){
  if(studySource())return;
  fs.mkdirSync(local,{recursive:true});
  atomicJson(recordFile(id),data);
}
export async function migrateStudyRecords(){
  if(!studySource())return;
  const archives=path.join(dataRoot,'packs','revisions');
  const sessions=weeks().flatMap(w=>readPack(w).sessions);
  if(fs.existsSync(archives)){
    for(const file of fs.readdirSync(archives).filter(n=>/-[a-f0-9]{64}\.json$/.test(n))){
      sessions.push(...JSON.parse(fs.readFileSync(path.join(archives,file),'utf8')).sessions);
    }
  }
  const versions=new Map(sessions.map(s=>[recordKey(s),s]));
  for(const id of accounts){
    const release=await lockStudy(id);
    try{
      const data=legacyRecords(id);
      for(const [revision,a] of Object.entries(data)){
        if(a.pageId&&(a.previous||[]).every(old=>old.pageId))continue;
        const s=versions.get(revision);
        if(!s){console.warn('기존 풀이의 원본 회차를 찾을 수 없습니다:',revision);continue;}
        data[revision]=await syncAttempts(id,profiles[id].name,s,a);
        atomicJson(recordFile(id),data);
      }
    }finally{release();}
  }
}
const learnerCookie=/(?:^|;\s*)toeic_learner=(first|second)(?:;|$)/;
function learnerFrom(req){return (req.headers.cookie||'').match(learnerCookie)?.[1]||null;}
function setLearnerCookie(res,value,secure){
  const attributes=['toeic_learner='+value,'Path=/','HttpOnly','SameSite=Lax',value?'Max-Age=31536000':'Max-Age=0'];
  if(secure)attributes.push('Secure');
  res.setHeader('Set-Cookie',attributes.join('; '));
}
function sameHost(origin,authority){
  try{return new URL(origin).host===authority;}catch{return false;}
}
export function scanInbox() {
  for(const name of fs.readdirSync(inbox).filter(s=>s.toLowerCase().endsWith('.json')).sort()) {
    const file=path.join(inbox,name);
    let stamp;
    try {
      const stat=fs.lstatSync(file);
      if(!stat.isFile()) continue;
      stamp=stat.size+'-'+stat.mtimeMs;
      if(inboxState.get(name)?.stamp===stamp) continue;
      const report=ingest(readInput(file));
      inboxState.set(name,{stamp,name,ok:true,added:report.rows.filter(r=>r.state==='new').length,week:report.week});
    } catch(e){inboxState.set(name,{stamp:e.status===409 && e.message.includes('등록 중')?null:stamp,name,ok:false,error:e.message});}
  }
}
async function directory(week,id) {
  const now=Date.now(),current=kstDate(now),isCurrent=week===weekOf(current);
  const [data,wordPool]=await Promise.all([loadWeek(week),isCurrent&&id?firstWordPool():null]);
  const progress=records(id);
  const remote=id&&studySource()?await weekProgress(id,data.sessions):{};
  const sessions=slots(week).map(s=>{
    const key=sessionId(s), supplied=data.sessions.find(x=>sessionId(x)===key), attempt=remote[key]||(supplied&&progress[recordKey(supplied)]);
    const original=hasLocalPaper && !process.env.NOTION_TOKEN && !supplied && key==='2026-12-07-AM' && isOpen(s);
    const partCounts={};
    for(const question of supplied?.rc??[])partCounts[question.part]=(partCounts[question.part]||0)+1;
    return {...s,id:key,number:sessionNumber(s),partCounts,rc:supplied?.rc.length??(original?17:0),words:supplied?.words.length??0,quiz:supplied?.newQuiz.length??0,difficulty:supplied?.difficulty??(original?'중급+':null),
      originalUrl:original?'/TOEIC-Day27-RC.html':null,
      release:releaseAt(s),state:original?'source':!supplied?'missing':!isOpen(s)?'locked':attempt?.submitted?'done':attempt?'started':'open',
      score:attempt?.submitted?attempt.score:null};
  });
  const vocabulary=isCurrent?dailyVocabulary(data.sessions,wordPool,now):undefined;
  if(vocabulary&&!vocabulary.words.length){
    vocabulary.wordsMessage=!id?'학습자를 선택하면 오늘의 단어를 볼 수 있어요.':
      wordPool===null?'단어장을 불러오지 못했어요. 잠시 후 다시 확인해 주세요.':'오늘 표시할 단어가 없어요.';
  }
  return {week,today:current,pm,dailyVocabulary:vocabulary,packSource:process.env.NOTION_TOKEN?'notion':'local',availableWeeks:[...new Set([weekOf(current),...weeks()])].sort().reverse(),sessions,
    profiles:accounts.map(profileInfo),me:id?profileInfo(id):null,inbox:id==='first'?[...inboxState.values()].slice(-6).map(({stamp,...row})=>row):[]};
}
async function getSession(key) {
  assert(/^\d{4}-\d\d-\d\d-(AM|PM)$/.test(key||'') && isDate(key.slice(0,10)),'회차를 확인하세요.',404);
  const s=(await loadWeek(weekOf(key.slice(0,10)))).sessions.find(x=>sessionId(x)===key);
  assert(s,'아직 문제팩이 등록되지 않았습니다.',404);
  assert(isOpen(s),'공개 시각 이후에 풀 수 있습니다.',403);return s;
}
function pool(s) {
  const words=new Map(s.words.map(w=>[w.id,w]));
  return s.newQuiz.map((q,i)=>{
    const ids=[q.wordId,...q.distractorIds];
    for(let j=ids.length-1;j>0;j--){const k=randomInt(j+1);[ids[j],ids[k]]=[ids[k],ids[j]];}
    const forward=i%2===0;
    return {optionIds:ids,correctId:q.wordId,stem:words.get(q.wordId)[forward?'en':'ko'],options:ids.map(k=>words.get(k)[forward?'ko':'en']),answer:letters[ids.indexOf(q.wordId)],forward};
  });
}
function view(s,a,day) {
  const base={highlights:a.highlights||[],id:sessionId(s),number:sessionNumber(s),day,difficulty:s.difficulty,lastQuestion:a.lastQuestion,previousScores:(a.previous||[]).map(p=>p.score),started:a.started,submitted:a.submitted,answers:a.answers,
    passages:s.passages.map(p=>a.submitted?p:{id:p.id,en:p.en}),
    rc:s.rc.map(q=>a.submitted?q:{no:q.no,part:q.part,stemEn:q.stemEn,passageIds:q.passageIds,options:q.options.map(o=>({en:o.en}))})};
  if(a.submitted) Object.assign(base,{score:a.score,words:s.words,collocations:s.collocations,notebookSaved:a.notebookSaved||[],
    quiz:a.quiz.map(({answer,correctId,...q})=>a.quizSubmitted?{answer,...q}:q),quizAnswers:a.quizAnswers,quizSubmitted:a.quizSubmitted,quizScore:a.quizScore});
  return base;
}
async function body(req) {
  assert((req.headers['content-type']||'').split(';')[0]==='application/json','JSON 요청만 지원합니다.',415);
  let size=0;const chunks=[];
  for await (const b of req) {size+=b.length;assert(size<=maxBytes+65536,'8MB 이하의 파일을 선택하세요.',413);chunks.push(b);}
  const v=parseText(Buffer.concat(chunks).toString('utf8'));assert(v && typeof v==='object'&&!Array.isArray(v),'요청 형식이 올바르지 않습니다.');
  return v;
}
const publicFiles=new Map([['/',['index.html','text/html']],['/app.js',['app.js','text/javascript']],['/style.css',['style.css','text/css']]]);
publicFiles.set('/highlights.js',['highlights.js','text/javascript']);
publicFiles.set('/keep-going.svg',['keep-going.svg','image/svg+xml']);
publicFiles.set('/notebook.js',['notebook.js','text/javascript']);
publicFiles.set('/personal-review.js',['personal-review.js','text/javascript']);
const hasLocalPaper=fs.existsSync(path.join(root,'public','TOEIC-Day27-RC.html'));
if(hasLocalPaper)publicFiles.set('/TOEIC-Day27-RC.html',['TOEIC-Day27-RC.html','text/html']);
const port=Number(process.env.PORT||4317);
const hostFlag=process.argv.indexOf('--host');
const host=hostFlag>=0&&process.argv[hostFlag+1]?process.argv[hostFlag+1]:(process.env.HOST||'127.0.0.1');
export async function handleRequest(req,res) {
  let unlock;
  const fail=(status,message)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify({error:message}));};
  try {
    const authority=req.headers.host;
    const localPort=req.socket.localPort;
    const devPreview=hostFlag>=0&&/^(?:[a-z0-9-]+\.v0\.build|sb-[a-z0-9]+\.vercel\.run)(?::\d+)?$/.test(authority);
    assert(siteHosts.has(authority)||devPreview||['127.0.0.1:'+localPort,'localhost:'+localPort].includes(authority),'허용되지 않은 주소로 접속했습니다.',403);
    const secure=req.headers['x-forwarded-proto']==='https'||siteUrl.startsWith('https://');
    // Static assets are rewritten under /api/static/ on the hosted deployment.
    const url=new URL(req.url,'http://'+authority), route=url.pathname.replace(/^\/api\/static(?=\/|$)/,'')||'/';
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');
    if(secure)res.setHeader('Strict-Transport-Security','max-age=63072000');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'");
    if(req.method==='GET' && publicFiles.has(route)){
      const [f,type]=publicFiles.get(route);
      const bytes=fs.readFileSync(path.join(root,'public',f));
      if(route==='/TOEIC-Day27-RC.html'){
        const html=bytes.toString('utf8').replace(/\r\n?/g,'\n');
        const hash=code=>"'sha256-"+createHash('sha256').update(code).digest('base64')+"'";
        const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
        const css=html.match(/<style>([\s\S]*?)<\/style>/)[1];
        res.setHeader('Content-Security-Policy',"default-src 'none'; script-src "+hash(script)+"; style-src "+hash(css)+"; base-uri 'none'; form-action 'none'");
      }
      res.writeHead(200,{'Content-Type':type+'; charset=utf-8'});res.end(bytes);return;
    }
    if(req.method==='GET'&&route==='/favicon.ico'){res.writeHead(204);res.end();return;}
    const id=learnerFrom(req);
    let result;
    if(req.method==='GET'&&route==='/api/profiles'){
      result={profiles:accounts.map(profileInfo),me:id?profileInfo(id):null};
    }else if(req.method==='GET'&&route==='/api/notebook'){
      assert(id,'학습자를 선택하세요.',401);
      result=await readNotebook(id,url.searchParams);
    }else if(req.method==='GET'&&route==='/api/home'){
      result=await directory(url.searchParams.get('week') || weekOf(kstDate()),id);
    }else{
      assert(req.method==='POST' && route.startsWith('/api/'),'페이지를 찾을 수 없습니다.',404);
      const origin=req.headers.origin;
      assert(!origin || sameHost(origin,authority),'이 학습 화면에서 요청하세요.',403);
      const b=await body(req);
      if(route==='/api/learner'){
        assert(accounts.includes(b.id),'학습자를 선택하세요.');
        setLearnerCookie(res,b.id,secure);result={me:profileInfo(b.id)};
      }else if(route==='/api/learner-clear'){
        setLearnerCookie(res,'',secure);result={ok:true};
      }else{
        assert(id,'학습자를 선택하세요.',401);
        if(route==='/api/notebook-status'){
          assert(b.viewer===id,'학습자가 바뀌었습니다. 화면을 새로고침해 주세요.',409);
          result=await updateWordStatus(id,b.entry,b.status);
        }else if(route==='/api/notebook-save'){
          unlock=await lockStudy(id);
          assert(b.viewer===id,'학습자가 바뀌었습니다. 화면을 새로고침해 주세요.',409);
          const session=await getSession(b.id);
          const revision=recordKey(session);
          const attempt=studySource()?await syncAttempts(id,profiles[id].name,session,undefined):records(id)[revision];
          assert(attempt?.submitted && b.started===attempt.started,'이 회차의 채점 결과를 다시 열어 주세요.',409);
          const day=dayNumber(profiles[id].start,session.date);
          result=await saveNotebook(id,session,attempt,day,b.kind,b.index);
          // Another request may have saved an item or started a retake during the Notion call.
          const latest=records(id), current=latest[revision];
          const target=studySource()?attempt:current?.started===attempt.started?current:current?.previous?.find(a=>a.started===attempt.started);
          if(target){
            const entry=b.kind+'-'+b.index;
            const saved=target.notebookSaved||=[];
            if(!saved.includes(entry)){saved.push(entry);if(studySource())await writeNotes(target);else saveRecords(id,latest);}
          }
        }else if(['/api/inspect','/api/import'].includes(route)){
          assert(!process.env.NOTION_TOKEN,'Notion 연결 배포에서는 Notion 주간 데이터 소스에 배포 완료 문제팩을 등록하세요.',403);
          assert(id==='first','문제팩 등록은 첫 번째 학습자가 관리합니다.',403);
          if(route==='/api/inspect'){const {combined,...summary}=inspection(b.pack);result=summary;}
          else result=ingest(b.pack);
        }else{
          const personal=['/api/review-open','/api/review-answer','/api/review-submit'].includes(route);
          assert(personal||['/api/highlight','/api/open','/api/retake','/api/answer','/api/submit','/api/quiz-answer','/api/quiz-submit'].includes(route),'요청을 찾을 수 없습니다.',404);
          if(personal)assert(b.viewer===id&&Number.isSafeInteger(b.started)&&['rc','quiz'].includes(b.section),'학습자와 복습 영역을 다시 확인해 주세요.',409);
          const s=await getSession(b.id);
          const revision=recordKey(s);
          let selection;
          if(route==='/api/review-open'){
            const cached=records(id)[revision];
            if(cached?.started===b.started&&(b.section==='rc'||cached.submitted)&&!cached.review?.[b.section]&&!cached.previous?.some(old=>old.review?.[b.section])){
              // Reading a large notebook must leave this learner free to save regular answers.
              try{selection=await selectReview(id,b.section,s);}
              catch(error){selection={error};}
            }
          }
          unlock=await lockStudy(id);
          const data=records(id);
          const day=dayNumber(profiles[id].start,s.date);
          if(studySource())data[revision]=await syncAttempts(id,profiles[id].name,s,data[revision]);
          if(revision!==b.id && route!=='/api/open')assert(data[revision] && b.started===data[revision].started,'문제가 갱신되었습니다. 새로고침 후 다시 열어 주세요.',409);
          let a=data[revision] || {started:Date.now(),submitted:null,answers:Array(s.rc.length).fill(null)};
          if(b.started!==undefined || a.previous?.length && route!=='/api/open')assert(b.started===a.started,'다른 창에서 회차가 변경되었습니다. 새로고침하세요.',409);
          if(route==='/api/retake'){
            assert(a.submitted && b.started===a.started,'제출한 회차에서 다시 시작하세요.',409);
            const {previous=[],...finished}=a;
            a={started:Math.max(Date.now(),finished.started+1),submitted:null,answers:Array(s.rc.length).fill(null),previous:[...previous,finished]};
          }
          data[revision]=a;
          let reviewChanged=false;
          let persist=route!=='/api/open'||!a.pageId;
          if(route==='/api/highlight'){
            assert(b.viewer===id&&a.started===b.started,'학습자와 회차를 확인하세요.',409);
            assert(Array.isArray(b.changes)&&b.changes.length>0&&b.changes.length<=100,'표시할 항목을 확인하세요.');
            for(const change of b.changes)editHighlight(s,a,change);
          }else if(personal){
            assert(b.started===a.started&&(b.section==='rc'||a.submitted),'먼저 해당 회차를 열어 주세요.',409);
            let bank=a.review?.[b.section];
            if(route==='/api/review-open'){
              persist=false;
              if(!bank){
                const prior=a.previous?.findLast(old=>old.review?.[b.section]?.items.length)?.review[b.section];
                if(!prior&&selection?.error)throw selection.error;
                const {items,emptyReason}=prior??selection??await selectReview(id,b.section,s);
                bank=newReview(items);
                if(emptyReason)bank.emptyReason=emptyReason;
                if(items.length){
                  if(prior?.issued)bank.issued=true;
                  (a.review??={})[b.section]=bank;
                  persist=reviewChanged=true;
                }
              }
            }else{
              assert(bank?.items.length,'복습을 다시 열어 주세요.',409);
              if(route==='/api/review-answer')chooseReview(bank,b.index,b.answer);
              else{
                assert(b.section==='rc'?a.submitted:a.quizSubmitted,'기본 문제와 함께 복습을 제출해 주세요.',409);
                gradeReview(bank);
              }
              reviewChanged=true;
            }
            result=publicReview(bank);
          }else if(route==='/api/answer'||route==='/api/quiz-answer'){
            const quiz=route==='/api/quiz-answer';
            assert(quiz?!!a.submitted&&!a.quizSubmitted:!a.submitted,'이미 제출했거나 아직 시작할 수 없는 시험입니다.',409);
            const answers=quiz?a.quizAnswers:a.answers;
            assert(Number.isInteger(b.index) && b.index>=0 && b.index<answers.length && (quiz&&a.quiz[b.index].optionIds ? typeof b.wordId==='string' : typeof b.answer==='string' && /^[ABCD]$/.test(b.answer)),'문항 번호와 답안을 확인하세요.');
            if(quiz && a.quiz[b.index].optionIds){
              const pos=a.quiz[b.index].optionIds.indexOf(b.wordId);
              assert(pos>=0,'해당 문항의 단어 ID를 선택하세요.');
              answers[b.index]=letters[pos];
            }else answers[b.index]=b.answer;
            if(!quiz)a.lastQuestion=s.rc[answers.indexOf(null)<0?b.index:answers.indexOf(null)].no;
          }else if(route==='/api/submit' && !a.submitted) {
            if(a.review?.rc&&b.includeReview===true){gradeReview(a.review.rc);reviewChanged=true;}
            a.score=s.rc.filter((q,i)=>q.answer===a.answers[i]).length;
            a.submitted=Date.now();a.quiz=pool(s);a.quizAnswers=Array(a.quiz.length).fill(null);a.quizSubmitted=null;
          }else if(route==='/api/quiz-submit' && !a.quizSubmitted) {
            assert(a.submitted && a.quizAnswers.every(x=>x && letters.includes(x)),'모든 단어 퀴즈에 답한 후 제출하세요.');
            a.quizScore=a.quiz.filter((q,i)=>q.optionIds?q.optionIds[letters.indexOf(a.quizAnswers[i])]===q.correctId:q.answer===a.quizAnswers[i]).length;a.quizSubmitted=Date.now();
            if(a.review?.quiz&&b.includeReview===true){gradeReview(a.review.quiz);reviewChanged=true;}
          }
          if(studySource()&&persist){
            if(route==='/api/highlight'&&a.pageId)await writeNotes(a);
            else await writeAttempt(id,profiles[id].name,s,a,reviewChanged);
          }
          saveRecords(id,data);
          if(route==='/api/review-open'&&b.section==='rc'&&a.review?.rc&&!a.review.rc.issued){
            try{
              await markReviewIssues(id,s,a.review.rc);
              a.review.rc.issued=true;
              if(studySource())await writeAttempt(id,profiles[id].name,s,a,true);
              saveRecords(id,data);
            }catch(e){result.warning='오답노트 출제 횟수 반영 대기 · '+e.message;}
          }
          if(!personal)result=route==='/api/highlight'?{highlights:a.highlights}:view(s,a,day);
        }
      }
    }
    res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(result));
  }catch(e){fail(e.status||500,e.status?e.message:'파일을 처리할 수 없습니다. 잠시 후 다시 시도하세요.');if(!e.status)console.error(e.message);}
  finally{unlock?.();}
}
function openStudyHome(address){
  console.log('TOEIC 학습 홈 · '+address);
  if(process.platform==='win32' && process.env.TOEIC_OPEN_BROWSER==='1'){
    const viewer=spawn('rundll32.exe',['url.dll,FileProtocolHandler',address],{windowsHide:true,detached:true,stdio:'ignore'});
    viewer.on('error',()=>console.log('브라우저 주소창에 '+address+' 를 입력하세요.'));
    viewer.unref();
  }
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  scanInbox();
  const timer=setInterval(scanInbox,5000);
  timer.unref();
  const server=http.createServer(handleRequest);
  let triedFreePort=false;
  server.on('error',async e=>{
    if(e.code==='EADDRINUSE' && !triedFreePort){
      const address='http://127.0.0.1:'+port+'/';
      try{
        const response=await fetch(address,{redirect:'error',signal:AbortSignal.timeout(2500)});
        if(response.ok && (await response.text()).includes('<title>Keep going · TOEIC</title>')){
          clearInterval(timer);openStudyHome(address);return;
        }
      }catch{}
      if(host==='127.0.0.1'){
        triedFreePort=true;
        console.log('포트 '+port+'가 사용 중이어서 빈 포트에서 TOEIC 홈페이지를 엽니다.');
        server.listen(0,host);
        return;
      }
    }
    clearInterval(timer);
    console.error(e.message);
    process.exitCode=1;
  });
  server.once('listening',()=>{
    openStudyHome('http://127.0.0.1:'+server.address().port+'/');
    migrateStudyRecords().catch(e=>console.error('기존 풀이 동기화:',e.message));
  });
  server.listen(port,host);
}

export default handleRequest;
