type Lease = { lease_token: string; version: number };
type VersionedSnapshot = { version: number };

// Read after acquiring the lease, and accept only a confirmed body/version pair.
export async function acquireConfirmedSnapshot<L extends Lease, S extends VersionedSnapshot>(
  acquire: () => Promise<L>,
  read: () => Promise<S>,
  release: (token: string) => Promise<unknown>,
): Promise<{ lease: L; snapshot: S }> {
  const lease = await acquire();
  try {
    const snapshot = await read();
    if (snapshot.version !== lease.version) {
      const conflict = new Error('Lease and snapshot versions differ');
      conflict.name = 'SnapshotConflict';
      throw conflict;
    }
    return { lease, snapshot };
  } catch (error) {
    await release(lease.lease_token).catch(() => undefined);
    throw error;
  }
}

export async function heartbeatConflicts(
  heartbeatVersion: number,
  pendingSaves: Promise<unknown>,
  currentVersion: () => number,
): Promise<boolean> {
  await pendingSaves;
  return heartbeatVersion > currentVersion();
}
