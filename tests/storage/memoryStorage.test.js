import { describe, it, expect } from 'vitest';
import { createMemoryStorage } from '../../src/storage/index.js';
import { runStorageContract } from './contract.js';

runStorageContract('in-memory', createMemoryStorage);

describe('in-memory specifics', () => {
  it('ids are made by the storage when missing', async () => {
    const s = createMemoryStorage();
    const id = await s.saveRecord({ userId: 'u', activityId: 'a', recordedAt: '2026-11-18T09:00:00.000Z', data: {} });
    expect(id).toMatch(/^mem-\d+$/);
  });
});
