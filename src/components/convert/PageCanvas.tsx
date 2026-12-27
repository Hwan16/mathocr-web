// 쪽 한 장 — 미리보기 그림 위에 박스 층(children)을 얹는다. 박스는 0~1 좌표라 % 로 놓으면 크기에 맞는다.

import type { ReactNode } from "react";

export default function PageCanvas({
  src,
  width,
  height,
  alt,
  children,
}: {
  src: string;
  width: number;
  height: number;
  alt: string;
  children?: ReactNode;
}) {
  return (
    <div className="relative border border-zinc-200 bg-white">
      <img src={src} alt={alt} width={width} height={height} draggable={false} className="block h-auto w-full select-none" />
      {children}
    </div>
  );
}
