import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {chromium} from 'playwright-core';
import {experience} from '../desk/service.js';
import {http} from '../desk/http.js';
import {phases,stability,standard,trace,waterfall} from './trace.js';
import {walk} from './journey.js';
import {markdown} from './report.js';

const manifest=JSON.parse(await readFile('dist/manifest.json','utf8'));
const browser=await chromium.launch({args:['--no-sandbox','--disable-dev-shm-usage']});
const featureStages={
  room:'open',trial:'claim',samples:'sample',archive:'signature',comparison:'comparison',timeline:'timeline', 'unit-index':'inventory','unit-detail':'inspection',
};
const requests={
  '/api/room/north':['open',200],
  '/api/room/north/devices':['open',200],
  '/api/room/north/sample':['sample',200],
  '/api/room/north/swap':['swap',201],
  '/api/records':['signature',200],
  '/api/record/north-4':['signature',200],
  '/api/compare':['comparison',200],
  '/api/room/north/timeline':['timeline',200],
  '/api/units':['inventory',200],
  '/api/unit/iris-east':['inspection',200],
};

function phasesAreCorrect(variant,rows) {
  assert.deepEqual(rows.filter(row=>row.phase==='entry'&&row.path.startsWith('/api/')).map(row=>row.path),['/api/rooms']);
  for(const [path,[phase,status]] of Object.entries(requests)) {
    const first=rows.find(row=>row.path===path);
    assert.equal(first?.phase,phase,path);
    assert.equal(first?.status,status,path);
  }
  if(variant==='split') {
    for(const [feature,phase] of Object.entries(featureStages)) {
      const file=manifest.split.find(item=>item.sources.includes('screen/'+feature+'.js'));
      assert.ok(file?.url.startsWith('chunks/'),feature);
      assert.equal(rows.find(row=>row.path==='/'+file.url)?.phase,phase,feature);
    }
  }
}

// Added business traffic between opening a swap and the trial becoming
// continuable. Measured per handover, with a candidate's actual trial material
// never fetched.
function swapBudget(rows) {
  const cases={};
  for (const phase of ['swap','partial-swap']) {
    const traffic=rows.filter(row=>row.phase===phase);
    const wire=traffic.filter(row=>row.category!=='script')
      .reduce((sum,row)=>sum+row.wire,0);
    assert.equal(traffic.some(row=>row.category==='sample'),false,'换领不得预取候选采样');
    assert.equal(traffic.some(row=>row.category==='record'),false,'换领不得预取候选签发');
    assert.ok(wire<=8000,'换领 '+phase+' 新增业务数据 '+wire+' 字节');
    cases[phase]={wire,requests:traffic.length,failed:traffic.filter(row=>row.error).length};
  }
  return cases;
}

async function visit(variant) {
  let tick=0;
  const model=experience(':memory:',()=>new Date(Date.UTC(2026,11,12,9,0,tick++)));
  const server=http(model,resolve('dist',variant));
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  const context=await browser.newContext({viewport:standard.viewport,isMobile:true,hasTouch:true,acceptDownloads:true});
  try {
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const page=await context.newPage();
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    const lab=await trace(context,page,origin);
    const result=await walk(page,model,lab,origin);
    phasesAreCorrect(variant,result.requests);
    assert.deepEqual(errors,[]);
    for(const metrics of [result.initial,result.end]) assert.equal(metrics.display.viewport,metrics.display.content);
    const layout=stability(result.end.display.layout);
    assert.ok(layout<=.1,'累积布局偏移 '+layout);
    return {buckets:phases(result.requests),waterfall:waterfall(result.requests),layout,
      swap:swapBudget(result.requests),
      initial:result.initial,runtime:result.end.values,outcome:result.result};
  } finally {
    await context.close();
    await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    model.close();
  }
}
try {
  const single=await visit('single');
  const split=await visit('split');
  assert.deepEqual(split.outcome,single.outcome);
  assert.deepEqual(split.swap,single.swap);
  assert.equal(split.swap['partial-swap'].failed,1);
  assert.ok(split.swap.swap.wire<=8000&&split.swap['partial-swap'].wire<=8000);
  assert.ok(split.buckets.entry.script.wire<single.buckets.entry.script.wire*.7);
  const report={chromium:browser.version(),standard,single,split};
  const folder=resolve(process.env.BENCH_REPORT||'dist/report');
  await mkdir(folder,{recursive:true});
  await writeFile(resolve(folder,'traffic.json'),JSON.stringify(report,null,2)+'\n');
  await writeFile(resolve(folder,'comparison.md'),markdown(report));
  for(const [variant,value] of Object.entries({single,split})) {
    console.log(variant,JSON.stringify({startup:value.buckets.entry,phases:value.buckets,layout:value.layout,
      swap:value.swap,comparison:value.outcome.comparison.rates,records:value.outcome.records.length,
      requests:value.waterfall.length}));
  }
  console.log('分阶段流量、真实领用冲突、丢失回执、换领与重放、双记录对照均通过');
} finally {
  await browser.close();
}
