import { describe, expect, it, vi } from 'vitest';
import { acquireConfirmedSnapshot, heartbeatConflicts } from './editorSnapshot';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

describe('editor snapshot coordination', () => {
  it('reads the confirmed snapshot after the lease, not the earlier GET body', async () => {
    const lease = deferred<{ lease_token: string; version: number }>();
    const read = vi.fn(async () => ({ version: 2, data: 'saved by another session' }));
    const opening = acquireConfirmedSnapshot(() => lease.promise, read, vi.fn());
    expect(read).not.toHaveBeenCalled();
    lease.resolve({ lease_token: 'token', version: 2 });
    const result = await opening;
    expect(result.snapshot).toEqual({ version: 2, data: 'saved by another session' });
    expect(result.lease.version).toBe(result.snapshot.version);
  });

  it('releases the lease and rejects a mismatched snapshot', async () => {
    const release = vi.fn(async () => undefined);
    await expect(acquireConfirmedSnapshot(async () => ({ lease_token: 'token', version: 2 }), async () => ({ version: 3, data: 'newer' }), release)).rejects.toMatchObject({ name: 'SnapshotConflict' });
    expect(release).toHaveBeenCalledWith('token');
  });

  it('waits for an in-flight save and ignores an older delayed heartbeat', async () => {
    let version = 1;
    const save = deferred<void>();
    const result = heartbeatConflicts(2, save.promise, () => version);
    version = 2;
    save.resolve();
    expect(await result).toBe(false);
    version = 3;
    expect(await heartbeatConflicts(2, Promise.resolve(), () => version)).toBe(false);
    expect(version).toBe(3);
    expect(await heartbeatConflicts(4, Promise.resolve(), () => version)).toBe(true);
  });
});
