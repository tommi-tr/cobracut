'use strict';

/** Slow-motion speed. "fluida": the closest speed where every output frame is a real, evenly spaced source frame. */
function slomoSpeed(captureFps, wanted = 0.3, mode = 'fluida', outFps = 30) {
  if (mode === 'esatta') return { speed: wanted, step: wanted * captureFps / outFps, smooth: Math.abs(wanted * captureFps / outFps - Math.round(wanted * captureFps / outFps)) < 0.01 };
  const step = Math.max(1, Math.round(wanted * captureFps / outFps));
  const speed = outFps * step / captureFps;
  return speed > 0.8 ? null : { speed, step, smooth: true };
}

/**
 * Finds the stretches where a wanted person is the subject and cuts them in as many
 * non-overlapping clips as possible. All maths is in whole source frames, so two clips can never share one.
 *
 * owner(track) -> person id | undefined; wanted: Set of person ids.
 */
function plan(info, analysis, owner, wanted, opt) {
  const { minClip = 5, maxClip = 10, minFace = 0.05, minSharp = 0.02, grid = null } = opt;
  const { samples, step, work } = analysis;
  const slow = info.captureFps ? info.captureFps / info.fps : 1;
  const min = minClip * slow, max = maxClip * slow;
  const side = Math.min(work.w, work.h);

  const marks = samples.map((s) => {
    const mine = [], others = [];
    for (const f of s.faces) (wanted.has(owner(f.track)) ? mine : others).push(f);
    mine.sort((a, b) => b.h - a.h);
    const lead = mine[0];
    if (!lead) return { t: s.t, ok: false, stranger: false };
    if (lead.h / side < minFace || lead.sharp < minSharp) return { t: s.t, ok: false, stranger: false };
    const central = (f) => 1 - 0.6 * Math.abs((f.x + f.w / 2) / work.w - 0.5) * 2;
    const rival = Math.max(0, ...others.map((f) => f.h * central(f) * Math.min(1, 0.3 + f.sharp * 3)));
    if (rival > 1.35 * lead.h * central(lead) * Math.min(1, 0.3 + lead.sharp * 3)) return { t: s.t, ok: false, stranger: true };
    return { t: s.t, ok: true, who: [...new Set(mine.filter((f) => f.h > lead.h * 0.55).map((f) => owner(f.track)))], lead: owner(lead.track), q: lead.sharp * lead.h / side };
  });

  // Short disappearances (head turned, someone walking past) do not end a stretch.
  const hole = Math.max(1.2 * slow, step * 1.7);
  const runs = [];
  let cur = null;
  for (const m of marks) {
    if (m.ok) {
      const gone = cur && !m.who.some((w) => cur.last.who.includes(w));
      if (cur && m.t - cur.last.t <= hole && !(gone && !cur.last.who.includes(m.lead))) { cur.items.push(m); cur.last = m; } else { cur = { items: [m], last: m }; runs.push(cur); }
      cur.strange = 0;
    } else if (m.stranger && cur && ++cur.strange >= 2) cur = null;
  }

  const clips = [];
  let floor = 0;
  for (const r of runs) {
    let a = r.items[0].t, b = r.last.t;
    // The sampling grid hides up to one step on each side; claim it only at the file's own ends.
    if (a <= step * 1.01 && r.items[0] === marks[0]) a = 0;
    if (info.duration - b <= step * 1.5) b = info.duration;
    a = Math.max(a, floor / info.fps);
    for (const [s, e] of cut(a, b, min, max, grid)) {
      const startFrame = Math.max(floor, Math.ceil(s * info.fps - 0.01)), endFrame = Math.min(info.frames, Math.floor(e * info.fps + 0.01));
      if ((endFrame - startFrame) / info.fps < min - 1.5 / info.fps) continue;
      floor = endFrame;
      const inside = r.items.filter((m) => m.t >= s - 0.001 && m.t < e);
      const count = new Map();
      for (const m of inside) for (const w of m.who) count.set(w, (count.get(w) || 0) + 1);
      const people = [...count.entries()].filter(([, n]) => n >= inside.length * 0.4).sort((x, y) => y[1] - x[1]).map(([w]) => w);
      if (!people.length) people.push(r.items[0].lead);
      clips.push({ startFrame, endFrame, people, onGrid: Boolean(grid) && onGrid(s, grid) && (onGrid(e, grid) || e >= info.duration - 1e-6) });
    }
  }
  return clips;
}

const onGrid = (t, grid) => grid.some((g) => Math.abs(g - t) < 0.002);

/** Splits [a,b] into the largest number of pieces of at least `min`, optionally snapped to keyframes. */
function cut(a, b, min, max, grid) {
  const eps = 1e-6;
  if (b - a < min - eps) return [];
  if (grid) {
    const g = grid.filter((t) => t >= a - 0.002 && t <= b + 0.002);
    // The end of the file is a legitimate end point even though no keyframe sits there.
    if (g.length && b - g[g.length - 1] > 0.05) g.push(b);
    const best = [];
    let i = 0;
    for (;;) {
      let j = i + 1;
      while (j < g.length && g[j] - g[i] < min - 0.002) j++;
      if (j >= g.length) break;
      best.push([i, j]); i = j;
    }
    // Never give up a clip for the sake of the grid.
    if (best.length && best.length >= Math.floor((b - a) / min + 1e-4)) {
      // Give the leftover back to the clips, last one first, one keyframe at a time.
      let spare = g.length - 1 - best[best.length - 1][1], k = best.length - 1;
      let stuck = 0;
      while (spare > 0 && stuck < best.length) {
        if (g[best[k][1] + 1] - g[best[k][0]] <= max + 0.002) { best[k][1]++; for (let m = k + 1; m < best.length; m++) { best[m][0]++; best[m][1]++; } if (best.every(([x, y]) => g[y] - g[x] >= min - 0.002 && g[y] - g[x] <= Math.max(max, min * 2) + 0.002)) { spare--; stuck = 0; } else { best[k][1]--; for (let m = k + 1; m < best.length; m++) { best[m][0]--; best[m][1]--; } stuck++; } } else stuck++;
        k = (k - 1 + best.length) % best.length;
      }
      return best.map(([x, y]) => [g[x], g[y]]);
    }
  }
  const n = Math.max(1, Math.floor((b - a) / min + 1e-4));
  const len = Math.min(max, (b - a) / n);
  return Array.from({ length: n }, (_, i) => [a + i * len, a + (i + 1) * len]);
}

module.exports = { plan, cut, slomoSpeed };
