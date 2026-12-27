import type { Metadata } from "next";
import { META } from "@/lib/web-convert/copy";
import ConvertApp from "./ConvertApp";

export const metadata: Metadata = {
  title: META.title,
  description: META.description,
  // 첫 판은 /start 의 버튼으로만 들어온다(설계서 §8-3) — 검색 노출은 공개 뒤에 정한다
  robots: { index: false, follow: true },
};

export default function ConvertPage() {
  return <ConvertApp />;
}
