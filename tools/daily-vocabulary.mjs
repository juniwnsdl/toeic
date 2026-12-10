import {isOpen,kstDate} from './pack.mjs';

const sparePhrases=[
  ['in advance','미리'],['on behalf of','~을 대신하여'],['out of stock','재고가 떨어진'],
  ['at short notice','갑작스러운 통보로'],['keep track of','~을 계속 파악하다'],
  ['ahead of schedule','예정보다 일찍'],['in person','직접'],['at no extra charge','추가 비용 없이'],
  ['meet a deadline','마감 기한을 지키다'],['subject to change','변경될 수 있는']
];

export function dailyVocabulary(sessions,wordPool,now=Date.now()){
  const today=kstDate(now);
  const todays=sessions.filter(s=>s.date===today).sort((a,b)=>a.slot.localeCompare(b.slot));
  const session=todays.find(s=>isOpen(s,now));
  const normalize=text=>text.trim().normalize('NFKC').toLowerCase();
  const used=new Set();
  for(const s of todays){
    const quizAnswers=new Set(s.newQuiz.map(q=>q.wordId));
    for(const w of s.words)if(quizAnswers.has(w.id))used.add(normalize(w.en));
  }
  const day=Math.floor(Date.parse(today)/86400000);
  const unique=new Map();
  for(const {en,ko} of wordPool||[]){
    const term=normalize(en);
    if(used.has(term))continue;
    const prior=unique.get(term);
    if(!prior||ko<prior.ko||(ko===prior.ko&&en<prior.en))unique.set(term,{en,ko});
  }
  const terms=[...unique.keys()].sort();
  const words=[];
  for(let i=0;i<Math.min(4,terms.length);i++){
    const term=terms[(day*4+i)%terms.length];
    words.push(unique.get(term));
    used.add(term);
  }
  const phraseOffset=(day*2)%sparePhrases.length;
  const fallback=sparePhrases.slice(phraseOffset).concat(sparePhrases.slice(0,phraseOffset)).map(([en,ko])=>({en,ko}));
  const phrases=[];
  for(const {en,ko} of [...(session?.collocations||[]),...fallback]){
    const term=normalize(en);
    if(used.has(term))continue;
    used.add(term);
    phrases.push({en,ko});
    if(phrases.length===2)break;
  }
  return {words,phrases};
}
