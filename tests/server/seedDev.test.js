// The dev seed (tools/seedDev): works on an empty database, refuses one that has users, and its fixed accounts can log in and read synthetic records.
import { describe, expect, it } from 'vitest';
import { openDb } from '../../server/db.js';
import { createServices } from '../../server/services.js';
process.env.AUDHAT_DEV_PASSWORD ||= 'test-only-' + Math.random().toString(36).slice(2, 12);
import { DEV_ACCOUNTS, seedDev } from '../../tools/seedDev/seedData.js';
import { dictationChips, instructionTimeline, songTimeline, voiceMap } from '../../src/counselor/frame/visuals.js';

describe('seedDev', () => {
  it('builds the dev accounts in the new scheme: an admin, two experts, clients with caregivers (some signed up with names, some not), synthetic records for client 1 only', async () => {
    const db = openDb(':memory:');
    const r = await seedDev({ db });
    expect(r.accounts.map((a) => a.code)).toEqual(['A-0001', 'E-0001', 'E-0002', 'C-0001', 'CG-0001', 'C-0002', 'CG-0002', 'C-0003', 'CG-0003', 'C-0004', 'CG-0004', 'C-0005', 'CG-0005']);
    expect(r.recordCount).toBe(23);
    const svc = createServices({ db });
    const as = async (code, mode) => ({ ...(await svc.userByCode(code)), mode });
    const expert1 = await svc.userByCode('E-0001');
    const versions = await svc.listVersions('DESIGNER', expert1.id);
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({ version: 1, active: true, authorCode: 'E-0001' });
    const kid = await as('C-0001', 'client');
    const used = await svc.mySettings(kid);
    expect(used.settingsUsed).toMatchObject({ ownerType: 'DESIGNER', ownerId: 'E-0001', version: 1, isActive: true });
    expect(Object.keys(used.document.exampleCells ?? {}).length).toBeGreaterThan(0); // every preset number is marked as an example
    for (const a of Object.values(DEV_ACCOUNTS)) expect((await svc.login({ loginId: a.loginId, password: a.password })).user.loginId).toBe(a.loginId);
    // expert 1 issued clients 1-3; expert 2 issued 4-5 and is linked to client 1 by the admin (counselor mode only)
    expect((await svc.listSubjects(await as('E-0001', 'counselor'))).map((x) => x.code).sort()).toEqual(['C-0001', 'C-0002', 'C-0003']);
    expect((await svc.listSubjects(await as('E-0002', 'designer'))).map((x) => x.code).sort()).toEqual(['C-0004', 'C-0005']);
    expect((await svc.listSubjects(await as('E-0002', 'counselor'))).map((x) => x.code).sort()).toEqual(['C-0001', 'C-0004', 'C-0005']);
    const own = (await svc.listOwnClients(await as('E-0001', 'issuer'))).clients;
    expect(own.map((c) => [c.code, c.status, c.caregiver.code, c.caregiver.status, c.profile?.name ?? null])).toEqual([
      ['C-0001', 'active', 'CG-0001', 'active', '가상 내담자 하나'], ['C-0002', 'active', 'CG-0002', 'invited', '가상 내담자 둘'], ['C-0003', 'invited', 'CG-0003', 'invited', null]]);
    expect((await svc.myRecords(kid)).records.length).toBe(23);
    expect((await svc.myRecords(await as('C-0002', 'client'))).records.length).toBe(0);
  });
  it('the synthetic raw day gives the four counselor activity views real data (and is marked synthetic)', async () => {
    const db = openDb(':memory:'); await seedDev({ db });
    const recs = (await createServices({ db }).myRecords({ ...(await createServices({ db }).userByCode('C-0001')), mode: 'client' })).records.map((x) => x.record ?? x);
    const day = recs.filter((r) => String(r.id).startsWith('SYN-RAW'));
    expect(day).toHaveLength(5); expect(day.every((r) => /not a real participant/.test(r.data.synthetic))).toBe(true);
    const by = (a) => day.find((r) => r.activityId === a);
    const song = songTimeline(by('song_word')); expect(song.available).toBe(true); expect(song.trials).toHaveLength(2); expect(new Set(song.trials.flatMap((t) => t.presses.map((p) => p.kind)))).toEqual(new Set(['hit', 'late', 'repeat', 'stray', 'other']));
    expect(voiceMap(by('voice_reaction')).trials).toHaveLength(3);
    expect(instructionTimeline(by('instruction_key')).trials).toHaveLength(4);
    const d = dictationChips(by('dictation')); expect(d.trials).toHaveLength(3); expect(d.errorCount).toBeGreaterThan(0);
  });
  it('refuses a database that already has users', async () => {
    const db = openDb(':memory:');
    await seedDev({ db });
    await expect(seedDev({ db })).rejects.toThrow(/이미 계정/);
  });
});
