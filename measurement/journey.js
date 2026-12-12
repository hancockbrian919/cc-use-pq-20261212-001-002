import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

export async function walk(page, model, lab, origin) {
  const find=selector=>page.locator(selector);
  const wait=selector=>find(selector).waitFor({state:'visible'});
  const click=selector=>find(selector).click();
  const phase=(name)=>lab.boundary(name);
  const desk=id=>click('[data-open="'+id+'"]');
  async function revision(id,current) {
    await wait('[data-room="'+id+'"][data-revision="'+current+'"]');
    assert.equal(model.work(id).revision,current);
  }
  async function preview(ok) {
    await click('[data-sample]');
    await wait('[data-evidence="'+ok+'"]');
  }

  await page.goto(origin);
  await wait('[data-open="north"]');
  await page.waitForLoadState('networkidle');
  const initial=await lab.metrics();
  phase('open');
  await desk('north');
  await wait('[data-fit="iris-east"]');
  assert.equal(await find('[data-device="iris-west"]').isDisabled(),true);
  assert.equal(await find('[data-device="cobble"]').isDisabled(),true);

  phase('claim');
  const endpoint=origin+'/api/room/north/choose';
  let calls=0;
  await page.route(endpoint,async route=>{
    if(calls++) return route.continue();
    const original=await route.fetch();
    assert.equal(original.status(),201);
    await route.abort('failed');
  });
  await click('[data-device="iris-east"]');
  await page.getByText('办理回执暂未收到。').waitFor();
  assert.equal(model.work('north').revision,1);
  await page.getByRole('button',{name:'重新确认'}).click();
  await wait('[data-trial]');
  await page.getByText('已取回原回执。').waitFor();
  await page.unroute(endpoint);
  assert.equal(model.timeline('north').length,1);

  phase('contention');
  await desk('south');
  await wait('[data-fit="iris-east"]');
  assert.ok((await find('[data-fit="iris-east"]').textContent()).includes('另一体验位'));
  assert.equal(await find('[data-device="iris-east"]').isDisabled(),true);
  await desk('north');
  await wait('[data-trial]');

  phase('sample');
  await find('[name="through"]').fill('5');
  await preview(false);
  assert.equal(await find('[data-sign]').isDisabled(),true);
  assert.equal(model.work('north').revision,1);
  await click('[data-window]');
  await revision('north',2);
  await preview(false);
  await find('[name="through"]').fill('24');
  await click('[data-window]');
  await revision('north',3);
  await preview(true);
  assert.equal(await find('[data-sign]').isEnabled(),true);
  phase('signature');
  await click('[data-sign]');
  await wait('[data-record="north-4"]');
  assert.equal(model.work('north').state,'idle');
  assert.equal(model.signed('north-4').summary.counts.valid,4);
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByText('下载体验记录').click()]);
  const slip=await readFile(await download.path(),'utf8');
  assert.ok(slip.includes('序列号 I-201'));

  phase('repeat');
  await desk('south');
  await wait('[data-fit="iris-east"]');
  assert.equal(await find('[data-device="iris-east"]').isEnabled(),true);
  await click('[data-device="sparrow"]');
  await revision('south',1);
  await preview(true);
  await click('[data-sign]');
  await wait('[data-record="south-2"]');
  phase('comparison');
  await click('[data-compare]');
  await wait('[data-outcome="left"]');
  const comparison=model.comparison('north-4','south-2');
  assert.equal(comparison.common,6);
  assert.equal(comparison.numberOfSharedSuccesses,3);
  assert.deepEqual(comparison.rates,{left:66.7,right:50});

  phase('timeline');
  await desk('north');
  await page.getByRole('button',{name:'办理流水'}).click();
  await wait('[data-timeline="north"]');
  assert.deepEqual(model.timeline('north').map(row=>row.kind),['choose','window','window','sign']);

  phase('inventory');
  await click('#inventory');
  await wait('[data-unit-detail="iris-east"]');
  await click('[data-filter="held"]');
  await page.getByText('这个状态没有样机。').waitFor();
  await click('[data-filter="ready"]');
  await wait('[data-unit-detail="iris-east"]');
  phase('inspection');
  await click('[data-unit-detail="iris-east"]');
  await wait('[data-unit="iris-east"]');
  assert.deepEqual(model.inspect('iris-east').counters,{supported:4,total:6,available:4});

  // Case 1: hand over only after the opening stretch has been credited.
  phase('claim-swap');
  await desk('north');
  await wait('[data-fit="iris-east"]');
  await click('[data-device="iris-east"]');
  await wait('[data-trial]');
  await wait('[data-swap="sparrow"]');
  await page.waitForLoadState('networkidle');
  phase('swap');
  assert.equal(await find('[data-swap="iris-west"]').isDisabled(),true);
  const beforeSwap=model.work('north');
  await find('[data-elapsed]').fill('12');
  await click('[data-swap="sparrow"]');
  await wait('[data-trial]');
  await page.getByText('样机 sparrow').waitFor();
  await wait('[data-handover="24"]');
  assert.equal(model.work('north').stints.length,2);
  assert.equal(model.inspect('iris-east').holder,null);
  // From opening the swap panel to the trial becoming continuable, the only
  // added business traffic is the handover refresh and the swap receipt.
  const swapTraffic=lab.rows().filter(row=>row.phase==='swap');
  assert.equal(swapTraffic.some(row=>row.category==='sample'),false);
  assert.equal(swapTraffic.some(row=>row.category==='record'),false);
  const swapWire=swapTraffic.reduce((sum,row)=>sum+row.wire,0);
  assert.ok(swapWire<=8000,'换领新增业务数据 '+swapWire+' 字节 '+JSON.stringify(swapTraffic));
  assert.ok(beforeSwap.revision<model.work('north').revision);

  phase('swap-sign');
  await click('[data-sample]');
  await wait('[data-evidence="true"]');
  await wait('[data-attribution="true"]');
  assert.ok((await find('[data-attribution]').textContent()).includes('0–12 秒'));
  await click('[data-sign]');
  await wait('[data-record]');
  const credited=model.records().at(-1).code;
  const creditedRecord=model.signed(credited);
  assert.deepEqual(creditedRecord.attempts.map(row=>[row.device,row.from,row.through]),
    [['iris-east',0,12],['sparrow',12,24]]);
  assert.equal(model.inspect('sparrow').holder,null);

  // Case 2: a swap only part-way in; the tail no unit carried must be retried.
  phase('claim-partial');
  await desk('south');
  await wait('[data-fit="iris-east"]');
  await click('[data-device="iris-east"]');
  await wait('[data-swap="sparrow"]');
  await find('[data-elapsed]').fill('8');
  const endpointSwap=origin+'/api/room/south/swap';
  let swapCalls=0;
  await page.route(endpointSwap,async route=>{
    if(swapCalls++) return route.continue();
    const original=await route.fetch();
    assert.equal(original.status(),201);
    await route.abort('failed');
  });
  phase('partial-swap');
  await click('[data-swap="sparrow"]');
  await page.getByText('办理回执暂未收到。').waitFor();
  assert.equal(model.work('south').revision,4);
  await page.getByRole('button',{name:'重新确认'}).click();
  await wait('[data-trial]');
  await page.getByText('已取回原回执。').waitFor();
  await wait('[data-handover="20"]');
  await page.unroute(endpointSwap);
  assert.equal(model.work('south').stints.length,2);
  assert.equal(model.timeline('south').length,4);
  await page.waitForLoadState('networkidle');
  phase('partial-retry');
  await click('[data-sample]');
  await wait('[data-evidence="false"]');
  await wait('[data-retry="true"]');
  assert.ok((await find('[data-retry]').textContent()).includes('20–24 秒'));
  assert.equal(await find('[data-sign]').isDisabled(),true);
  assert.equal(model.records().length,3);
  await wait('[name="through"]');
  await find('[name="through"]').fill('20');
  const beforeWindow=model.work('south').revision;
  await click('[data-window]');
  await revision('south',beforeWindow+1);
  await wait('[data-handover="20"]');
  await click('[data-sample]');
  await wait('[data-evidence="true"]');
  assert.equal(await find('[data-retry="true"]').count(),0);
  await click('[data-sign]');
  await wait('[data-record]');
  const partial=model.records().at(-1).code;
  const partialRecord=model.signed(partial);
  assert.deepEqual(partialRecord.attempts.map(row=>[row.device,row.from,row.through]),
    [['iris-east',0,8],['sparrow',8,20]]);
  assert.deepEqual(partialRecord.retry,[]);

  // The unit returned by the swap is free for the neighbouring desk, which can
  // see the actual state it came back in.
  phase('returned');
  await desk('north');
  await wait('[data-fit="iris-east"]');
  assert.equal(await find('[data-device="iris-east"]').isEnabled(),true);
  assert.ok((await find('[data-returned="iris-east"]').textContent()).includes('南桌体验位'));
  await click('[data-device="iris-east"]');
  await wait('[data-trial]');
  assert.equal(model.inspect('iris-east').holder.id,'north');
  await click('#inventory');
  await wait('[data-unit-detail="iris-east"]');
  await click('[data-unit-detail="iris-east"]');
  await wait('[data-last-use]');
  assert.ok((await find('[data-last-use]').textContent()).includes('换领退回'));
  assert.equal(model.work('south').state,'idle');
  assert.equal(model.inspect('iris-east').holder.id,'north');
  await page.waitForLoadState('networkidle');
  const end=await lab.metrics();
  return {
    initial,end,requests:lab.rows(),result:{
      records:model.records().map(row=>model.signed(row.code)),
      timeline:model.timeline('north'),rooms:model.rooms(),comparison,slip,
      credited,partial,
    },
  };
}
