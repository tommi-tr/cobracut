'use strict';
const { cosine } = require('./faces');

const MERGE = 0.42;       // two groups are the same person
const KNOWN = 0.46;       // a group matches someone saved in the address book

/**
 * Groups the tracks of every shot into people (average linkage).
 * shots: [{id, analysis}] -> people: [{id, embs, thumb, tracks:[{shot, track}], ...}]
 */
function cluster(shots) {
  const items = [];
  for (const s of shots) s.analysis.tracks.forEach((t, i) => { if (t.weight > 0.12) items.push({ shot: s.id, track: i, ...t, emb: Float32Array.from(t.emb) }); });
  items.sort((a, b) => b.weight - a.weight);
  const overlap = (a, b) => a.shot === b.shot && a.t0 < b.t1 && b.t0 < a.t1; // seen together: cannot be one person
  const groups = [];
  const link = (g, it) => {
    let s = 0, w = 0;
    for (const m of g.items) { if (overlap(m, it) && cosine(m.emb, it.emb) < 0.6) return -1; const k = Math.sqrt(m.weight); s += cosine(m.emb, it.emb) * k; w += k; }
    return s / w;
  };
  for (const it of items) {
    let best = null, bs = MERGE;
    for (const g of groups) { const s = link(g, it); if (s > bs) { bs = s; best = g; } }
    if (best) best.items.push(it); else groups.push({ items: [it] });
  }
  // The greedy pass depends on order: join groups that ended up close to each other.
  for (let again = true; again;) {
    again = false;
    outer: for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) {
      let s = 0, n = 0, bad = false;
      for (const a of groups[i].items) for (const b of groups[j].items) { if (overlap(a, b)) bad = true; const k = Math.sqrt(a.weight * b.weight); s += cosine(a.emb, b.emb) * k; n += k; }
      if (!bad && s / n > MERGE) { groups[i].items.push(...groups[j].items); groups.splice(j, 1); again = true; break outer; }
    }
  }
  const people = groups.map((g) => {
    g.items.sort((a, b) => b.best - a.best);
    return { items: g.items, embs: g.items.slice(0, 12).map((i) => i.emb), thumb: g.items[0].thumb };
  });
  return people;
}

/** How much each person is the subject of each shot: size, position, focus and time on screen. */
function prominence(shots, people) {
  const owner = new Map();
  people.forEach((p, i) => p.items.forEach((it) => owner.set(`${it.shot}:${it.track}`, i)));
  const res = people.map(() => ({ score: 0, seconds: 0, shots: new Set(), leads: 0, bestShare: 0, size: 0, n: 0 }));
  for (const s of shots) {
    const { samples, step, work } = s.analysis, sum = new Map();
    let total = 0;
    for (const smp of samples) for (const f of smp.faces) {
      const i = owner.get(`${s.id}:${f.track}`);
      if (i === undefined) continue;
      const size = f.h / Math.min(work.h, work.w), cx = Math.abs((f.x + f.w / 2) / work.w - 0.5) * 2;
      const p = Math.pow(size, 1.3) * (1 - 0.55 * cx) * Math.min(1, 0.25 + f.sharp * 3);
      sum.set(i, (sum.get(i) || 0) + p); total += p;
      const r = res[i]; r.seconds += step; r.shots.add(s.id); r.size += size; r.n++;
    }
    const lead = [...sum.entries()].sort((a, b) => b[1] - a[1])[0];
    for (const [i, v] of sum) { res[i].score += v * step; res[i].bestShare = Math.max(res[i].bestShare, v / total); }
    if (lead) res[lead[0]].leads++;
  }
  return res;
}

/** Suggests who the VIPs are. Known people always; otherwise whoever really leads at least one shot. */
function suggest(shots, people, stats, minSeconds) {
  const top = Math.max(0, ...stats.map((s) => s.score));
  return people.map((p, i) => {
    if (p.known) return true;
    const s = stats[i];
    const recurring = shots.length >= 4 && s.shots.size >= Math.max(3, shots.length * 0.3) && s.leads >= 1;
    return s.leads > 0 && s.seconds >= minSeconds * 0.8 && s.size / s.n > 0.05 && (s.bestShare > 0.45 || recurring) && s.score > top * 0.03;
  });
}

function matchKnown(people, book) {
  for (const p of people) {
    let best = null, bs = KNOWN;
    for (const k of book) {
      const sims = [];
      for (const a of k.embs) for (const b of p.embs) sims.push(cosine(a, b));
      sims.sort((x, y) => y - x);
      const s = sims.length ? sims.slice(0, 3).reduce((x, y) => x + y, 0) / Math.min(3, sims.length) : 0;
      if (s > bs) { bs = s; best = k; }
    }
    p.known = best ? { id: best.id, name: best.name, similarity: bs } : null;
  }
}

module.exports = { cluster, prominence, suggest, matchKnown };
