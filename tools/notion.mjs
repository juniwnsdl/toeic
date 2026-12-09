import {assert,ingest,isDate,maxBytes,parseText,readPack,validate,weekOf} from './pack.mjs';

export const sourceId=process.env.NOTION_WEEKLY_DATA_SOURCE_ID;
export async function publishedWeek(week,token,request=fetch){
  assert(sourceId,'서버에 주간 문제팩 데이터 소스 ID를 설정해 주세요.',503);
  const headers={Authorization:'Bearer '+token,'Notion-Version':'2025-09-03','Content-Type':'application/json'};
  const filter={and:[{property:'주 시작일',date:{equals:week}},{property:'배포 상태',select:{equals:'배포 완료'}}]};
  const result=await request('https://api.notion.com/v1/data_sources/'+encodeURIComponent(sourceId)+'/query',{method:'POST',headers,body:JSON.stringify({filter,page_size:2}),signal:AbortSignal.timeout(12000)});
  assert(result.ok,'Notion 조회 실패 ('+result.status+'). 서버 토큰과 데이터 소스 읽기 권한을 확인하세요.',502);
  const {results,has_more}=await result.json();
  assert(Array.isArray(results),'Notion 조회 응답 형식을 확인하세요.',502);
  if(!results.length)return {version:1,weekStart:week,sessions:[]};
  assert(results.length===1&&!has_more,'선택한 주에 배포 완료 행이 여러 개입니다.',409);
  const files=results[0].properties?.['문제팩 JSON']?.files;
  assert(files?.length===1 && files[0].type==='file' && /\.json$/i.test(files[0].name||'') && files[0].file?.url,'문제팩 JSON 속성에 업로드한 JSON 첨부 한 개가 필요합니다.');
  const address=new URL(files[0].file.url);
  assert(address.protocol==='https:'&&!address.username&&!address.password,'첨부 파일 URL 형식이 올바르지 않습니다.');
  const file=await request(address,{redirect:'error',signal:AbortSignal.timeout(20000)});
  assert(file.ok,'Notion 첨부 다운로드 실패 ('+file.status+'). 잠시 후 다시 불러오세요.',502);
  const chunks=[];let bytes=0;
  for await(const chunk of file.body){bytes+=chunk.length;assert(bytes<=maxBytes,'Notion 첨부 파일이 8MB를 초과했습니다.');chunks.push(chunk);}
  const pack=validate(parseText(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))));
  assert(pack.weekStart===week,'첨부 파일의 weekStart와 선택한 주가 다릅니다.');
  return pack;
}
const cached=new Map();
export async function loadWeek(week){
  assert(isDate(week)&&weekOf(week)===week,'선택한 주의 월요일 날짜가 필요합니다.');
  if(!process.env.NOTION_TOKEN)return readPack(week);
  const entry=cached.get(week);
  if(entry&&entry.until>Date.now())return entry.promise;
  const promise=publishedWeek(week,process.env.NOTION_TOKEN).then(pack=>{
    // The local pack archive needs a writable disk; hosted deployments read the published pack from Notion only.
    if(pack.sessions.length&&!process.env.VERCEL)ingest(pack,{published:true});
    return pack;
  }).catch(e=>{cached.delete(week);if(e.status)throw e;assert(false,'Notion 연결 또는 첨부 파일 읽기에 실패했습니다.',502);});
  cached.set(week,{until:Date.now()+60000,promise});return promise;
}
