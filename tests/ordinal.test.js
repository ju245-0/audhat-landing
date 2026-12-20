import { describe, expect, it } from 'vitest';
import { ordinal, ordinalPrefix, withOrdinals } from '../src/ui/ordinal.js';
import { createRewardPicker } from '../src/flow/rewards.js';
import texts from '../src/config/flowTexts.json';

describe('Korean ordinals for block numbers', () => {
  it('1 .. 20 are read as 첫, 두, 세, 네, 다섯, ... 열, 열한 ... 스무 + 번째', () => {
    const expected = ['첫', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉', '열', '열한', '열두', '열세', '열네', '열다섯', '열여섯', '열일곱', '열여덟', '열아홉', '스무'];
    expected.forEach((word, i) => { expect(ordinalPrefix(i + 1)).toBe(word); expect(ordinal(i + 1)).toBe(`${word} 번째`); });
    expect(ordinal(1)).toBe('첫 번째');
    expect(ordinal(2)).toBe('두 번째');
    expect(ordinal(5)).toBe('다섯 번째');
  });
  it('beyond 20 it falls back to the plain number; bad input is refused', () => {
    expect(ordinal(21)).toBe('21번째');
    expect(() => ordinal(0)).toThrow(RangeError);
    expect(() => ordinal(1.5)).toThrow(RangeError);
  });
  it('withOrdinals fills "{M}번째" and rewrites plain "N번째"', () => {
    expect(withOrdinals('{M}번째 블록을 마쳤습니다.', 3)).toBe('세 번째 블록을 마쳤습니다.');
    expect(withOrdinals('2번째 줄')).toBe('두 번째 줄');
    expect(withOrdinals('블록 {M}개', 4)).toBe('블록 4개');
  });
  it('every block reward phrase is shown as an ordinal for blocks 1-20 (never "1번째")', () => {
    const picker = createRewardPicker({ rng: () => 0.3 });
    for (let m = 1; m <= 20; m += 1) {
      const text = picker.pick(m);
      expect(text).toContain(ordinal(m));
      expect(text).not.toMatch(/\d번째|\{M\}/);
    }
    for (const phrase of texts.blockEnd.rewardMessages) expect(withOrdinals(phrase, 11)).toContain('열한 번째');
  });
});
