import {loadWeek} from './tools/notion.mjs';
import {readNotebook,saveNotebook,updateWordStatus} from './tools/notebook.mjs';
import {source as studySource,syncAttempts,weekProgress,writeAttempt} from './tools/study-records.mjs';
import {newReview,selectReview,chooseReview,gradeReview,publicReview,markReviewIssues} from './tools/personal-review.mjs';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import {createHash, randomBytes, randomInt, scryptSync, timingSafeEqual} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {root,dataRoot,recordKey,inbox,assert,maxBytes,letters,sessionId,weeks,slots,readPack,ingest,inspection,parseText,readInput,releaseAt,isOpen,kstDate,weekOf,dayNumber,atomicJson,isDate,pm} from './tools/pack.mjs';

const local=path.join(dataRoot,'.local');
fs.mkdirSync(local,{recursive:true});
const profileFile=path.join(local,'learners.json');
const profiles=fs.existsSync(profileFile)?JSON.parse(fs.readFileSync(profileFile,'utf8')):{};
const tickets=new Map(), throttles=new Map(), inboxState=new Map();
const accounts=['first','second'];
const studyLocks=new Map();
async function lockStudy(id){
  const prior=studyLocks.get(id);
  let release;
  const next=new Promise(resolve=>{release=resolve;});
  studyLocks.set(id,next);
  await prior;
  return ()=>{release();if(studyLocks.get(id)===next)studyLocks.delete(id);};
}
const defaultName=id=>id==='first'?'학습자 1':'학습자 2';
function profileInfo(id) {return {id,name:profiles[id]?.name || defaultName(id),enrolled:!!profiles[id],owner:id==='first'};}
const recordFile=id=>path.join(local,id+'-study.json');
function records(id) {return id && fs.existsSync(recordFile(id)) ? JSON.parse(fs.readFileSync(recordFile(id),'utf8')) : {};}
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
      const data=records(id);
      for(const [revision,a] of Object.entries(data)){
        if(a.pageId&&(a.previous||[]).every(old=>old.pageId))continue;
        const s=versions.get(revision);
        if(!s){console.warn('기존 풀이의 원본 회차를 찾을 수 없습니다:',revision);continue;}
        data[revision]=await syncAttempts(id,profileInfo(id).name,s,a);
        atomicJson(recordFile(id),data);
      }
    }finally{release();}
  }
}
function access(req) {
  const key=(req.headers.cookie||'').match(/(?:^|;\s*)toeic_session=([a-f0-9]{64})(?:;|$)/)?.[1];
  const t=tickets.get(key);
  if(t && t.expires>Date.now()) return {key,id:t.id};
  if(t) tickets.delete(key);
  return {};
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
  const current=kstDate();
  const data=await loadWeek(week);
  const progress=records(id);
  const remote=id&&studySource()?await weekProgress(id,data.sessions):{};
  const sessions=slots(week).map(s=>{
    const key=sessionId(s), supplied=data.sessions.find(x=>sessionId(x)===key), attempt=remote[key]||(supplied&&progress[recordKey(supplied)]);
    const original=hasLocalPaper && !process.env.NOTION_TOKEN && !supplied && key==='2026-12-07-AM' && isOpen(s);
    return {...s,id:key,rc:supplied?.rc.length??(original?17:0),words:supplied?.words.length??0,quiz:supplied?.newQuiz.length??0,difficulty:supplied?.difficulty??(original?'중급+':null),
      originalUrl:original?'/TOEIC-Day27-RC.html':null,
      release:releaseAt(s),state:original?'source':!supplied?'missing':!isOpen(s)?'locked':attempt?.submitted?'done':attempt?'started':'open',
      score:attempt?.submitted?attempt.score:null};
  });
  return {week,today:current,pm,packSource:process.env.NOTION_TOKEN?'notion':'local',availableWeeks:[...new Set([weekOf(current),...weeks()])].sort().reverse(),sessions,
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
  const base={id:sessionId(s),day,difficulty:s.difficulty,lastQuestion:a.lastQuestion,previousScores:(a.previous||[]).map(p=>p.score),started:a.started,submitted:a.submitted,answers:a.answers,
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
publicFiles.set('/notebook.js',['notebook.js','text/javascript']);
publicFiles.set('/personal-review.js',['personal-review.js','text/javascript']);
const hasLocalPaper=fs.existsSync(path.join(root,'public','TOEIC-Day27-RC.html'));
if(hasLocalPaper)publicFiles.set('/TOEIC-Day27-RC.html',['TOEIC-Day27-RC.html','text/html']);
const port=Number(process.env.PORT||4317);
export async function handleRequest(req,res) {
  let unlock;
  const fail=(status,message)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify({error:message}));};
  try {
    const authority=req.headers.host;
    const localPort=req.socket.localPort;
    assert(['127.0.0.1:'+localPort,'localhost:'+localPort].includes(authority),'이 PC에서 접속하세요.',403);
    const url=new URL(req.url,'http://'+authority), route=url.pathname;
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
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
    let {id,key}=access(req);
    let result;
    if(req.method==='GET'&&route==='/api/profiles'){
      result={profiles:accounts.map(profileInfo),me:id?profileInfo(id):null};
    }else if(req.method==='GET'&&route==='/api/notebook'){
      assert(id,'학습자를 선택하고 PIN으로 입장하세요.',401);
      result=await readNotebook(id,url.searchParams);
    }else if(req.method==='GET'&&route==='/api/home'){
      result=await directory(url.searchParams.get('week') || weekOf(kstDate()),id);
    }else{
      assert(req.method==='POST' && route.startsWith('/api/'),'페이지를 찾을 수 없습니다.',404);
      const origin=req.headers.origin;
      assert(!origin || origin==='http://'+authority,'이 PC의 학습 화면에서 요청하세요.',403);
      const b=await body(req);
      if(route==='/api/login') {
        assert(accounts.includes(b.id) && typeof b.pin==='string' && /^\d{4,12}$/.test(b.pin),'숫자 4~12자리 PIN을 입력하세요.');
        const old=profiles[b.id], attempt=throttles.get(b.id);
        assert(!attempt || attempt.count<10 || Date.now()>attempt.until,'잠시 후 PIN을 다시 입력하세요.',429);
        if(!old) {
          assert(b.create===true && typeof b.name==='string' && b.name.trim().length>0 && b.name.trim().length<=24,'처음 사용하는 학습자의 이름과 PIN을 설정하세요.');
          const salt=randomBytes(16).toString('hex');
          const p={name:b.name.trim(),salt,hash:scryptSync(b.pin,salt,32).toString('hex'),start:b.id==='first'?'2026-11-11':kstDate()};
          atomicJson(profileFile,{...profiles,[b.id]:p});profiles[b.id]=p;
        }else if(!timingSafeEqual(scryptSync(b.pin,old.salt,32),Buffer.from(old.hash,'hex'))) {
          const active=attempt && Date.now()<attempt.until;
          throttles.set(b.id,{count:(active?attempt.count:0)+1,until:Date.now()+120000});
          assert(false,'PIN을 다시 확인하세요.',401);
        }
        throttles.delete(b.id);if(key) tickets.delete(key);key=randomBytes(32).toString('hex');tickets.set(key,{id:b.id,expires:Date.now()+7*86400000});
        res.setHeader('Set-Cookie','toeic_session='+key+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800');result={me:profileInfo(b.id)};
      }else if(route==='/api/logout'){
        tickets.delete(key);res.setHeader('Set-Cookie','toeic_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');result={ok:true};
      }else{
        assert(id,'학습자를 선택하고 PIN으로 입장하세요.',401);
        if(route==='/api/profile-name'){
          assert(id===b.viewer,'학습자가 바뀌었습니다. 다시 로그인해 주세요.',409);
          assert(typeof b.name==='string'&&b.name.trim().length>0&&b.name.trim().length<=24,'이름을 1~24자로 입력해 주세요.');
          const updated={...profiles[id],name:b.name.trim()};
          atomicJson(profileFile,{...profiles,[id]:updated});profiles[id]=updated;
          result={me:profileInfo(id)};
        }else if(route==='/api/notebook-status'){
          assert(b.viewer===id,'학습자가 바뀌었습니다. 화면을 새로고침해 주세요.',409);
          result=await updateWordStatus(id,b.entry,b.status);
        }else if(route==='/api/notebook-save'){
          unlock=await lockStudy(id);
          assert(b.viewer===id,'학습자가 바뀌었습니다. 화면을 새로고침해 주세요.',409);
          const session=await getSession(b.id);
          const revision=recordKey(session), attempt=records(id)[revision];
          assert(attempt?.submitted && b.started===attempt.started,'이 회차의 채점 결과를 다시 열어 주세요.',409);
          const day=dayNumber(profiles[id].start,session.date);
          result=await saveNotebook(id,session,attempt,day,b.kind,b.index);
          // Another request may have saved an item or started a retake during the Notion call.
          const latest=records(id), current=latest[revision];
          const target=current?.started===attempt.started?current:current?.previous?.find(a=>a.started===attempt.started);
          if(target){
            const entry=b.kind+'-'+b.index;
            const saved=target.notebookSaved||=[];
            if(!saved.includes(entry)){saved.push(entry);atomicJson(recordFile(id),latest);}
          }
        }else if(['/api/inspect','/api/import'].includes(route)){
          assert(id==='first','문제팩 등록은 첫 번째 학습자가 관리합니다.',403);
          if(route==='/api/inspect'){const {combined,...summary}=inspection(b.pack);result=summary;}
          else result=ingest(b.pack);
        }else{
          const personal=['/api/review-open','/api/review-answer','/api/review-submit'].includes(route);
          assert(personal||['/api/open','/api/retake','/api/answer','/api/submit','/api/quiz-answer','/api/quiz-submit'].includes(route),'요청을 찾을 수 없습니다.',404);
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
          if(personal){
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
          if(studySource()&&persist)await writeAttempt(id,profiles[id].name,s,a,reviewChanged);
          atomicJson(recordFile(id),data);
          if(route==='/api/review-open'&&b.section==='rc'&&a.review?.rc&&!a.review.rc.issued){
            try{
              await markReviewIssues(id,s,a.review.rc);
              a.review.rc.issued=true;
              if(studySource())await writeAttempt(id,profiles[id].name,s,a,true);
              atomicJson(recordFile(id),data);
            }catch(e){result.warning='오답노트 출제 횟수 반영 대기 · '+e.message;}
          }
          if(!personal)result=view(s,a,day);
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
  server.on('error',async e=>{
    clearInterval(timer);
    if(e.code==='EADDRINUSE'){
      const address='http://127.0.0.1:'+port+'/';
      try{
        const response=await fetch(address,{redirect:'error',signal:AbortSignal.timeout(2500)});
        if(response.ok && (await response.text()).includes('<title>Reading Desk · TOEIC RC</title>')){
          openStudyHome(address);return;
        }
      }catch{}
      console.error('포트 '+port+'가 사용 중이며 기존 TOEIC 홈페이지에 연결할 수 없습니다.');
    }else console.error(e.message);
    process.exitCode=1;
  });
  server.listen(port,'127.0.0.1',()=>{
    openStudyHome('http://127.0.0.1:'+server.address().port+'/');
    migrateStudyRecords().catch(e=>console.error('기존 풀이 동기화:',e.message));
  });
}
