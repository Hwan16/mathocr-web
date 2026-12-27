export async function markProviderOutage(detail) {
  globalThis.__webWorld.outage.marked.push(detail);
}

export async function notifyConversionStopped(input) {
  globalThis.__webWorld.outage.notified.push(input);
}
