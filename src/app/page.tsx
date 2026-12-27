// 홈(/) — 서버에서 웹 변환 스위치를 읽어 화면(HomeClient)에 넘긴다. /start 와 같은 방식이다.
// 60초마다 다시 만든다(ISR): 스위치를 켜거나 끄면 늦어도 1~2분 안에 홈의 웹 입구가 나타나거나 사라진다.
// (60초가 지난 뒤 첫 방문이 새로 만들기를 시작하고, 그다음 방문부터 바뀐 화면이 보인다.)
// 요청마다 DB 를 읽지 않고, 화면이 열린 뒤 깜빡이며 바뀌지 않는다. 꺼져 있거나 상태를 못 읽으면 웹 입구가 생기기 전 홈이다.
// (홈의 metadata 는 layout.tsx 가 맡는다 — 이 파일에는 없다.)
import { isWebEntryOpen } from "@/lib/web-entry";
import HomeClient from "./HomeClient";

export const revalidate = 60;

// 사업자 정보 (전자상거래법 제10조 표시 의무).
// 사업자등록·통신판매업 신고 완료 후 아래 값을 채우고 SHOW_BUSINESS_INFO 를
// true 로 바꾸면 푸터에 노출된다. (미등록 상태에서는 노출하지 않는다.)
// ⚠️ 이 값은 계속 이 파일에 둔다 — 처리방침 시험(privacy/contact.test.ts)이 이 파일을 읽어
//    전화번호·보호책임자를 처리방침 제11조와 대조한다. 처리방침 쪽 주석(privacy/page.tsx)도 이 경로를 가리킨다.
const SHOW_BUSINESS_INFO = true;
const BUSINESS_INFO = {
  company: "환희에듀테크랩", // 상호
  ceo: "김기환", // 대표자명
  privacyOfficer: "김기환", // 개인정보 보호책임자
  bizRegNo: "880-61-00784", // 사업자등록번호
  mailOrderNo: "2026-인천연수구-1787", // 통신판매업 신고번호
  address: "인천광역시 연수구 송도문화로84번길 24, 206동 201호", // 사업장 주소
  phone: "010-4552-5994", // 전화번호
  email: "aimathocr.official@gmail.com",
};

export default async function Home() {
  return <HomeClient webOpen={await isWebEntryOpen()} business={SHOW_BUSINESS_INFO ? BUSINESS_INFO : null} />;
}
