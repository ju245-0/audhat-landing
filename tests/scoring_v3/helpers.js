// Test helpers for scoring_v3. FAKE (non-zero) weights live ONLY in tests; the real default rule set has none.

/** Judgment unit builder: unit('u1', ['HIT'], { rt_ms: 500 }, { cue: 'switch' }) */
export const unit = (id, tags, measures = {}, attrs = {}, extra = {}) => ({ id, tags, measures, attrs, ...extra });

/** 10 units: 6 HIT (rt 500..1000), 2 OMI, 1 WRG+LAT (overlap), 1 COM+MUL. */
export function sampleUnits() {
  return [
    unit('u1', ['HIT'], { rt_ms: 500 }),
    unit('u2', ['HIT'], { rt_ms: 600 }),
    unit('u3', ['HIT'], { rt_ms: 700 }),
    unit('u4', ['HIT'], { rt_ms: 800 }),
    unit('u5', ['HIT'], { rt_ms: 900 }),
    unit('u6', ['HIT'], { rt_ms: 1000 }),
    unit('u7', ['OMI']),
    unit('u8', ['OMI']),
    unit('u9', ['WRG', 'LAT'], { rt_ms: 1200 }),
    unit('u10', ['COM', 'MUL']),
  ];
}

/** A fake activity definition (fake weights!) using every kind of connection. */
export function fakeDefinition(over = {}) {
  return {
    activityId: 'song_word',
    values: {
      hit_rate: { kind: 'map', type: 'rate', numerator: [{ ref: 'tag:HIT' }], denominator: [{ ref: 'value:trial_count' }] },
      omission_rate: { kind: 'map', type: 'rate', numerator: [{ ref: 'tag:OMI' }], denominator: [{ ref: 'value:trial_count' }] },
      extra_input_count: { kind: 'map', type: 'count', numerator: [{ ref: 'tag:MUL', weight: 1 }, { ref: 'tag:ADI', weight: 1 }] },
      rt_median: { kind: 'aggregate', type: 'time_ms', fn: 'median', measure: 'rt_ms', where: { tagsAny: ['HIT'] } },
    },
    indicators: {
      hit_rate: { numerator: [{ ref: 'value:hit_rate' }] },
      extra_input_count: { numerator: [{ ref: 'value:extra_input_count' }] },
      rt_median: { numerator: [{ ref: 'value:rt_median' }] },
    },
    elements: {
      // weighted mean of two rates: hit rate (weight 2) and "1 - omission rate" (weight 1), over a constant 1
      sustained: { numerator: [{ ref: 'value:hit_rate', weight: 2 }, { ref: 'value:omission_rate', weight: 1, direction: 'lower' }], denominator: [{ ref: 'const:1' }] },
      processing_speed: { numerator: [{ ref: 'value:rt_median' }] },
    },
    // fake activity-score weights: correct tag 1, LAT half credit, everything else 0
    activityScore: { tagWeights: { HIT: 1, LAT: 0.5, WRG: 0, OMI: 0, COM: 0 } },
    ...over,
  };
}

/** Rule set from the fake definition (settings default). */
export function fakeRuleSet(over = {}, definitionOver = {}) {
  return { version: 'test-1', settings: {}, activities: { song_word: fakeDefinition(definitionOver) }, ...over };
}
