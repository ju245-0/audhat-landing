// The forbidden words ("구인", "IRB") do not appear in the project; the exact phrase "누구인가요" is the only exception (in the checker).
import { describe, expect, it } from 'vitest';
import { scanDirs, scanText } from '../tools/checkForbiddenWords.mjs';

describe('forbidden words', () => {
  it('the project has none', () => {
    expect(scanDirs()).toEqual([]);
  });
  it('the checker finds them, and ignores only the exact phrase 누구인가요', () => {
    expect(scanText('x.js', '보조 구인').length).toBe(1);
    expect(scanText('x.js', 'IRB 승인').length).toBe(1);
    expect(scanText('x.js', '만난 사람은 누구인가요?')).toEqual([]);
    expect(scanText('x.js', '누구인가요 그리고 구인').length).toBe(1);
  });
});
