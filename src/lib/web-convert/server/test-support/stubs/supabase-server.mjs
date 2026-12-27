// 쿠키 세션 클라이언트 — 로그인한 쿠키 사용자는 world.cookieUser.
// signUp: 받은 인자를 world.signUps 에 기록하고 오류로 답한다 — 가입 라우트가 그 뒤(프로필 대기·프로모션·동의 기록) 일을 하지 않고
// 400 으로 끝나게 해서, 라우트가 signUp 에 넘기는 값(emailRedirectTo 등)만 본다.
export async function createClient() {
  return {
    auth: {
      getUser: async () => ({ data: { user: globalThis.__webWorld.cookieUser } }),
      signUp: async (args) => {
        globalThis.__webWorld.signUps.push(args);
        return { data: { user: null }, error: { message: "stub: signUp" } };
      },
    },
  };
}
