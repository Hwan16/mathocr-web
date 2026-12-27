export async function claimSignupCredits(user) {
  globalThis.__webWorld.signupClaims.push(user.id);
}
