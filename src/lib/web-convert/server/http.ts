// 웹 변환 라우트 공통 — 응답 모양(설계서 부록 B: { code, error, … })과 요청 읽기.

import { isIPv6 } from "node:net";
import { NextResponse } from "next/server";

import { WEB_MAX_IMAGE_BASE64_LENGTH } from "../limits.ts";

export function webError(
  status: number,
  code: string,
  message: string,
  extra: Record<string, unknown> = {},
  headers?: HeadersInit
) {
  return NextResponse.json({ error: message, code, ...extra }, { status, headers });
}

// 화면에 그대로 띄우는 고정 문구(공급자 원문·모델명은 싣지 않는다)
export const WEB_MESSAGES = {
  unauthorized: "로그인이 필요합니다.",
  origin: "허용되지 않은 요청입니다.",
  disabled: "웹 변환이 잠시 중단됐습니다. 잠시 후 다시 시도해주세요.",
  badBody: "요청 형식이 올바르지 않습니다.",
  rate: "잠시 후 다시 시도해주세요. (분당 시도 횟수 초과)",
  tooLarge: "이미지 크기가 너무 큽니다.",
  expired: "이용 기간이 만료되었습니다. 충전 후 다시 시도해주세요.",
  datacenterIp: "접속 환경(VPN 등)에서는 웹 무료 변환을 이용할 수 없습니다. VPN을 끄거나 충전해 주세요.",
  ipDaily: "이 네트워크에서 오늘 웹 무료 변환이 많았어요. 내일 다시 하거나 충전해 주세요.",
  // 2026-12-26 사용자 승인(2026-12-14 W10 문구 승인 때 함께 확정하기로 한 문구)
  userDaily: "오늘은 무료 변환을 더 시작할 수 없어요. 내일 다시 해 주세요.",
  webFreeCostCap: "오늘 웹 무료 변환 이용량이 많아 잠시 닫혔어요. 내일 다시 하거나 충전해 주세요.",
  paidCheckFailed: "계정 정보를 확인하지 못했습니다. 잠시 후 다시 시도해주세요.",
  costCap: "일일 처리 한도에 도달했습니다. 내일 다시 시도해주세요.",
  notFound: "찾을 수 없는 변환입니다.",
  serverError: "일시적인 문제가 발생했습니다. 잠시 후 다시 시도해주세요.",
  serverConfig: "서버 설정에 문제가 있습니다. 잠시 후 다시 시도해주세요.",
} as const;

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 로그인 라우트와 같은 방식(x-forwarded-for 첫 값 → x-real-ip). IP 를 모르면 "unknown" 한 칸으로 센다.
 *  하루 상한의 키로 쓰는 값이라 IPv6 는 /64 로 묶는다. */
export function clientIp(headers: Headers): string {
  const first = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return normalizeClientIp(first || headers.get("x-real-ip")?.trim() || "unknown");
}

/** IPv6 는 한 회선이 /64 를 통째로 받으므로 /64 로 묶는다(끝자리만 바꿔 상한을 피하지 못하게).
 *  IPv4 가 담긴 꼴(::ffff:a.b.c.d)은 IPv4 로 벗긴다. IPv6 가 아니면 그대로.
 *  데이터센터 판정(isDatacenterIp)은 IPv4 목록뿐이라 IPv6 는 지금처럼 통과한다. */
function normalizeClientIp(raw: string): string {
  const address = raw.replace(/^\[|\]$/g, "").split("%")[0];
  if (!isIPv6(address)) return raw;
  const parts = ipv6Groups(address);
  if (parts.slice(0, 5).every((part) => part === 0) && parts[5] === 0xffff) {
    return [parts[6] >> 8, parts[6] & 255, parts[7] >> 8, parts[7] & 255].join(".");
  }
  return `${parts.slice(0, 4).map((part) => part.toString(16)).join(":")}::/64`;
}

/** 형식이 확인된 IPv6 주소 → 16비트 8칸 */
function ipv6Groups(address: string): number[] {
  // 끝에 점 표기 IPv4 가 붙은 꼴은 16진수 두 칸으로 바꾼다
  const text = address.replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/, (_all, a, b, c, d) =>
    [(Number(a) << 8) | Number(b), (Number(c) << 8) | Number(d)].map((n) => n.toString(16)).join(":")
  );
  const [head, tail] = text.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const zeros = tail === undefined ? 0 : 8 - left.length - right.length;
  return [...left, ...Array<string>(zeros).fill("0"), ...right].map((group) => parseInt(group, 16));
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 본문이 JSON 이 아니면 undefined. Content-Type 과 무관하게 읽는다(sendBeacon 은 text/plain). */
export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

/** 엄격한 base64 해석 — 글자·길이(4의 배수)·끝 '=' 규칙이 어긋나면 null.
 *  Node 의 관대한 디코더는 섞인 글자를 건너뛰므로, 지문을 재는 바이트와 AI 가 받는 바이트가 달라지지 않게 먼저 거른다. */
export function decodeStrictBase64(data: string): Buffer | null {
  if (data.length === 0 || data.length % 4 !== 0) return null;
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data)) return null;
  const bytes = Buffer.from(data, "base64");
  return bytes.length > 0 ? bytes : null;
}

export type WebImageCheck =
  | { ok: true; mediaType: string; bytes: Buffer }
  | { ok: false; status: 400 | 413 };

// 파일 첫 바이트 — 이름만 이미지인 데이터를 유료 호출에 넘기지 않는다
const IMAGE_SIGNATURES: Record<string, readonly number[]> = {
  "image/png": [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  "image/jpeg": [0xff, 0xd8, 0xff],
};

/** 요청의 image { media_type, data } 검사. 허용 형식은 부르는 쪽이 정한다. */
export function checkWebImage(image: unknown, allowedTypes: readonly string[]): WebImageCheck {
  if (
    !isRecord(image) ||
    typeof image.media_type !== "string" ||
    !allowedTypes.includes(image.media_type) ||
    typeof image.data !== "string"
  ) {
    return { ok: false, status: 400 };
  }
  if (image.data.length > WEB_MAX_IMAGE_BASE64_LENGTH) return { ok: false, status: 413 };
  const bytes = decodeStrictBase64(image.data);
  const signature = IMAGE_SIGNATURES[image.media_type];
  if (!bytes || !signature?.every((byte, i) => bytes[i] === byte)) return { ok: false, status: 400 };
  return { ok: true, mediaType: image.media_type, bytes };
}
