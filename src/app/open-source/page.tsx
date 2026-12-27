// 웹 오픈소스 고지(/open-source) — 웹사이트가 내려보내는 남의 소프트웨어·글꼴·자료의 라이선스.
// 목록은 손으로 쓰지 않는다: lib/oss/licenses.json 은 `npm run oss:list`(scripts/oss-list.mjs)가 만든다.
// 데스크톱 프로그램의 고지는 설치 폴더에 따로 있다(약관의 오픈소스 조항).
import type { Metadata } from "next";

import Wordmark from "@/components/Wordmark";
import licenses from "@/lib/oss/licenses.json";

export const metadata: Metadata = {
  title: "오픈소스 라이선스 — AI MathOCR",
  description: "AI MathOCR 웹사이트가 사용하는 오픈소스 소프트웨어와 라이선스 전문입니다.",
  alternates: { canonical: "/open-source" },
};

type Entry = {
  name: string;
  version: string;
  license: string;
  homepage: string;
  note?: string;
  files?: { name: string; href: string }[];
  texts: { file: string; text: string }[];
};

const linkClass = "underline underline-offset-2 hover:text-zinc-900 transition-colors";

function Item({ entry }: { entry: Entry }) {
  return (
    <li className="py-5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="text-[15px] font-semibold text-zinc-900 break-all">{entry.name}</h3>
        {entry.version && <span className="text-[13px] text-zinc-500 tabular-nums">{entry.version}</span>}
        <span className="text-[13px] text-zinc-500">{entry.license}</span>
        {entry.homepage && (
          <a href={entry.homepage} target="_blank" rel="noopener noreferrer" className={`text-[13px] text-zinc-500 ${linkClass}`}>
            프로젝트 페이지
          </a>
        )}
      </div>
      {entry.note && <p className="mt-1 text-[13px] text-zinc-500">{entry.note}</p>}
      {entry.texts.length > 0 ? (
        <details className="mt-2">
          <summary className="w-fit cursor-pointer py-1 text-[13px] font-medium text-zinc-700 hover:text-zinc-900">
            라이선스 전문
          </summary>
          <div className="mt-2 space-y-4">
            {entry.texts.map((item) => (
              <div key={item.file}>
                {entry.texts.length > 1 && <p className="mb-1 font-mono text-xs text-zinc-500 break-all">{item.file}</p>}
                {/* 긴 원문은 상자 안에서 넘겨 본다(키보드로도 넘길 수 있게 tabIndex) */}
                <pre
                  tabIndex={0}
                  className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-zinc-200 bg-zinc-50 p-4 text-xs leading-relaxed text-zinc-700"
                >
                  {item.text}
                </pre>
              </div>
            ))}
            {entry.files && entry.files.length > 0 && (
              // flex-wrap: 링크 사이에 빈칸이 없어 글줄로는 줄바꿈이 안 돼 휴대폰에서 가로로 넘쳤다
              <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-zinc-500">
                <span>원문 파일:</span>
                {entry.files.map((file) => (
                  <a key={file.href} href={file.href} className={`break-all ${linkClass}`}>
                    {file.name}
                  </a>
                ))}
              </p>
            )}
          </div>
        </details>
      ) : (
        <p className="mt-2 text-[13px] text-zinc-500">패키지에 라이선스 원문 파일이 없습니다.</p>
      )}
    </li>
  );
}

function Group({ title, entries }: { title: string; entries: Entry[] }) {
  if (entries.length === 0) return null;
  return (
    <section className="mt-12">
      <h2 className="border-b border-zinc-300 pb-2 text-base font-bold text-zinc-900">{title}</h2>
      <ul className="divide-y divide-zinc-200">
        {entries.map((entry) => (
          <Item key={`${entry.name}@${entry.version}`} entry={entry} />
        ))}
      </ul>
    </section>
  );
}

export default function OpenSourcePage() {
  return (
    <div className="min-h-screen bg-white">
      <nav className="border-b border-zinc-200">
        <div className="max-w-3xl mx-auto px-6 h-16 flex items-center justify-between">
          <a href="/" className="flex items-center gap-2">
            <img src="/mathocr-icon.png" alt="AI MathOCR" width={28} height={28} />
            <Wordmark decorative className="h-[12px] w-auto text-zinc-900" />
          </a>
          <a href="/" className="text-sm text-zinc-500 hover:text-zinc-700 transition-colors">
            홈으로
          </a>
        </div>
      </nav>

      <main className="max-w-3xl mx-auto px-6 py-12">
        <h1 className="text-2xl md:text-3xl font-bold text-zinc-900">오픈소스 라이선스</h1>
        <p className="mt-3 text-sm md:text-base text-zinc-600 leading-relaxed break-keep">
          AI MathOCR 웹사이트는 아래 오픈소스 소프트웨어를 사용합니다. 데스크톱 프로그램의 고지는 설치 폴더의{" "}
          <span className="break-all">THIRD_PARTY_NOTICES.txt</span>에 있습니다.
        </p>
        <Group title="라이브러리·글꼴" entries={licenses.packages as Entry[]} />
        <Group title="함께 내려받는 파일·자료" entries={licenses.assets as Entry[]} />
      </main>
    </div>
  );
}
