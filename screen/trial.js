import {get} from './api.js';
import {action,box,button,heading,interval,item,list,node,p} from './dom.js';

function span(rows) {
  return rows.length?rows.map(row=>row.from+'–'+row.through+' 秒').join('、'):'无';
}

export async function trial(host,work,events) {
  const detail=document.createElement('div');
  detail.setAttribute('aria-live','polite');
  const session=work.scenarios.find(row=>row.id===work.scenario);
  let local;
  const form=interval(work.window,undefined,()=>{
    local?.abort();
    detail.replaceChildren();
    sign.disabled=true;
  });
  const send=(kind,data={})=>events.dispatch(work.id,kind,{revision:work.revision,...data});
  const sign=button('签发体验记录',()=>send('sign'),{'data-sign':true});
  sign.disabled=true;
  async function inspect() {
    if(!form.valid()) return;
    local?.abort();
    local=new AbortController();
    const signal=AbortSignal.any([events.signal,local.signal]);
    detail.textContent='正在读取采样…';
    try {
      const {showSample}=await import('./samples.js');
      if(signal.aborted) return;
      const query=new URLSearchParams(form.input());
      const data=await get('room/'+work.id+'/sample?'+query,{signal});
      if(signal.aborted) return;
      showSample(detail,data);
      const {from,through}=data.window;
      sign.disabled=!data.sufficient||work.revision!==data.revision||
        from!==work.window.from||through!==work.window.through;
    } catch(error) {
      if(!signal.aborted) detail.textContent=error.message;
    }
  }
  const handover=await swapPanel(work,events);
  host.replaceChildren(heading(3,session.title,{'data-trial':true}),
    p('样机 '+work.device+' · 参考体验 '+session.minutes+' 分钟'),
    p('已计至 '+work.handover.creditedThrough+' 秒 · 待重试 '+span(work.handover.retry),
      {'data-handover':String(work.handover.creditedThrough)}),
    form.block,action(button('查看采样',inspect,{'data-sample':true}),
      button('保存区间',()=>{if(form.valid())void send('window',form.input());},{class:'secondary','data-window':true}),
      button('归还样机',()=>send('cancel'),{class:'secondary','data-cancel':true})),
    detail,action(sign),handover);
}

// Candidates are listed by the same compatibility rules as a first claim. The
// takeover point defaults to the credited end, and no candidate evidence is
// read before it has actually been worn.
async function swapPanel(work,events) {
  const panel=box(heading(3,'现场换领'));
  const elapsed=node('input',{type:'number',min:0,max:work.window.through,step:1,
    value:work.handover.creditedThrough,name:'elapsed','data-elapsed':true});
  const note=node('p',{class:'hint'},'换领时点（秒）');
  let devices;
  try {
    devices=await get('room/'+work.id+'/devices?'+new URLSearchParams({scenario:work.scenario}),
      {signal:events.signal});
  } catch(error) {
    panel.append(p(error.message,{class:'problem'}));
    return panel;
  }
  if(events.signal.aborted) return panel;
  const candidates=devices.filter(row=>row.id!==work.device);
  panel.append(node('label',{},note,elapsed),
    p('候选样机',{class:'hint'}),
    list(candidates.map(row=>item(
      heading(4,row.title),
      p(row.firmware+' 固件 · '+row.charge+'% 电量 · 离线可接 '+row.offlineSeconds+' 秒',{class:'hint'}),
      p(row.ready?'可换领':row.reasons.join('、'),{'data-swap-fit':row.id}),
      action(button('换领',()=>{
        if(!elapsed.checkValidity()) return;
        events.dispatch(work.id,'swap',{device:row.id,through:Number(elapsed.value),
          revision:work.revision});
      },{'data-swap':row.id,disabled:!row.ready})),
    ))));
  return panel;
}
