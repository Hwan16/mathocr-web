// auth-helper 의 Bearer 토큰 확인 — world.bearerUsers 에 있는 토큰만 통과.
export function createClient(_url, _key, options) {
  const token = String(options?.global?.headers?.Authorization ?? "").replace(/^Bearer /, "");
  return {
    auth: {
      getUser: async () => ({ data: { user: globalThis.__webWorld.bearerUsers.get(token) ?? null } }),
    },
  };
}
