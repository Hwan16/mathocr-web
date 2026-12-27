// node:test 전용 가짜 next/navigation — 서버 렌더만 하므로 라우터 동작은 아무것도 하지 않는다(tsx-loader.mjs 가 여기로 돌린다).
export const useRouter = () => ({ push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} });
export const usePathname = () => "/";
export const useSearchParams = () => new URLSearchParams();
