// 개별 설계 서버 부분: 참가자별 활동 선택(덧붙이기 버전 + 사용 지정). 쓰기 = 그 참가자의 담당 설계자만, 읽기 = 그 설계자와 관리자, 참가자는 자기 것(사용 중)만.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDb, MIGRATIONS } from '../../server/db.js';
import { buildWorld } from './world.js';

let w;
beforeAll(async () => { w = await buildWorld(); }, 60000);
afterAll(async () => { await w?.s.close(); });
const base = (code = w.S1.code) => `/subjects/${code}/plan`;
const doc = (over = {}) => ({ document: { schemaVersion: 1, activities: ['dictation', 'song_word'], rule: 'none', ...over }, note: '첫 선택' });
const audit = () => JSON.stringify(w.s.db.prepare('SELECT actor, action, target, role FROM audit_log ORDER BY id').all());

describe('access (default deny)', () => {
  it('only the participant\'s own designer writes; that designer and the admin read; the participant reads their own one in use; everybody else is refused', async () => {
    expect((await w.D1.c.post(`${base()}/versions`, doc())).status).toBe(201);
    expect((await w.D1.c.post(`${base()}/versions/1/activate`)).status).toBe(200);
    expect((await w.D1.c.get(`${base()}/versions`)).status).toBe(200); expect((await w.D1.c.get(base())).status).toBe(200); expect((await w.D1.c.get(`${base()}/versions/1`)).status).toBe(200);
    expect((await w.A.c.get(`${base()}/versions`)).status).toBe(200); expect((await w.A.c.get(base())).status).toBe(200); expect((await w.A.c.get(`${base()}/versions/1`)).status).toBe(200);
    expect((await w.A.c.post(`${base()}/versions`, doc())).status).toBe(403); // the admin reads, never writes
    expect((await w.A.c.post(`${base()}/versions/1/activate`)).status).toBe(403);
    for (const who of ['D2', 'C1', 'C2', 'S1', 'S2']) {
      expect((await w[who].c.get(`${base()}/versions`)).status, `list ${who}`).toBe(403); expect((await w[who].c.get(base())).status, `get ${who}`).toBe(403);
      expect((await w[who].c.post(`${base()}/versions`, doc({ activities: ['dictation'] }))).status, `post ${who}`).toBe(403); expect((await w[who].c.post(`${base()}/versions/1/activate`)).status, `activate ${who}`).toBe(403);
    }
    expect((await w.anon.c.get(base())).status).toBe(401); expect((await w.anon.c.post(`${base()}/versions`, doc())).status).toBe(401);
    expect((await w.D1.c.get(`/subjects/${w.S2.code}/plan`)).status).toBe(403); // another designer's participant
    expect((await w.D1.c.post(`/subjects/${w.S2.code}/plan/versions`, doc())).status).toBe(403);
    expect((await w.D1.c.get(`/subjects/${w.A.code}/plan`)).status).toBe(403); // not a participant code
  });
  it('/my/plan: a participant gets only their own plan in use (nothing = null); designers, counselors and anonymous get nothing', async () => {
    expect((await w.S1.c.get('/my/plan')).body).toMatchObject({ version: 1, document: { activities: ['song_word', 'dictation'], rule: 'none' } });
    expect((await w.S2.c.get('/my/plan')).body).toEqual({ version: null, document: null }); // nothing selected: today's behavior
    for (const who of ['D1', 'C1', 'A']) expect((await w[who].c.get('/my/plan')).status, who).toBe(403);
    expect((await w.anon.c.get('/my/plan')).status).toBe(401);
  });
});

describe('append-only versions', () => {
  it('every save is a NEW version; the one in use does not change until activated; rows cannot be updated or deleted', async () => {
    const b = await w.D1.c.post(`${base()}/versions`, doc({ activities: ['recall_answer'], rule: 'difficulty' }));
    expect(b.body.version).toBe(2);
    let list = (await w.D1.c.get(`${base()}/versions`)).body.versions; expect(list.map((v) => [v.version, v.active])).toEqual([[1, true], [2, false]]);
    expect((await w.S1.c.get('/my/plan')).body.version).toBe(1); // saving did not change what the participant uses
    expect((await w.D1.c.post(`${base()}/versions/2/activate`)).body.version).toBe(2);
    list = (await w.D1.c.get(base() + '/versions')).body.versions; expect(list.find((v) => v.active).version).toBe(2); expect(list[1].authorCode).toBe(w.D1.code);
    expect((await w.D1.c.get(`${base()}/versions/1`)).body.document.activities).toEqual(['song_word', 'dictation']); // the old version is still there
    expect((await w.D1.c.post(`${base()}/versions/9/activate`)).status).toBe(404);
    expect(() => w.s.db.prepare("UPDATE subject_plans SET note = 'x'").run()).toThrow(/immutable/); expect(() => w.s.db.prepare('DELETE FROM subject_plans').run()).toThrow(/immutable/);
  });
  it('validation: unknown / duplicate / empty activities, bad rule and extra body keys are refused (422)', async () => {
    for (const bad of [{ activities: [] }, { activities: ['nope'] }, { activities: ['dictation', 'dictation'] }, { rule: 'x' }, { schemaVersion: 2 }]) expect((await w.D1.c.post(`${base()}/versions`, doc(bad))).status, JSON.stringify(bad)).toBe(422);
    expect((await w.D1.c.post(`${base()}/versions`, { document: doc().document, extra: 1 })).status).toBe(422);
  });
});

describe('audit and privacy', () => {
  it('plan.create / plan.activate are logged with account codes only (no activity list, no note text, no login id)', () => {
    const a = audit();
    expect(a).toContain('"action":"plan.create"'); expect(a).toContain('"action":"plan.activate"'); expect(a).toContain(`"target":"${w.S1.code}#1"`); expect(a).toContain('"role":"designer"');
    expect(a).not.toMatch(/dictation|song_word|첫 선택|designer\.one|subject\.one/);
  });
});

describe('migration', () => {
  it('opens an OLD database (without the plan tables) and adds them; the migration is listed', () => {
    expect(MIGRATIONS.some((m) => m.id === '2026-12-subject-plans')).toBe(true);
    const db = openDb(':memory:'); // a fresh database already has the tables
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name IN ('subject_plans','subject_plan_active')").all()).toHaveLength(2);
    db.exec('DROP TRIGGER subject_plans_no_update; DROP TRIGGER subject_plans_no_delete; DROP TABLE subject_plans; DROP TABLE subject_plan_active; DELETE FROM schema_migrations WHERE id = \'2026-12-subject-plans\'');
    MIGRATIONS.find((m) => m.id === '2026-12-subject-plans').up(db);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name IN ('subject_plans','subject_plan_active')").all()).toHaveLength(2);
    MIGRATIONS.find((m) => m.id === '2026-12-subject-plans').up(db); // safe to run again
  });
});
