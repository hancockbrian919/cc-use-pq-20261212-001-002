import {scenarioBy,deviceBy,deskBy,compatibility,offlineSpan} from '../devices/catalog.js';
import {observations} from './analysis.js';
import {mergeRuns} from './evidence.js';

export class Problem extends Error {
  constructor(status, code, message, details={}) {
    super(message);
    this.status=status;
    this.code=code;
    this.details=details;
  }
}

export function ensure(ok,status,code,message,details) {
  if (!ok) throw new Problem(status,code,message,details);
}

export function versionIs(group, revision) {
  ensure(Number.isSafeInteger(revision)&&group.revision===revision,409,'stale',
    '体验版次已变更，请重新读取。',{current:group.revision});
}

export function requireDesk(id) {
  const desk=deskBy(id);
  ensure(desk,404,'desk','找不到体验位');
  return desk;
}

export function requireScenario(id) {
  const scenario=scenarioBy(id);
  ensure(scenario,404,'scenario','找不到体验任务');
  return scenario;
}

export function requireUnit(id) {
  const device=deviceBy(id);
  ensure(device,404,'unit','找不到样机');
  return device;
}

export function requireHeld(trial) {
  ensure(trial.state==='held',409,'idle','先选定并领取样机');
  return trial;
}

function position(raw,limit) {
  return Number.isInteger(raw)&&raw>=0&&raw<=limit;
}

export function windowFor(scenario,input) {
  const {from,through}=input;
  ensure(position(from,scenario.range) && position(through,scenario.range)&&through>from,422,
    'window','采样范围须落在任务范围内，且结束晚于开始');
  return {from,through};
}

export function choose(trial, input, occupied) {
  const desk=requireDesk(trial.id);
  const scenario=requireScenario(input.scenario);
  const device=requireUnit(input.device);
  const fit=compatibility(desk,device,scenario,!occupied.has(device.id));
  ensure(fit.ready,409,'compatibility','无法领取这台样机',{reasons:fit.reasons});
  return {...trial,state:'held',scenario:scenario.id,device:device.id,
    window:{from:0,through:scenario.range},stints:[{device:device.id,from:0}]};
}

// Older rows and a fresh claim both present as one stint.
function stintsOf(trial) {
  return trial.stints?.length?trial.stints:[{device:trial.device,from:0}];
}

// What one stint may actually count. The opening unit was live until it was
// stopped and is credited for that whole stretch. A unit brought in later can
// only replay the offline slice it carries from takeover, so its reach stops
// early and the rest of the task is left for retry.
function coverageOf(stints, index, scenario, plan) {
  const stint=stints[index];
  const next=stints[index+1];
  const activeThrough=Math.min(next?next.from:plan.through,plan.through);
  const carry=index===0?scenario.range:offlineSpan(requireUnit(stint.device),scenario);
  return {from:stint.from,through:Math.max(stint.from,Math.min(activeThrough,stint.from+carry))};
}

// Per-stint observations in wear order, already bounded to the stretch the
// unit is allowed to contribute.
export function stintRuns(trial, scenario, plan=trial.window) {
  const stints=stintsOf(trial);
  return stints.map((stint,index)=>{
    const coverage=coverageOf(stints,index,scenario,plan);
    const device=requireUnit(stint.device);
    const observed=observations(scenario,device,coverage);
    return {device,coverage,included:observed.included,total:observed.total};
  });
}

// Combined evidence for previewing and signing. Only the continuous leading
// stretch counts; overlap is attributed to the earlier unit and counted once,
// and gaps or uncarried tails are returned as explicit retry segments.
export function evidence(trial, scenario, plan=trial.window) {
  return mergeRuns(scenario,stintRuns(trial,scenario,plan),{from:plan.from,through:plan.through});
}

export function attempt(trial,window) {
  requireHeld(trial);
  const scenario=requireScenario(trial.scenario);
  if(stintsOf(trial).length>1) return evidence(trial,scenario,windowFor(scenario,window));
  return observations(scenario,requireUnit(trial.device),windowFor(scenario,window));
}

export function adjust(trial,input) {
  requireHeld(trial);
  return {...trial,window:windowFor(requireScenario(trial.scenario),input)};
}

// Only what a room needs to draw the handover: where credit currently ends and
// which stretch still needs a retry. A trial with a single live unit has not
// committed any stretch yet, so it offers the whole range for a swap. Evidence
// itself stays behind the sample endpoint, so opening a swap never downloads a
// candidate's trial material.
export function handover(trial) {
  requireHeld(trial);
  const scenario=requireScenario(trial.scenario);
  const stints=stintsOf(trial);
  if(stints.length===1) {
    return {creditedThrough:trial.window.from,retry:[],
      remaining:Math.max(0,trial.window.through-trial.window.from)};
  }
  const summary=evidence(trial,scenario);
  return {
    creditedThrough:summary.creditedThrough,
    retry:summary.retry,
    remaining:Math.max(0,trial.window.through-summary.creditedThrough),
  };
}
// Hand the trial over at a known point. The outgoing unit keeps only what it
// actually carried; the incoming unit starts exactly at the handover and may
// only continue as far as its offline copy reaches. An unsuitable or already
// borrowed candidate is rejected without touching the existing arrangement.
export function swap(trial, input, occupied) {
  requireHeld(trial);
  const desk=requireDesk(trial.id);
  const scenario=requireScenario(trial.scenario);
  const device=requireUnit(input.device);
  ensure(device.id!==trial.device,409,'same_unit','这已经是当前样机');
  const fit=compatibility(desk,device,scenario,!occupied.has(device.id));
  ensure(fit.ready,409,'compatibility','无法换领这台样机',{reasons:fit.reasons});
  const stints=stintsOf(trial);
  const elapsed=stints.at(-1).from;
  ensure(position(input.through,scenario.range)&&input.through>=elapsed&&
    input.through<=trial.window.through,422,'elapsed',
    '换领时点须不早于当前样机接手，并落在已保存的采样范围内',
    {from:elapsed,through:trial.window.through});
  return {...trial,device:device.id,
    stints:[...stints,{device:device.id,from:input.through}]};
}
