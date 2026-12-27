// 마이페이지(/dashboard) — 서버에서 웹 변환 스위치를 읽어 화면 아래로 내려 준다(상단 [새 시험지 변환] 버튼을 보일지, 2026-12-26 F5).
// 홈(/)·/start 와 같은 방식이다: 60초마다 다시 만든다(ISR) — 스위치를 켜거나 끄면 늦어도 1~2분 안에 버튼이 나타나거나 사라진다.
// 꺼져 있거나 상태를 못 읽으면 닫힘(버튼 없음) — isWebEntryOpen 의 규칙 그대로. 화면(page.tsx)은 client 컴포넌트라 context 로 받는다.
import { WebEntryProvider } from "@/components/WebEntryProvider";
import { isWebEntryOpen } from "@/lib/web-entry";

export const revalidate = 60;

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  return <WebEntryProvider open={await isWebEntryOpen()}>{children}</WebEntryProvider>;
}
