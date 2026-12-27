export function isDatacenterIp(ip) {
  return globalThis.__webWorld.datacenterIps.has(ip);
}
