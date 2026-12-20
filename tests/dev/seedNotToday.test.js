// The dev seed never dates a synthetic record on today's date, at any time of day: dev.kid1 and dev.kid2 both start the day clean.
process.env.AUDHAT_DEV_PASSWORD ||= 'test-only-' + Math.random().toString(36).slice(2, 12);
import { describe, expect, it } from 'vitest';
import { openDb } from '../../server/db.js';
import { seedDev } from '../../tools/seedDev/seedData.js';

const day = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

describe('seedDev dates', () => {
  for (const hour of [0, 1, 2, 3, 12, 23]) {
    it(`no record is dated today when seeded at ${hour}:30 (local day)`, async () => {
      const now = () => new Date(2026, 11, 10, hour, 30, 0);
      const db = openDb(':memory:');
      await seedDev({ db, now });
      const rows = db.prepare('SELECT raw FROM records').all().map((r) => JSON.parse(r.raw));
      expect(rows.length).toBeGreaterThan(10);
      const today = day(now());
      const dated = rows.flatMap((r) => [day(new Date(r.recordedAt)), r.data?.day].filter(Boolean));
      expect(dated).not.toContain(today);
      expect(dated.every((d) => d < today)).toBe(true);
      db.close();
    });
  }
});
