type SnapshotWithExists = {
  exists: boolean | (() => boolean);
};

// React Native Firebase exposes exists() while the Firebase web compat SDK
// exposes exists as a boolean. The shared UI has to support both shapes.
export function snapshotExists(snapshot: SnapshotWithExists) {
  return typeof snapshot.exists === 'function'
    ? snapshot.exists()
    : snapshot.exists;
}
