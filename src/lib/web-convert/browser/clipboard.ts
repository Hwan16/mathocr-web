// 클립보드에 글자 복사 — 됐을 때만 true. iOS 사파리는 비동기 뒤에 사용자 동작(제스처)이 풀려 거절하기도 한다.

export async function copyText(text: string, nav: { clipboard?: { writeText?: (text: string) => Promise<void> | void } } | undefined = typeof navigator === "undefined" ? undefined : navigator): Promise<boolean> {
  const write = nav?.clipboard?.writeText;
  if (typeof write !== "function") return false;
  try {
    await write.call(nav!.clipboard, text);
    return true;
  } catch {
    return false;
  }
}
