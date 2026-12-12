import {compatibility,desks,scenarios,units} from './catalog.js';

export function unitOverview(work) {
  const occupied = new Map();
  const returned = new Map();
  for (const row of work) {
    if (row.state === 'held') occupied.set(row.device,row.id);
    for (const entry of row.history ?? []) {
      if (!entry.old || entry.device === entry.old) continue;
      const previous = returned.get(entry.old);
      if (!previous || entry.at >= previous.at) {
        returned.set(entry.old,{at:entry.at,desk:row.id,kind:entry.kind});
      }
    }
  }

  return units.map(unit => {
    const holder = desks.find(desk => desk.id === occupied.get(unit.id));
    const last = returned.get(unit.id);
    const lastUse = last ? {
      desk: last.desk,
      name: desks.find(desk => desk.id === last.desk)?.title ?? last.desk,
      at: last.at,
      reason: last.kind,
    } : null;
    const counters = {supported: 0, total: 0, available: 0};
    const stations = desks.map(desk => {
      const available = !holder || holder.id === desk.id;
      const choices = scenarios.filter(scene => desk.spaces.includes(scene.space));
      const checks = choices.map(scene => {
        const physical = compatibility(desk,unit,scene);
        counters.total++;
        if (physical.ready) counters.supported++;
        if (physical.ready && available) counters.available++;
        return {
          id: scene.id,
          title: scene.title,
          support: physical.ready,
          available: physical.ready && available,
          reasons: physical.reasons,
          chargeRequired: scene.charge,
        };
      });

      return {
        id: desk.id,
        name: desk.title,
        checks,
        fit: desk.fit,
      };
    });

    return {
      id: unit.id,
      title: unit.title,
      family: unit.family,
      serial: unit.serial,
      firmware: unit.firmware,
      charge: unit.charge,
      range: [unit.minFit,unit.maxFit],
      holder: holder ? {id:holder.id,name:holder.title} : null,
      lastUse,
      counters,
      stations,
    };
  });
}

const topRows = new Set(['all','ready','held','limited']);

export function deviceIndex(rows,filter) {
  if (!topRows.has(filter)) return null;
  const items = rows.filter(row => {
    if (filter === 'ready') return row.counters.available>0&&!row.holder;
    if (filter === 'limited') return row.counters.available===0;
    if (filter === 'held') return Boolean(row.holder);
    return true;
  });
  return items.map(({stations,range,...head}) => head);
}
