// 라우트 없이 확인하는 작은 규칙 — 출처 허용 목록·접속 주소 묶기.

import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

import { allowedWebOrigins, isAllowedWebOrigin } from "../origin.ts";

register("./test-support/loader.mjs", import.meta.url);
const { clientIp } = await import("./http.ts");

const saved = { node: process.env.NODE_ENV, extra: process.env.WEB_CONVERT_EXTRA_ORIGINS };
afterEach(() => {
  for (const [key, value] of [
    ["NODE_ENV", saved.node],
    ["WEB_CONVERT_EXTRA_ORIGINS", saved.extra],
  ] as const) {
    if (value === undefined) delete (process.env as Record<string, string>)[key];
    else (process.env as Record<string, string>)[key] = value;
  }
});

const headers = (init: Record<string, string>) => new Headers(init);

test("운영에서는 localhost 를 받지 않고, 추가 출처는 env 로만", () => {
  (process.env as Record<string, string>).NODE_ENV = "production";
  delete process.env.WEB_CONVERT_EXTRA_ORIGINS;
  assert.deepEqual(allowedWebOrigins(), ["https://mathocr.ai.kr", "https://www.mathocr.ai.kr"]);
  assert.equal(isAllowedWebOrigin(headers({ origin: "http://localhost:3000" })), false);
  assert.equal(isAllowedWebOrigin(headers({ origin: "https://www.mathocr.ai.kr" })), true);
  assert.equal(isAllowedWebOrigin(headers({ origin: "https://mathocr.ai.kr.evil.example" })), false);
  process.env.WEB_CONVERT_EXTRA_ORIGINS = " https://preview.example.app/ ,";
  assert.equal(isAllowedWebOrigin(headers({ origin: "https://preview.example.app" })), true);
});

test("Origin 이 없으면 거절, Sec-Fetch-Site 는 있으면 same-origin 만", () => {
  assert.equal(isAllowedWebOrigin(headers({})), false);
  assert.equal(isAllowedWebOrigin(headers({ origin: "https://mathocr.ai.kr", "sec-fetch-site": "same-origin" })), true);
  assert.equal(isAllowedWebOrigin(headers({ origin: "https://mathocr.ai.kr", "sec-fetch-site": "none" })), false);
});

test("접속 주소: IPv4 는 그대로, ::ffff 는 벗기고, IPv6 는 /64 로 묶는다", () => {
  const ip = (value: string) => clientIp(headers({ "x-forwarded-for": value }));
  assert.equal(ip("211.36.1.10, 10.0.0.1"), "211.36.1.10");
  assert.equal(ip("::ffff:211.36.1.10"), "211.36.1.10");
  assert.equal(ip("::FFFF:d324:010a"), "211.36.1.10");
  assert.equal(ip("2001:db8:12:34::1"), "2001:db8:12:34::/64");
  assert.equal(ip("2001:0DB8:0012:0034:ffff:ffff:ffff:ffff"), "2001:db8:12:34::/64");
  assert.equal(ip("[2001:db8::5]"), "2001:db8:0:0::/64");
  assert.equal(ip("fe80::1%eth0"), "fe80:0:0:0::/64");
  assert.equal(ip("64:ff9b::211.36.1.10"), "64:ff9b:0:0::/64");
  assert.notEqual(ip("2001:db8:12:35::1"), ip("2001:db8:12:34::1"));
  assert.equal(clientIp(headers({ "x-real-ip": "::1" })), "0:0:0:0::/64");
  assert.equal(clientIp(headers({})), "unknown");
  assert.equal(ip("not-an-ip"), "not-an-ip");
});
