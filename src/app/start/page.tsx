// 시작 안내(/start) — 서버에서 웹 변환 스위치를 읽어 화면(StartClient)에 넘긴다.
// 60초마다 다시 만든다(ISR): 스위치를 켜거나 끄면 늦어도 1~2분 안에 버튼이 나타나거나 사라진다.
// (60초가 지난 뒤 첫 방문이 새로 만들기를 시작하고, 그다음 방문부터 바뀐 화면이 보인다.)
import { isWebEntryOpen } from "@/lib/web-entry";
import StartClient from "./StartClient";

export const revalidate = 60;

export default async function StartPage() {
  return <StartClient webOpen={await isWebEntryOpen()} />;
}
