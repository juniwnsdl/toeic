export function paintHighlights(root,marks){
  for(const field of root.querySelectorAll('[data-highlight-field]')){
    const text=field.textContent;
    let offset=0;
    const nodes=[];
    for(const mark of marks.filter(m=>m.field===field.dataset.highlightField).sort((a,b)=>a.start-b.start)){
      if(mark.start<offset||text.slice(mark.start,mark.end)!==mark.quote)continue;
      const ink=document.createElement('mark');
      ink.dataset.ink=mark.key;
      ink.textContent=mark.quote;
      nodes.push(text.slice(offset,mark.start),ink);
      offset=mark.end;
    }
    if(nodes.length||field.querySelector('mark'))field.replaceChildren(...nodes,text.slice(offset));
  }
}

export function setupHighlighter(root,onEdit){
  const tool=document.createElement('button');
  tool.type='button';
  tool.className='ink-tool';
  tool.hidden=true;
  document.body.append(tool);
  let pending;
  function show(action,rect){
    pending=action;
    tool.textContent=action.action==='add'?'형광펜':'형광펜 지우기';
    tool.hidden=false;
    tool.style.left=Math.max(8,Math.min(innerWidth-tool.offsetWidth-8,rect.left))+'px';
    tool.style.top=(rect.top>tool.offsetHeight+12?rect.top-tool.offsetHeight-6:Math.min(innerHeight-tool.offsetHeight-8,rect.bottom+6))+'px';
  }
  function field(node){return (node?.nodeType===1?node:node?.parentElement)?.closest('[data-highlight-field]');}
  function selection(){
    const sel=getSelection();
    if(!sel.rangeCount||sel.isCollapsed)return null;
    const range=sel.getRangeAt(0),el=field(range.startContainer);
    if(!el||!root.contains(el)||el!==field(range.endContainer))return null;
    const quote=range.toString();
    if(!quote.trim())return null;
    const prefix=range.cloneRange();
    prefix.selectNodeContents(el);
    prefix.setEnd(range.startContainer,range.startOffset);
    const start=prefix.toString().length;
    return {action:{action:'add',field:el.dataset.highlightField,start,end:start+quote.length,quote,key:Date.now()*1000+Math.floor(Math.random()*1000)},rect:range.getBoundingClientRect()};
  }
  document.addEventListener('selectionchange',()=>{
    const selected=selection();
    if(selected)show(selected.action,selected.rect);
    else if(pending?.action==='add'&&document.activeElement!==tool)tool.hidden=true;
  });
  root.addEventListener('click',event=>{
    const selected=selection();
    const mark=event.target.closest('mark[data-ink]');
    if(!selected&&!mark)return;
    if(!field(event.target))return;
    event.preventDefault();
    event.stopPropagation();
    if(selected)show(selected.action,selected.rect);
    else show({action:'remove',key:Number(mark.dataset.ink)},mark.getBoundingClientRect());
  },true);
  document.addEventListener('pointerdown',event=>{
    if(event.target!==tool)tool.hidden=true;
  });
  document.addEventListener('scroll',()=>{tool.hidden=true;},true);
  tool.addEventListener('pointerdown',event=>event.preventDefault());
  tool.addEventListener('click',()=>{
    const action=pending;
    tool.hidden=true;
    getSelection().removeAllRanges();
    if(action&&root.querySelector('[data-highlight-field]'))onEdit(action);
  });
}