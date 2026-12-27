"use client";

// 서버가 읽은 '웹 변환 입구가 열려 있나'(isWebEntryOpen — 홈·/start 와 같은 판정, 못 읽으면 닫힘)를 클라이언트 화면 아래로 내려 주는 통.
// 마이페이지(dashboard/page.tsx)처럼 화면 전체가 client 컴포넌트라 서버가 prop 을 직접 못 넘기는 곳에서 쓴다(dashboard/layout.tsx 가 감싼다).
// 통 밖(값을 못 받은 화면)에서는 닫힘이다 — 열린 것으로 잘못 보이지 않게.

import { createContext, useContext, type ReactNode } from "react";

const WebEntryContext = createContext(false);

export function WebEntryProvider({ open, children }: { open: boolean; children: ReactNode }) {
  return <WebEntryContext.Provider value={open}>{children}</WebEntryContext.Provider>;
}

export function useWebEntryOpen(): boolean {
  return useContext(WebEntryContext);
}
