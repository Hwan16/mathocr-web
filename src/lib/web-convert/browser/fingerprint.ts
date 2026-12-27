// 서버에 보낼 문제 사진의 지문(설계서 §1-3).
// start 에 보낸 SHA-256 과 problem 에 보내는 사진의 바이트가 한 글자라도 다르면 서버가 거절한다
// (image_mismatch). 그래서 자른 뒤 크기를 맞춘 '최종 바이트' 하나를 만들어 두고, 지문과 전송(재시도 포함)
// 모두 그 바이트에서 만든다.

/** 소문자 16진수 64자. Web Crypto 는 https·localhost 에서만 된다. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** 한 번에 넘기는 인자 수를 나눠 base64 로(큰 배열을 통째로 펼치면 스택이 넘친다). */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}
