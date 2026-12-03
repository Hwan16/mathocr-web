// 카카오 말풍선(카카오 로그인 버튼 가이드 모양) — 노란 바탕(.kakao-btn) 위 검정.
// 내 파일함 '카카오톡으로 보내기'와 시작 안내 '카카오톡으로 나에게 보내기'가 같이 쓴다.
export default function KakaoIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#000"
        d="M12 3.5c-5.25 0-9.5 3.33-9.5 7.44 0 2.66 1.78 5 4.46 6.31l-.9 3.32c-.08.3.26.53.52.36l3.95-2.6c.48.05.97.08 1.47.08 5.25 0 9.5-3.33 9.5-7.47S17.25 3.5 12 3.5z"
      />
    </svg>
  );
}
