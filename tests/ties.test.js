import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../src/model.js';
import { encode, decode } from '../src/codec.js';
import { writeTies, readTies } from '../src/voice.js';
import { buildPieces, layout } from '../src/layout.js';
import { tuneNotes } from '../src/audio.js';
import { toMusicXML } from '../src/musicxml.js';
import { fromMusicXML } from '../src/musicxml-import.js';
import { toggleTie } from '../src/editor.js';
import { tune } from './helpers.js';

const tied = (src, at, over) => { const t = tune(src, over); for (const i of at) t.events[i].tie = true; return t; };
const paths = (lay, i, s = 0) => (lay.events[s].get(i) || []).filter(it => it.t === 'path');

test('toggleTie ties to a matching next note, and unties', () => {
  const t = tune('C4:q C4:q D4:h');
  const r = M.toggleTie(t, 0);
  assert.equal(r.index, 0);
  assert.equal(r.tune.events[0].tie, true);
  const back = M.toggleTie(r.tune, 0);
  assert.equal(back.tune.events[0].tie, undefined);
});

test('toggleTie adds a tied copy when the next note differs, so it can chain', () => {
  const t = tune('C4:q D4:q');
  const r = M.toggleTie(t, 0);
  assert.equal(r.index, 1);
  assert.deepEqual(r.tune.events.map(e => [e.step, !!e.tie]), [[0, true], [0, false], [1, false]]);
  const r2 = M.toggleTie(r.tune, 1);
  assert.deepEqual(r2.tune.events.map(e => !!e.tie), [true, true, false, false]);
  assert.equal(M.toggleTie(tune('r:q'), 0).error, 'not-a-note');
  assert.equal(M.toggleTie(tune('C4:w C4:w C4:w C4:w'), 3).error, M.ERR_FULL);
});

test('edits drop ties they break', () => {
  const t = tied('C4:q C4:q D4:q', [0]);
  assert.equal(M.setTonePitch(t, 1, 0, { step: 1, oct: 4, alter: 0 }).tune.events[0].tie, undefined);
  assert.equal(M.remove(t, 1).tune.events[0].tie, undefined);
  assert.equal(M.insert(t, 1, { rest: true, dur: 2 }).tune.events[0].tie, undefined);
  assert.equal(M.setDuration(t, 1, 3).tune.events[0].tie, true);          // a length change keeps it
  // A chord ties if any pitch is shared.
  const c = tied('C4:q C4:q', [0]);
  c.events[1].tones = [{ step: 2, oct: 4, alter: 0 }];
  assert.equal(M.tidyTies(c.events), c.events);
});

test('the editor selects the tied copy it adds', () => {
  const t = tune('C4:q D4:q');
  const op = toggleTie(t, { type: 'note', index: 0, staff: 0 });
  assert.deepEqual(op.cursor, { type: 'note', index: 1, tone: 0, staff: 0 });
  assert.equal(toggleTie(t, { type: 'caret', index: 0, staff: 0 }), null);
});

test('ties survive a link round trip on both staves; links without ties are unchanged', () => {
  const t = tied('C4:q C4:q C4:h E4:q E4:q', [0, 1, 3], { measures: 2 });
  t.staff2 = { clef: 'bass', events: tied('C3:h C3:h', [0]).events };
  const link = encode(t);
  const r = decode(link);
  assert.equal(r.repaired, false);
  assert.deepEqual(r.tune, t);
  assert.equal(encode(tune('B4:q B4:q C5:q D5:q')), '2.UgMotbA');
});

test('fixture: tied link', () => {
  // C4 tied over three quarters then E4: frozen so the format never changes under it.
  const t = tied('C4:q C4:q C4:q E4:q', [0, 1]);
  assert.equal(encode(t), '2.UgQohjxQagHA');
  assert.deepEqual(decode('#2.UgQohjxQagHA').tune, t);
});

test('tie field is Exp-Golomb gaps and reads leniently', () => {
  const events = tied('C4:q C4:q C4:q C4:q C4:q', [0, 1, 3]).events;
  assert.deepEqual(readTies(writeTies(events)), [0, 1, 3]);
  assert.deepEqual(writeTies(tune('C4:q').events), []);
  assert.deepEqual(readTies([]), []);
  // A tie on a rest or on a note that doesn't match the next is dropped on decode.
  const bad = tune('C4:q D4:q r:q');
  bad.events[0].tie = true; bad.events[2].tie = true;
  const r = decode(encode(bad));
  assert.ok(r.tune.events.every(e => !e.tie));
});

test('layout draws a tie between events only for shared pitches, across bar lines too', () => {
  const t = tied('C4:h C4:h E4:h C4:w', [0, 1, 2]);
  t.events[2].tones = [{ step: 0, oct: 4, alter: 0 }];      // E4+C4 chord: only C4 ties on
  const { pcs } = buildPieces(t);
  assert.equal(pcs[0].tieTo, pcs[1]);
  assert.equal(pcs[1].tieFrom, pcs[0]);
  const lay = layout(t, { width: 1000 });
  assert.equal(paths(lay, 0).length, 1);
  assert.equal(paths(lay, 2).length, 1);                     // only the C of the chord
});

test('a tied-over note across a bar line shows no accidental', () => {
  const t = tied('C4:h C4:h F#4:h F#4:h', [2]);
  const lay = layout(t, { width: 1000 });
  const accs = i => lay.events[0].get(i).filter(it => it.t === 'glyph' && it.g === '\uE262').length;
  assert.equal(accs(2), 1);
  assert.equal(accs(3), 0);
});

test('playback sounds a tied pitch once, for the whole chain', () => {
  const plain = tuneNotes(tune('C4:q C4:q C4:q E4:q')).notes;
  const t = tied('C4:q C4:q C4:q E4:q', [0, 1]);
  const notes = tuneNotes(t).notes;
  assert.equal(plain.length, 4);
  assert.equal(notes.length, 2);
  const secPerQ = 60 / t.bpm;
  assert.ok(notes[0].dur > 2.5 * secPerQ, `tied C4 rings through three beats (${notes[0].dur})`);
});

test('MusicXML export writes ties between notes; import keeps them', () => {
  const t = tied('C4:q C4:q D4:h', [0], { measures: 1 });
  const xml = toMusicXML(t);
  assert.equal((xml.match(/<tie type="start"\/>/g) || []).length, 1);
  assert.equal((xml.match(/<tie type="stop"\/>/g) || []).length, 1);
  // A tie to a length TuneShare can't write as one note (quarter + 16th) stays a tie on import.
  const u = tied('C4:q C4:s r:s r:e D4:h', [0], { measures: 1 });
  const back = fromMusicXML(toMusicXML(u)).tune;
  assert.deepEqual(back.events.slice(0, 2).map(e => !!e.tie), [true, false]);
});

// ---------- ties on some notes of a chord (issue #71) ----------
const C4 = { step: 0, oct: 4, alter: 0 }, E4 = { step: 2, oct: 4, alter: 0 };
const chords = (over = {}) => { const t = tune('C4:q C4:q', over); for (const e of t.events) e.tones = [{ ...E4 }]; return t; };

test('toggleTie in a chord ties and unties just the selected tone', () => {
  const t = chords();
  const r = M.toggleTie(t, 0, 0);
  assert.deepEqual(r.tune.events[0].tie, [C4]);
  const both = M.toggleTie(r.tune, 0, 1);
  assert.equal(both.tune.events[0].tie, true);
  const off = M.toggleTie(both.tune, 0, 0);
  assert.deepEqual(off.tune.events[0].tie, [E4]);
  assert.equal(M.toggleTie(off.tune, 0, 1).tune.events[0].tie, undefined);
});

test('a partial tie is drawn, played, exported and linked only on its pitches', () => {
  const t = chords({ measures: 1 });
  t.events[0].tie = [C4];
  assert.equal(paths(layout(t, { width: 1000 }), 0).length, 1 + paths(layout(chords({ measures: 1 }), { width: 1000 }), 0).length);
  const notes = tuneNotes(t).notes;
  assert.equal(notes.length, 3);
  const xml = toMusicXML(t);
  assert.equal((xml.match(/<tie type="start"\/>/g) || []).length, 1);
  const back = decode(encode(t)).tune;
  assert.deepEqual(back.events[0].tie, [C4]);
  // Whole-chord ties still link as before (no extra field).
  const w = chords(); w.events[0].tie = true;
  assert.equal(decode(encode(w)).tune.events[0].tie, true);
});

test('tidyTies trims a tie list when its pitch leaves the next chord', () => {
  const t = chords();
  t.events[0].tie = [C4, E4];
  const r = M.setTonePitch(t, 1, 0, { step: 1, oct: 4, alter: 0 });
  assert.deepEqual(r.tune.events[0].tie, [E4]);
});
