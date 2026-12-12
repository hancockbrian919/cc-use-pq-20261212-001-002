import {aggregate,quotient} from './analysis.js';

// A stint is one continuous wearing of one unit, already bounded to the slice
// that unit could actually test. Credit walks stints in the order they were
// worn: each one starts where the previous ended, and any overlap stays with
// the earlier unit, so seconds tasted by two units only ever count once. A
// stint that starts after a gap stops the credit; the rest of the plan stays
// as explicit retry ranges rather than being passed by older evidence.
export function mergeRuns(scenario, stints, plan) {
  const credited=[];
  const seen=new Set();
  const included=[];
  let reached=plan.from;
  for (const stint of stints) {
    const start=Math.max(reached,stint.coverage.from);
    const end=Math.min(plan.through,stint.coverage.through);
    if(end<=start) {
      if(stint.coverage.from>reached) break;
      continue;
    }
    for (const row of stint.included) {
      if(row.second<start||row.second>=end||seen.has(row.id)) continue;
      seen.add(row.id);
      included.push({...row,device:stint.device.id});
    }
    credited.push({device:stint.device,from:start,through:end});
    reached=end;
  }
  included.sort((a,b)=>a.second-b.second);
  const outcome=aggregate(included);
  const retry=[];
  let at=plan.from;
  for (const run of credited) {
    if(run.from>at) retry.push({from:at,through:run.from});
    at=Math.max(at,run.through);
  }
  if(at<plan.through) retry.push({from:at,through:plan.through});
  const creditedThrough=Math.max(reached,plan.from);
  // Seconds inside the planned range that no unit carried stay as an explicit
  // retry list and block issuance; old evidence can never fast-pass them.
  return {
    window:{from:plan.from,through:plan.through},
    creditedThrough,
    complete:retry.length===0,
    attempts:credited.map(run=>({
      device:run.device.id,deviceName:run.device.title,serial:run.device.serial,
      firmware:run.device.firmware,from:run.from,through:run.through,
    })),
    retry,
    included,
    ...outcome,
    coverage:quotient(included.length,Math.max(0,...stints.map(run=>run.total??0))),
    sufficient:retry.length===0 && outcome.considered>=scenario.minSamples &&
      outcome.counts.valid>=Math.ceil(scenario.minSamples/2),
  };
}
