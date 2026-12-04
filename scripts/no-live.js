// Stands in for the live-update client in the offline, single-file build.
export function createRealtimeClient() {
  throw new Error('Live updates are not part of this build.');
}
