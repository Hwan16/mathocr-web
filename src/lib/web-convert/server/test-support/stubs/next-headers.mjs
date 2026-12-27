// headers() = 지금 처리 중인 요청의 헤더(world.ts 의 invoke 가 AsyncLocalStorage 에 넣는다).
export async function headers() {
  const store = globalThis.__webWorld.requestHeaders.getStore();
  if (!store) throw new Error("headers() outside a request");
  return store;
}
