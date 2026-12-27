// Windows 프로그램 화면 목업 — placeholder 아님, 의도된 디자인(사용자 결정 2026-07-11).
// 실제 스크린샷은 하단 가이드·쇼케이스 섹션에 충분해서 깔끔한 목업으로 유지. 실사진으로 교체하지 말 것 — 앱 UI가 크게 바뀌면 목업 디테일만 동기화.
// 12-27: 웹 변환이 열리면 홈 첫 화면은 '웹에서 올리는 화면'이 되어, 이 프로그램 창은 다운로드 구역으로 옮겼다. 닫힘일 때는 첫 화면에 그대로 쓴다
// (같은 컴포넌트라 닫힘 홈의 HTML 은 바뀌지 않는다 — home-entry.test.ts 가 옛 홈 전체 HTML 과 글자 단위로 대조한다).

import { AnswerPanelPreview } from "@/components/AnswerToolsShowcase";

export default function ProgramWindowMock() {
  return (
    <div className="rounded-xl border border-zinc-300 bg-white shadow-[0_24px_64px_-16px_rgba(24,24,27,0.18)] overflow-hidden">
      {/* 타이틀바 */}
      <div className="flex items-center gap-2 px-4 h-9 bg-zinc-100 border-b border-zinc-200">
        <img src="/mathocr-icon.png" alt="" width={16} height={16} />
        <span className="text-[11px] text-zinc-600">
          AI MathOCR — 수학문제 PDF/이미지 → HWP 변환
        </span>
        <div className="ml-auto flex gap-3 text-zinc-400 text-[10px]">
          <span>─</span><span>□</span><span>✕</span>
        </div>
      </div>
      {/* 툴바: 파일 · 모드 토글(문제/그림/해설) · 설정 · 계정 칩 */}
      <div className="flex flex-wrap items-center gap-1.5 px-3 py-2 min-h-11 border-b border-zinc-200 bg-white">
        <span className="px-2 py-1 border border-zinc-200 rounded-md text-[10px] text-zinc-600">파일 열기</span>
        <span className="ml-1.5 px-2.5 py-1 rounded-lg bg-sky-500 text-white text-[10px] font-semibold">문제</span>
        <span className="px-2.5 py-1 rounded-lg border border-zinc-200 bg-white text-zinc-500 text-[10px]">그림</span>
        <span className="px-2.5 py-1 rounded-lg border border-zinc-200 bg-white text-zinc-500 text-[10px]">해설</span>
        {/* v2.2.0 자동 인식 — 앱 툴바와 동일 위치·그라데이션 (기능 섹션에서 상세 소개) */}
        <span className="ml-1.5 px-2.5 py-1 rounded-lg bg-gradient-to-br from-[#7C3AED] to-[#8B5CF6] text-white text-[10px] font-semibold">✨ 자동 인식</span>
        <span className="ml-1.5 px-2 py-1 border border-zinc-200 rounded-md text-[10px] text-zinc-600">설정</span>
        {/* 계정 칩: 이메일 · 크레딧 pill. 고정 날짜(유효기간)는 시간이 지나면 '지난 날짜'로 보여 뺐다(2026-12-03) */}
        <div className="ml-auto flex items-center gap-1.5 bg-zinc-100 rounded-full pl-2.5 pr-1.5 py-[3px]">
          <span className="text-[10px] font-medium text-zinc-700">teacher@naver.com</span>
          <span className="text-[10px] bg-[var(--accent)] text-white font-semibold rounded-full px-2 py-[1px]">크레딧 105</span>
        </div>
      </div>
      {/* 본문: PDF 뷰 + 우측 패널 */}
      <div className="grid grid-cols-[minmax(0,1fr)_230px] xl:grid-cols-[minmax(0,1fr)_260px] min-h-[380px]">
        <div className="relative min-w-0 p-3 xl:p-5 pb-14 xl:pb-14 bg-zinc-100/70 border-r border-zinc-200">
          <div className="bg-white border border-zinc-200 p-3 xl:p-5 h-full shadow-sm">
            {/* 문제 영역 박스 (파랑·직각) */}
            <div className="border-2 border-sky-500 p-3 mb-4 relative">
              <span className="absolute -top-2.5 left-2 bg-sky-500 text-white text-[10px] px-1.5">1</span>
              <p className="text-[12px] text-zinc-700 leading-relaxed">
                1. 방정식 <em>x</em>² − 5<em>x</em> + 6 = 0의 두 근의 합은?
              </p>
              <p className="mt-2 text-[10px] text-zinc-500">① 3 &nbsp; ② 4 &nbsp; ③ 5 &nbsp; ④ 6 &nbsp; ⑤ 7</p>
            </div>
            {/* 문제+그림 영역 */}
            <div className="border-2 border-sky-500 p-3 relative">
              <span className="absolute -top-2.5 left-2 bg-sky-500 text-white text-[10px] px-1.5">2</span>
              <p className="text-[12px] text-zinc-700 leading-relaxed mb-2">
                2. 함수 y = <em>x</em>²의 그래프에서 y = 2일 때, 양수 <em>x</em>의 값을 구하시오.
              </p>
              <div className="border-2 border-emerald-500 h-16 flex items-center justify-center relative">
                <span className="absolute -top-2.5 left-2 bg-emerald-500 text-white text-[10px] px-1.5">그림</span>
                <svg width="72" height="44" viewBox="0 0 72 44" className="text-zinc-400">
                  <path d="M4 40 L4 4 M4 40 L68 40" stroke="currentColor" strokeWidth="1.5" fill="none" />
                  <path d="M5 39 Q42 39 65 5" stroke="#7c3aed" strokeWidth="1.5" fill="none" />
                </svg>
              </div>
            </div>
          </div>
          {/* 플로팅 뷰어 컨트롤: 페이지 네비 + 줌 (실제 앱은 뷰어 하단 중앙 알약) */}
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-2 bg-white border border-zinc-200 rounded-full px-3.5 py-1.5 shadow-sm text-[10px] text-zinc-500 whitespace-nowrap">
            <span className="text-zinc-300">◀</span>
            <span className="font-semibold text-zinc-800">1</span>
            <span className="text-zinc-400">/ 12</span>
            <span>▶</span>
            <span className="text-zinc-200">│</span>
            <span className="relative inline-block w-14 h-[3px] bg-zinc-200 rounded-full">
              <span className="absolute left-[18%] -top-[4px] w-[11px] h-[11px] bg-[var(--accent)] rounded-full" />
            </span>
            <span>100%</span>
            <span className="px-1.5 py-0.5 border border-zinc-200 rounded-md text-zinc-600">맞춤</span>
          </div>
        </div>
        {/* v2.3.0: 객/주 선택 · 수식 답안 · 한글 출력 예시 */}
        <div className="min-w-0 p-2.5 xl:p-3.5 bg-white flex flex-col">
          <div className="border border-zinc-200 rounded-md px-3 py-2 text-[11px] text-zinc-400">
            시험지 명 입력 (선택)
          </div>
          <div className="mt-2.5"><AnswerPanelPreview /></div>
          <div className="flex items-center gap-1.5 mt-auto pt-2.5 text-[10px] text-zinc-500">
            <span className="px-2 py-1 border border-zinc-200 rounded-md">▲</span>
            <span className="px-2 py-1 border border-zinc-200 rounded-md">▼</span>
            <span className="ml-auto px-2 py-1 border border-zinc-200 rounded-md">삭제</span>
          </div>
          <div className="mt-2.5 btn-primary rounded-md text-center text-[12px] py-2.5">
            변환하기
          </div>
        </div>
      </div>
    </div>
  );
}
