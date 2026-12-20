import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import settingsJson from '../../src/stimuli/legacy/instruction_key.settings.json';
import { createInstructionKeyActivity, effectiveEnter, rescoreUnits, trialEndMs } from '../../src/activities/instructionKey/activity.js';
import { assembleSession, blockComposition, isValidItem, parseDsl } from '../../src/activities/instructionKey/items.js';
import { tagInstructionKey } from '../../src/activities/instructionKey/tagging.js';
import { judgementWindows } from '../../src/activities/instructionKey/judgement.js';
import { validateUnit } from '../../src/scoring_v3/tags.js';
import { manifestOf, perfOf, runWith } from './harness.js';

const base = JSON.parse(readFileSync('tests/fixtures/python_stream_baseline.json', 'utf-8'));
const settings = { ...settingsJson, judgementWindows: judgementWindows() };
const FOLDERS = { cheonggi_baekgi: manifestOf('cheonggi_baekgi').clips };

describe('instruction key items: parity with Python helpers', () => {
  it('block composition matches Python for several block sizes', () => {
    for (const [n, rows] of Object.entries(base.ik.composition)) expect(blockComposition(Number(n)).map((r) => [...r])).toEqual(rows);
  });
  it('parse / validity / structure / target events match Python', () => {
    for (const row of base.ik.parse) {
      if (row.parse_error) { expect(() => parseDsl(row.dsl), row.dsl).toThrow(RangeError); continue; }
      const item = parseDsl(row.dsl);
      expect(isValidItem(item), row.dsl).toBe(row.valid);
      expect(item.structure).toBe(row.structure);
      expect(item.required.map((c, i) => (c === 0 ? '' : item.instructions[i].key.repeat(c))).join('␣')).toBe(row.targetEvents);
    }
  });
  it('assembleSession (balanced retry) gives exactly the Python session for every seed / size / pool, errors included', () => {
    const full = base.ik.assemblePools.full;
    const pools = { full, thin: full.filter((_, i) => i % base.ik.assemblePools.thinStep === 0) };
    expect(base.ik.assemble.length).toBeGreaterThanOrEqual(90);
    let errors = 0;
    for (const e of base.ik.assemble) {
      const label = `${e.pool} seed ${e.seed} ${e.itemsPerBlock}x${e.blocks}`;
      if (e.error) { errors += 1; expect(() => assembleSession(e.seed, pools[e.pool], e.itemsPerBlock, e.blocks), label).toThrow(RangeError); continue; }
      const plan = assembleSession(e.seed, pools[e.pool], e.itemsPerBlock, e.blocks);
      expect(plan.practice.map((p) => p.dsl), label).toEqual(e.practice);
      expect(plan.blocks.map((b) => b.map((i) => i.dsl)), label).toEqual(e.blocks_items);
    }
    expect(errors).toBeGreaterThan(0); // the "pool too small" error path is covered too
  });
  it('the balance rules hold in what it builds: neighbours differ in structure, blocks are balanced, an item is used once', () => {
    const dsls = FOLDERS.cheonggi_baekgi.map((c) => c.meta.dsl);
    const plan = assembleSession(7, dsls, 6, 3);
    const all = plan.blocks.flat();
    expect(all).toHaveLength(18);
    expect(new Set(all.map((i) => i.dsl)).size).toBe(18);
    expect(all.map((i) => i.dsl)).not.toContain('F1,J2');
    const chain = [plan.practice[plan.practice.length - 1], ...all].map((i) => i.structure);
    for (let i = 1; i < chain.length; i += 1) expect(chain[i]).not.toBe(chain[i - 1]);
    const spread = (xs) => Math.max(...xs) - Math.min(...xs);
    const per = (f) => plan.blocks.map((b) => b.flatMap((it) => it.instructions).filter(f).length);
    expect(spread(per((x) => x.count === 1))).toBeLessThanOrEqual(2);
    expect(spread(per((x) => x.count === 2))).toBeLessThanOrEqual(2);
    expect(spread(per((x) => x.count === 3))).toBeLessThanOrEqual(2);
    expect(spread(plan.blocks.map((b) => b.flatMap((it) => it.instructions).reduce((n, x) => n + (x.key === 'F' ? 1 : -1), 0)))).toBeLessThanOrEqual(2);
    expect(assembleSession(7, dsls, 6, 3).blocks.flat().map((i) => i.dsl)).toEqual(all.map((i) => i.dsl)); // same seed, same plan
  });
});

const item = (dsl) => parseDsl(dsl);
const ctx = (extra = {}) => ({ chatterMs: 30, windows: judgementWindows(), clauseEndMs: [1000, 2500], audioOnsetMs: 10000, ...extra });
const k = (key, at) => ({ key, timeStamp: 10000 + at });
const tags = (dsl, presses, c = ctx()) => tagInstructionKey(item(dsl), presses, c, { trialId: 't' }).map((u) => u.tags.join('+'));

describe('instruction key tag mapping (PROVISIONAL): one unit per instruction', () => {
  it('exact count is COR; fewer is SHT; more is INS', () => {
    expect(tags('F2,J1', [k('t', 1500), k('t', 1700), k('space', 1900), k('s', 2000)])).toEqual(['COR', 'COR']);
    expect(tags('F2,J1', [k('t', 1500), k('space', 1900), k('s', 2000)])).toEqual(['SHT', 'COR']);
    expect(tags('F2,J1', [k('t', 1500), k('t', 1600), k('t', 1700), k('space', 1900), k('s', 2000)])).toEqual(['INS', 'COR']);
    expect(tags('F2,J1', [])).toEqual(['SHT', 'SHT']);
  });
  it('the unit is the instruction, not the press: a 3-press instruction is ONE unit', () => {
    expect(tagInstructionKey(item('F3,J1'), [k('t', 1500), k('t', 1600), k('t', 1700), k('space', 1800), k('s', 2000)], ctx(), {})).toHaveLength(2);
  });
  it('the other key inside an instruction is WRG (added to SHT / INS when the count is off)', () => {
    expect(tags('F2,J1', [k('t', 1500), k('s', 1600), k('space', 1900), k('s', 2000)])).toEqual(['SHT+WRG', 'COR']);
    expect(tags('F1,J1', [k('s', 1500), k('space', 1900), k('s', 2000)])).toEqual(['SHT+WRG', 'COR']); // wrong key, so no right press
    expect(tags('F1,J1', [k('t', 1500), k('s', 1600), k('space', 1900), k('s', 2000)])).toEqual(['WRG', 'COR']); // right count + an extra wrong key
  });
  it('a negated instruction: no press is CRJ, any press is COM (NEG vs COM undecided: COM)', () => {
    expect(tags('~F1,J1', [k('space', 1000), k('s', 2000)])).toEqual(['CRJ', 'COR']);
    expect(tags('~F1,J1', [k('t', 900), k('space', 1000), k('s', 2000)])).toEqual(['COM', 'COR']);
  });
  it('wrong number of Space segments: units follow segment order, extra presses are ADI on the last unit, alignment flagged', () => {
    const units = tagInstructionKey(item('F1,J1'), [k('t', 900), k('space', 1000), k('s', 2000), k('space', 2100), k('t', 2200)], ctx(), {});
    expect(units.map((u) => u.tags)).toEqual([['COR'], ['COR', 'ADI']]);
    expect(units[0].attrs.alignmentFailed).toBe(true);
  });
  it('chatter is dropped; keys that are not t / s / space are ignored', () => {
    expect(tags('F1,J1', [k('t', 900), k('t', 910), k('bu', 950), k('space', 1000), k('s', 2000)])).toEqual(['COR', 'COR']);
  });
  it('time criteria are null (not set) so they change nothing; when set, a COR outside the COR window becomes LAT inside the LAT window', () => {
    const slow = [k('t', 3500), k('space', 3600), k('s', 4000)];
    expect(tags('F1,J1', slow)).toEqual(['COR', 'COR']);
    const windows = { cor: { startMs: 0, endMs: 1000, isSet: true }, lat: { startMs: 1000, endMs: 3000, isSet: true } };
    const u = tagInstructionKey(item('F1,J1'), slow, ctx({ windows }), {});
    expect(u[0].tags).toEqual(['LAT']);
    expect(u[0].attrs.outsideCorWindow).toBe(true);
  });
  it('reaction time = first press of the instruction minus the end of that instruction audio', () => {
    const u = tagInstructionKey(item('F1,J1'), [k('t', 1400), k('space', 1500), k('s', 3000)], ctx(), {});
    expect(u.map((x) => x.measures.rt_ms)).toEqual([400, 500]);
  });
  it('valid units, practice flagged', () => {
    for (const u of tagInstructionKey(item('F2,~J1,F1'), [k('t', 1500), k('t', 1600), k('space', 1700), k('space', 1800)], ctx({ clauseEndMs: null }), { practice: true })) {
      expect(() => validateUnit(u)).not.toThrow();
      expect(u.practice).toBe(true);
    }
  });
});

describe('trial end rule (legacy)', () => {
  const s = { minResponseS: 5, endIdleMs: 500, maxResponseS: 8 };
  it('end = min(offset + max, max(offset + min, last + idle))', () => {
    expect(trialEndMs(1000, null, s)).toBe(6000);
    expect(trialEndMs(1000, 6200, s)).toBe(6700);
    expect(trialEndMs(1000, 9500, s)).toBe(9000);
  });
  it('Enter counts only after the sound ended and after a response key', () => {
    const e = (key, t) => ({ key, timeStamp: t });
    expect(effectiveEnter([e('enter', 5000)], 1000)).toBeNull();
    expect(effectiveEnter([e('t', 2000), e('enter', 500)], 1000)).toBeNull();
    expect(effectiveEnter([e('t', 2000), e('enter', 3000)], 1000)).toBe(3000);
  });
});

async function run({ perItem, volume = { blocks: 1, itemsPerBlock: 4 }, seed = 3 } = {}) {
  let trialNo = 0;
  return runWith({
    activityId: 'instruction_key', folders: FOLDERS, loadMaterial: (p) => p.instructionKey(), create: createInstructionKeyActivity, settings, volume, seed, minWaitMs: 100,
    onPlay: ({ sources, press, activity }) => {
      const plan = activity.plan();
      const it = [...plan.practice, ...plan.blocks.flat()][trialNo]; trialNo += 1;
      const onset = perfOf(sources[0].when);
      perItem?.(it, onset, press);
    },
  });
}
const perfect = (it, onset, press) => {
  const clip = FOLDERS.cheonggi_baekgi.find((c) => c.meta.dsl === it.dsl);
  let t = 400;
  it.instructions.forEach((ins, i) => {
    const endAt = clip.meta.clauses[i].offset_ms;
    if (!ins.neg) for (let c = 0; c < ins.count; c += 1) { press(ins.key === 'F' ? 't' : 's', onset + endAt + t + c * 150); }
    press('space', onset + endAt + t + 600);
    t += 0;
  });
  press('enter', onset + clip.duration_ms + 2000);
};

describe('instruction key activity (fake audio, fake keys)', () => {
  it('a perfect participant who presses Space after each instruction: every unit is COR / CRJ', async () => {
    // NOTE the fake keys are pressed at the clause END + 400 ms, which is after the sound, so rt is positive
    const { record, activity } = await run({ perItem: perfect });
    const main = record.data.units.filter((u) => !u.practice);
    const planUnits = activity.plan().blocks.flat().reduce((n, i) => n + i.instructions.length, 0);
    expect(main).toHaveLength(planUnits);
    for (const u of main) { expect(() => validateUnit(u)).not.toThrow(); expect(u.tags[0]).toBe(u.attrs.negated ? 'CRJ' : 'COR'); }
    expect(record.data.units.filter((u) => u.practice).length).toBe(4); // 2 practice items x 2 instructions
    expect(record).toMatchObject({ activityId: 'instruction_key', mode: 'regular', partial: false, completedTrials: 6, stimulusSetVersion: 'legacy-v0' });
  });

  it('saves raw: the DSL, clause ends, the end time of the trial and every key (also Enter)', async () => {
    const { record } = await run({ perItem: perfect });
    const t = record.data.raw.find((r) => r.type === 'trial' && !r.practice);
    expect(t).toMatchObject({ trialId: 'b1t1' });
    expect(t.clauseEndMs.length).toBeGreaterThan(1);
    expect(t.endMs).toBeGreaterThan(0);
    expect(record.data.raw.some((r) => r.type === 'press' && r.key === 'enter')).toBe(true);
    expect(record.data.presented.find((p) => p.role === 'instruction').sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(record.data.settings.judgementWindows.cor.isSet).toBe(false); // null criteria saved as "not set"
  });

  it('no keys at all: every positive instruction is SHT (nothing pressed), every negated one CRJ', async () => {
    const { record } = await run({});
    for (const u of record.data.units.filter((x) => !x.practice)) expect(u.tags).toEqual([u.attrs.negated ? 'CRJ' : 'SHT']);
  });

  it('re-scoring from the SAVED record gives exactly the same units', async () => {
    const { storage } = await run({ perItem: (it, onset, press) => { if (it.instructions.length === 2) perfect(it, onset, press); else press('t', onset + 4000); } });
    const [saved] = await storage.getRecords({});
    expect(new Set(saved.data.units.map((u) => u.tags.join('+'))).size).toBeGreaterThan(1);
    expect(rescoreUnits(saved)).toEqual(saved.data.units);
  });

  it('plays only sentences that have audio, and refuses when the pool is too small', async () => {
    await expect(run({ volume: { blocks: 40, itemsPerBlock: 10 } })).rejects.toThrow();
  });
});

describe('ONE Enter is enough (step 5 part 10: the "double Enter" bug)', () => {
  // Legacy ignored Enter until the end of the whole clip, but every clip has a silent tail of about 1.1-1.2 s after the last word.
  // An Enter pressed right after the last word was ignored and had to be pressed again. Now Enter counts from the end of the last word.
  const clipOf = (it) => FOLDERS.cheonggi_baekgi.find((c) => c.meta.dsl === it.dsl);
  const lastWordEnd = (it) => clipOf(it).meta.clauses[clipOf(it).meta.clauses.length - 1].offset_ms;
  const answerAll = (it, onset, press) => { // every key of the instruction, one Space after each instruction (as the guide says)
    const clip = clipOf(it);
    it.instructions.forEach((ins, i) => {
      const at = onset + clip.meta.clauses[i].offset_ms + 300;
      if (!ins.neg) for (let c = 0; c < ins.count; c += 1) press(ins.key === 'F' ? 't' : 's', at + c * 120);
      press('space', at + 350);
    });
  };
  const trialsOf = (record) => record.data.raw.filter((r) => r.type === 'trial' && !r.practice);

  it('an Enter right after the last word (inside the silent tail) ends the trial at once, with ONE press', async () => {
    const { record } = await run({ perItem: (it, onset, press) => { answerAll(it, onset, press); press('enter', onset + lastWordEnd(it) + 1000); } });
    for (const t of trialsOf(record)) {
      const p = record.data.presented.find((x) => x.trialId === t.trialId && x.role === 'instruction');
      const onset = p.onsetPerfMs ?? p.scheduledMs;
      const clip = FOLDERS.cheonggi_baekgi.find((c) => c.meta.dsl === t.dsl);
      expect(t.endMs, t.dsl).toBeLessThan(onset + clip.duration_ms + 100); // it ended inside / right after the clip, not 5 s later
      expect(t.endMs, t.dsl).toBeGreaterThan(onset + lastWordEnd({ dsl: t.dsl }));
    }
    expect(record.data.raw.filter((r) => r.type === 'press' && r.key === 'enter')).toHaveLength(trialsOf(record).length + 2); // one per trial (+ the 2 practice trials)
  });

  it('works for negated instructions too (nothing to press for one of the parts)', async () => {
    const seen = [];
    const { record } = await run({ volume: { blocks: 1, itemsPerBlock: 6 }, perItem: (it, onset, press) => { seen.push(it.dsl); answerAll(it, onset, press); press('enter', onset + lastWordEnd(it) + 800); } });
    expect(seen.some((d) => d.includes('~'))).toBe(true);
    for (const t of trialsOf(record)) {
      const clip = FOLDERS.cheonggi_baekgi.find((c) => c.meta.dsl === t.dsl);
      const p = record.data.presented.find((x) => x.trialId === t.trialId && x.role === 'instruction');
      expect(t.endMs - (p.onsetPerfMs ?? p.scheduledMs), t.dsl).toBeLessThan(clip.duration_ms + 100);
    }
  });

  it('the numeric keypad Enter (NumpadEnter) counts as Enter', async () => {
    const { record } = await run({ perItem: (it, onset, press) => { answerAll(it, onset, press); press('numenter', onset + lastWordEnd(it) + 800); } });
    expect(record.data.raw.some((r) => r.type === 'press' && r.key === 'enter')).toBe(true);
    for (const t of trialsOf(record)) {
      const p = record.data.presented.find((x) => x.trialId === t.trialId && x.role === 'instruction');
      expect(t.endMs - (p.onsetPerfMs ?? p.scheduledMs), t.dsl).toBeLessThan(FOLDERS.cheonggi_baekgi.find((c) => c.meta.dsl === t.dsl).duration_ms + 100);
    }
  });

  it('still ignored: an Enter before the last word has ended, and an Enter before any response key', async () => {
    const e = (key, t) => ({ key, timeStamp: t });
    expect(effectiveEnter([e('t', 500), e('enter', 900)], 1000)).toBeNull(); // the sentence is not over yet
    expect(effectiveEnter([e('enter', 1500)], 1000)).toBeNull(); // nothing pressed yet
    expect(effectiveEnter([e('t', 500), e('enter', 1000)], 1000)).toBe(1000);
  });
});
