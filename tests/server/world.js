// A small world used by the permission / records tests. The admin makes EXPERTS (accounts with the three modes 계정 발급 / 설계자 / 상담자); a name says which mode the test uses by default
// (`c.mode`): D1, D2 designer; C1, C2 counselor; M = designer (it also acts as counselor / issuer when a test asks for it). A CLIENT is issued by an expert in issuer mode and comes with a caregiver:
// S1 (issued by D1, linked to C1 by the admin; its caregiver CG1 has signed up), S2 (D2; M linked by the admin), S3 (M). The issuing expert is the owner AND a counselor link of its client.
import { makeServer, rec } from './helpers.js';

export async function buildWorld(opts) {
  const s = makeServer(opts);
  const A = { c: await s.admin(), name: 'admin', code: 'A-0001' }; // the first account of a fresh database
  const mk = async (name, roles, loginId) => ({ name, ...(await s.account(A.c, roles, loginId)) });
  const D1 = await mk('D1', ['designer'], 'designer.one'); const D2 = await mk('D2', ['designer'], 'designer.two');
  const C1 = await mk('C1', ['counselor'], 'counselor.one'); const C2 = await mk('C2', ['counselor'], 'counselor.two');
  const M = await mk('M', ['designer', 'counselor'], 'multi.role');
  const sub = async (name, owner, loginId, caregiverLoginId) => ({ name, ...(await s.account(A.c, null, loginId, { subject: true, ownerDesignerCode: owner.code, caregiverLoginId })) });
  const S1 = await sub('S1', D1, 'subject.one', 'caregiver.one'); const S2 = await sub('S2', D2, 'subject.two'); const S3 = await sub('S3', M, 'subject.three');
  await A.c.post(`/subjects/${S1.code}/counselors`, { counselorCode: C1.code });
  await A.c.post(`/subjects/${S2.code}/counselors`, { counselorCode: M.code });
  for (const [x, id] of [[S1, 'u1'], [S2, 'u2'], [S3, 'u3']]) await x.c.post('/records', { record: rec(id) });
  const anon = { name: 'anon', c: s.client('9.9.9.9') };
  const CG1 = { name: 'CG1', code: S1.caregiver.code, c: S1.caregiver.c };
  return { s, A, D1, D2, C1, C2, M, S1, S2, S3, CG1, anon };
}
