import { describe, it, expect } from 'vitest';
import { ACTIVITIES } from '../src/activities.js';

describe('활동 목록', () => {
  it('활동은 8개이고 id가 서로 겹치지 않는다', () => {
    expect(ACTIVITIES).toHaveLength(8);
    expect(new Set(ACTIVITIES.map((a) => a.id)).size).toBe(8);
  });

  it('모든 활동에 한국어 이름이 있다', () => {
    for (const a of ACTIVITIES) expect(a.name.length).toBeGreaterThan(0);
  });
});
