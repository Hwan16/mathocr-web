// 충전 완료(/charge/success) — 서버에서 웹 변환 스위치를 읽어 화면 아래로 내려 준다([웹에서 이어서 변환하기]를 보일지, 2026-12-26 F6 수정 라운드 1).
// 홈(/)·/start·/dashboard 와 같은 판정(isWebEntryOpen — 환경 스위치·DB 스위치, 못 읽으면 닫힘)이라 다른 입구와 어긋나지 않는다.
// 예전에는 이 화면이 마운트 때 /api/web-convert/me 를 불러 enabled 를 읽었다 — 그 응답은 DB 오류에 '열림'(fail-open)이라 다른 입구보다 느슨했고,
// 결제 승인과 동시에 불리는 호출이기도 했다. 이제 이 화면은 어떤 변환 API 도 부르지 않는다. 결제 승인 코드(page.tsx)는 건드리지 않는다.
// 60초마다 다시 만든다(ISR) — 스위치를 켜거나 끄면 늦어도 1~2분 안에 버튼이 나타나거나 사라진다. 화면(page.tsx)은 client 컴포넌트라 context 로 받는다.
import { WebEntryProvider } from "@/components/WebEntryProvider";
import { isWebEntryOpen } from "@/lib/web-entry";

export const revalidate = 60;

export default async function ChargeSuccessLayout({ children }: { children: React.ReactNode }) {
  return <WebEntryProvider open={await isWebEntryOpen()}>{children}</WebEntryProvider>;
}
