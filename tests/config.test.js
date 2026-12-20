import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  rawScoring, catalog, constructs, realWeights, elementIds,
  cellKeys, buildSkeleton, loadMatrix, getWeight, elementIsUnset, unsetElements, loadConfig,
} from '../src/core/config.js';
import fake from './fixtures/fake_weights_for_test.json';
import baseline from './fixtures/python_baseline.json';

const FAKE = fake.weights;
const ids = elementIds();
const allValues = (w) => Object.values(w).flatMap((cells) => Object.values(cells).flatMap((row) => Object.values(row)));

describe('요소와 칸 목록 (파이썬과 같은가)', () => {
  it('요소는 6개이고 id 순서가 파이썬과 같다', () => {
    expect(ids).toHaveLength(6);
    expect(ids).toEqual(baseline.structure.element_ids);
    expect(constructs.elements.filter((e) => e.tier === 'main')).toHaveLength(5);
    expect(constructs.elements.filter((e) => e.tier === 'supporting')).toHaveLength(1);
  });

  it('활동별 칸 키 목록이 파이썬 cell_keys와 순서까지 같다', () => {
    for (const [aid, keys] of Object.entries(baseline.structure.cell_keys)) {
      expect(cellKeys(rawScoring, aid, catalog), aid).toEqual(keys);
    }
  });

  it('활동 8개, 오류 칸 53개, 지표 칸 80개', () => {
    const all = Object.keys(catalog.activities).flatMap((aid) => cellKeys(rawScoring, aid, catalog));
    expect(Object.keys(catalog.activities)).toHaveLength(8);
    expect(all.filter((k) => k.startsWith('error:'))).toHaveLength(53);
    expect(all.filter((k) => k.startsWith('indicator:'))).toHaveLength(80);
  });
});

describe('실제 가중치는 전부 0', () => {
  it('값 798개가 모두 0이다', () => {
    const values = allValues(realWeights);
    expect(values).toHaveLength(798);
    expect(values.every((v) => v === 0)).toBe(true);
  });

  it('빠진 칸이 없다 (칸 x 요소가 전부 채워져 있다)', () => {
    const skeleton = buildSkeleton(rawScoring);
    for (const [aid, cells] of Object.entries(skeleton)) {
      for (const key of Object.keys(cells)) {
        for (const e of ids) expect(realWeights[aid]?.[key]?.[e], `${aid}/${key}/${e}`).toBeDefined();
      }
    }
  });

  it('요소 6개 모두 "가중치 미설정"이다 (0점이 아니다)', () => {
    const m = loadMatrix(rawScoring);
    expect(unsetElements(m)).toEqual(ids);
    expect(unsetElements(m)).toEqual(baseline.by_weights.real.unset_elements);
  });
});

describe('가짜 가중치(테스트 전용)', () => {
  it('모든 칸을 덮고, 0이 아닌 값이 있고, 6개 요소 모두 설정된 상태다', () => {
    const skeleton = buildSkeleton(rawScoring);
    for (const [aid, cells] of Object.entries(skeleton)) {
      for (const key of Object.keys(cells)) expect(FAKE[aid]?.[key], `${aid}/${key}`).toBeDefined();
    }
    expect(allValues(FAKE).some((v) => v !== 0)).toBe(true);
    const m = loadMatrix(rawScoring, FAKE);
    expect(unsetElements(m)).toEqual([]);
    expect(ids.every((e) => !elementIsUnset(e, m))).toBe(true);
  });

  it('행렬과 설정에 넣은 오류 행이 파이썬과 같다', () => {
    const m = loadMatrix(rawScoring, FAKE);
    expect(m).toEqual(baseline.by_weights.fake.matrix);
    expect(loadConfig({ weights: FAKE }).activities).toBeDefined();
    const injected = Object.fromEntries(
      Object.entries(loadConfig({ weights: FAKE }).activities).map(([aid, act]) => [aid, act.weights])
    );
    expect(injected).toEqual(baseline.by_weights.fake.injected_weights);
  });

  it('실제 가중치로 만든 설정도 파이썬과 같다 (값은 전부 0)', () => {
    const injected = Object.fromEntries(Object.entries(loadConfig().activities).map(([aid, act]) => [aid, act.weights]));
    expect(injected).toEqual(baseline.by_weights.real.injected_weights);
    expect(loadMatrix(rawScoring)).toEqual(baseline.by_weights.real.matrix);
  });
});

describe('getWeight와 loadConfig', () => {
  it('없는 칸이나 요소는 0이다', () => {
    const m = loadMatrix(rawScoring, FAKE);
    expect(getWeight(m, 'no_such', 'error:OMI', 'selective')).toBe(0);
    expect(getWeight(m, 'song_word', 'error:NOPE', 'selective')).toBe(0);
    expect(getWeight(m, 'song_word', 'error:OMI', 'no_element')).toBe(0);
  });

  it('loadConfig는 원본 설정을 바꾸지 않는다', () => {
    const before = JSON.stringify(rawScoring);
    loadConfig({ weights: FAKE });
    expect(JSON.stringify(rawScoring)).toBe(before);
    expect(rawScoring.elements).toBeUndefined();
  });

  it('요소 정의에 이름과 범주가 들어간다 (청각 기반 억제력 = 주의 통제)', () => {
    const cfg = loadConfig();
    expect(cfg.elements.inhibition.name).toBe('청각 기반 억제력');
    expect(cfg.elements.inhibition.category).toBe('주의 통제');
    expect(cfg.elements.working_memory.category).toBe('주의 속 정보 유지');
  });
});

describe('가짜 가중치는 앱 코드와 빌드에 들어가지 않는다', () => {
  const walk = (dir) =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? walk(p) : [p];
    });

  it('src/ 의 어떤 파일도 tests/ 나 fake 가중치를 참조하지 않는다', () => {
    for (const file of walk('src').filter((f) => /\.(js|css|html|json)$/.test(f))) {
      const text = readFileSync(file, 'utf-8');
      expect(text, file).not.toMatch(/fake_weights|tests\/fixtures|\.\.\/tests/);
    }
  });
});
