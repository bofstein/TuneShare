// Tune model and pure edit operations. Every op returns {tune} or {error}.
// Rules: DESIGN.md, "Editing rules" (ripple editing, overflow trimming).
import { TICKS_PER_MEASURE, TICKS_TO_DUR, spell, spellAligned, ticksOf } from './theory.js';

export const MAX_MEASURES = 120;  // DESIGN.md, "Measure limit": why 120

// staff2 is absent for a one-staff tune.
export const defaultTune = () => ({ title: '', bpm: 100, key: 0, clef: 'treble', time: '4/4', measures: 4, events: [] });

export const measureTicks = t => TICKS_PER_MEASURE[t.time];
export const capacity = t => t.measures * measureTicks(t);
export const used = events => events.reduce((a, e) => a + ticksOf(e), 0);
export const startTick = (events, i) => used(events.slice(0, i));

const rests = len => spell(len).map(v => ({ rest: true, dur: TICKS_TO_DUR[v] }));

export const ERR_FULL = 'full';

/** Drop events from the end until they fit (used by the lenient URL decoder only). */
export function trimToCapacity(events, cap) {
  const out = [];
  let t = 0;
  for (const e of events) { if (t + ticksOf(e) > cap) break; out.push(e); t += ticksOf(e); }
  return out;
}

/**
 * Make `events` fit in `cap` by removing or shortening trailing rests.
 * Returns null if a note would have to be pushed off the end.
 */
export function fit(events, cap) {
  let overflow = used(events) - cap;
  if (overflow <= 0) return events;
  const out = events.slice();
  while (overflow > 0) {
    const last = out[out.length - 1];
    if (!last || !last.rest) return null;
    const len = ticksOf(last);
    out.pop();
    if (len > overflow) { out.push(...rests(len - overflow)); overflow = 0; }
    else overflow -= len;
  }
  return out;
}

const withEvents = (tune, events) => {
  const fitted = fit(events, capacity(tune));
  return fitted ? { tune: { ...tune, events: tidyTies(fitted) } } : { error: ERR_FULL };
};

export const insert = (tune, index, event) =>
  withEvents(tune, [...tune.events.slice(0, index), event, ...tune.events.slice(index)]);

/** Insert at an absolute tick past the end of the content, padding with rests. */
export function insertAtTick(tune, tick, event) {
  const u = used(tune.events);
  if (tick <= u) return insert(tune, tune.events.length, event);
  const mt = measureTicks(tune), pad = [];
  let t = u;
  while (t < tick) {
    const m = Math.floor(t / mt), end = Math.min(tick, (m + 1) * mt);
    for (const [, v] of spellAligned(t - m * mt, end - t)) pad.push({ rest: true, dur: TICKS_TO_DUR[v] });
    t = end;
  }
  return withEvents(tune, [...tune.events, ...pad, event]);
}

export const remove = (tune, i) => ({ tune: { ...tune, events: tidyTies(tune.events.filter((_, k) => k !== i)) } });

export function replace(tune, i, event) {
  const events = tune.events.slice();
  events[i] = event;
  return withEvents(tune, events);
}

export const setDuration = (tune, i, dur) => replace(tune, i, { ...tune.events[i], dur });

export function swap(tune, i, dir) {
  const j = i + dir;
  if (j < 0 || j >= tune.events.length) return { tune };
  const events = tune.events.slice();
  [events[i], events[j]] = [events[j], events[i]];
  return { tune: { ...tune, events: tidyTies(events) } };
}

export function setMeasures(tune, n) {
  if (n < 1 || n > MAX_MEASURES) return { tune };
  const next = { ...tune, measures: n };
  const fitted = fit(tune.events, capacity(next));
  const fitted2 = tune.staff2 && fit(tune.staff2.events, capacity(next));
  if (!fitted || (tune.staff2 && !fitted2)) return { error: 'measure-not-empty' };
  return { tune: { ...next, events: fitted, ...(tune.staff2 && { staff2: { ...tune.staff2, events: fitted2 } }) } };
}

/** Change time signature; grows the measure count if needed. */
export function setTime(tune, time) {
  const mt = TICKS_PER_MEASURE[time], u = Math.max(used(tune.events), tune.staff2 ? used(tune.staff2.events) : 0);
  const needed = Math.max(tune.measures, Math.ceil(u / mt));
  if (needed > MAX_MEASURES) return { error: ERR_FULL };
  return { tune: { ...tune, time, measures: needed }, expanded: needed !== tune.measures ? needed : 0 };
}

// ---------- chords ----------
// A note event may carry extra simultaneous pitches in `tones` (same length).
// The URL format has no limit; this is the editor's limit and can be raised freely.
export const MAX_CHORD_NOTES = 5;

const pitchOnly = p => ({ step: p.step, oct: p.oct, alter: p.alter });
export const pitchesOf = e => (e.rest ? [] : [pitchOnly(e), ...(e.tones || [])]);
const sameLine = (a, b) => a.oct * 7 + a.step === b.oct * 7 + b.step;

/** Build a note event from a list of pitches (first = main), dropping empty `tones`. */
export function withPitches(e, pitches) {
  const [main, ...rest] = pitches;
  const out = { dur: e.dur, ...pitchOnly(main) };
  if (rest.length) out.tones = rest.map(pitchOnly);
  if (e.tie) out.tie = e.tie;
  return out;
}

export function addTone(tune, i, pitch) {
  const e = tune.events[i];
  if (!e || e.rest) return { error: 'not-a-note' };
  const ps = pitchesOf(e);
  if (ps.length >= MAX_CHORD_NOTES) return { error: 'chord-full' };
  if (ps.some(p => sameLine(p, pitch))) return { error: 'duplicate' };
  return replace(tune, i, withPitches(e, [...ps, pitch]));
}

/** Remove tone t (0 = main pitch). The next tone becomes the main pitch. */
export function removeTone(tune, i, t) {
  const e = tune.events[i], ps = pitchesOf(e);
  if (ps.length <= 1) return remove(tune, i);
  return replace(tune, i, withPitches(e, ps.filter((_, k) => k !== t)));
}

export function setTonePitch(tune, i, t, pitch) {
  const e = tune.events[i], ps = pitchesOf(e);
  if (ps.some((p, k) => k !== t && sameLine(p, pitch))) return { error: 'duplicate' };
  ps[t] = pitch;
  return replace(tune, i, withPitches(e, ps));
}

// ---------- second staff ----------
// Staff 0 is tune.clef + tune.events (as before); an optional second staff is tune.staff2 = {clef, events}.
// Both staves share every other header field, including measures and time, so they have the same capacity.
// Edit ops above work on one staff at a time through a view: a tune whose clef/events are that staff's.
export const MAX_STAVES = 2;
export const staffCount = t => (t.staff2 ? 2 : 1);
export const staffEvents = (t, s) => (s ? t.staff2.events : t.events);
export const staffList = t => [{ clef: t.clef, events: t.events }, ...(t.staff2 ? [t.staff2] : [])];

/** The tune as seen from staff s: header fields plus that staff's clef and events, as a one-staff
 *  tune (no staff2). Whole-tune code (layout, encode, playback) takes the tune itself, never a view. */
export function staffView(t, s) {
  const { staff2, ...header } = t;
  return s && staff2 ? { ...header, clef: staff2.clef, events: staff2.events } : header;
}

/** Write a view (possibly with header changes) back into the tune as staff s. */
export function withStaffView(t, s, view) {
  if (!s) return { ...view, staff2: t.staff2 };
  const { clef, events, staff2, ...header } = view;
  return { ...header, clef: t.clef, events: t.events, staff2: { clef, events } };
}

const restsOnly = events => events.every(e => e.rest);

export function addStaff(t) {
  if (t.staff2) return { tune: t };
  return { tune: { ...t, staff2: { clef: t.clef === 'bass' ? 'treble' : 'bass', events: [] } } };
}

/** Remove staff s. Only a staff holding nothing but rests can be removed, unless `discard` is set. */
export function removeStaff(t, s, discard = false) {
  if (!t.staff2) return { tune: t };
  if (!discard && !restsOnly(staffEvents(t, s))) return { error: 'staff-not-empty' };
  const { staff2, ...rest } = t;
  return { tune: s ? rest : { ...rest, clef: staff2.clef, events: staff2.events } };
}

// ---------- copy & paste ----------
/** Replace `count` events at `index` with `events` (count 0 = insert). Ripples like insert. */
export const splice = (tune, index, count, events) =>
  withEvents(tune, [...tune.events.slice(0, index), ...events, ...tune.events.slice(index + count)]);

// ---------- ties ----------
// A note event with `tie` set is tied to the next event of its staff. `tie: true` ties every pitch the
// two share (same letter, octave and alteration); `tie: [pitch, ...]` ties only those pitches, so one
// note of a chord can be held while the others are struck again. A tied pitch sounds once, for both
// lengths. Ties chain (A–A–A).
// Invariant: `tie` is only set where at least one of its pitches is in both events, and a list holds
// only such pitches. Edits keep it by running tidyTies, which trims or drops ties an edit has broken.
export const samePitch = (a, b) => a.step === b.step && a.oct === b.oct && a.alter === b.alter;
const has = (ps, p) => ps.some(q => samePitch(p, q));
export const shares = (a, b) => !!a && !!b && !a.rest && !b.rest && pitchesOf(a).some(p => has(pitchesOf(b), p));
export const canTie = (events, i) => shares(events[i], events[i + 1]);

/** Does event e's tie carry `pitch` on into `next`? */
export const tiesPitch = (e, next, pitch) =>
  !!e?.tie && !e.rest && !!next && !next.rest && (e.tie === true || has(e.tie, pitch))
  && has(pitchesOf(e), pitch) && has(pitchesOf(next), pitch);

/** The pitches of event i that its tie carries into event i + 1. */
export const tiedPitches = (events, i) => pitchesOf(events[i]).filter(p => tiesPitch(events[i], events[i + 1], p));

/** Drop tie flags that no longer join two notes with a shared pitch, and trim tie lists to the
 *  pitches still tied. Returns `events` itself if nothing changes. */
export function tidyTies(events) {
  let changed = false;
  const out = events.map((e, i) => {
    if (!e.tie) return e;
    if (e.tie === true && canTie(events, i)) return e;
    const keep = e.tie === true ? [] : tiedPitches(events, i);
    if (e.tie !== true && keep.length === e.tie.length) return e;
    changed = true;
    const { tie, ...rest } = e;
    return keep.length ? { ...rest, tie: keep } : rest;
  });
  return changed ? out : events;
}

/**
 * Tie note i to the next note, or untie it.
 * In a chord, `tone` (an index into pitchesOf) picks the one pitch to tie or untie; a single note
 * ties or unties as a whole. If the pitch isn't in the next event and the note has no tie yet, a copy
 * of the note is inserted after it and tied to, so pressing the shortcut again extends the chain.
 * Returns {tune, index} where index is the note to select.
 */
export function toggleTie(tune, i, tone = 0) {
  const e = tune.events[i];
  if (!e || e.rest) return { error: 'not-a-note' };
  const ps = pitchesOf(e), next = tune.events[i + 1];
  const untied = ({ tie, ...r }) => r;
  if (ps.length > 1) {
    const p = ps[Math.min(tone, ps.length - 1)];
    const on = tiedPitches(tune.events, i);
    if (has(on, p)) {
      const keep = on.filter(q => !samePitch(q, p));
      return { ...replace(tune, i, keep.length ? { ...e, tie: keep } : untied(e)), index: i };
    }
    if (next && !next.rest && has(pitchesOf(next), p)) {
      const all = pitchesOf(e).filter(q => has(pitchesOf(next), q));
      const keep = [...on, p];
      return { ...replace(tune, i, { ...e, tie: keep.length === all.length ? true : keep }), index: i };
    }
    if (e.tie) return { error: 'not-shared' };
  } else {
    if (e.tie) return { ...replace(tune, i, untied(e)), index: i };
    if (canTie(tune.events, i)) return { ...replace(tune, i, { ...e, tie: true }), index: i };
  }
  const copy = untied(e);
  const r = withEvents(tune, [...tune.events.slice(0, i), { ...e, tie: true }, copy, ...tune.events.slice(i + 1)]);
  return r.error ? r : { ...r, index: i + 1 };
}
