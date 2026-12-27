// 기념가를 끈 상태에서 결제·내역 라우트 시험을 그대로 다시 돌린다(`npm run test:pricing`).
// 끈 뒤에는 34,900·69,900 이 지금 가격이고 32,900·65,900 이 '다른 알려진 가격'이 된다.
process.env.PRICE_TEST_LAUNCH = "off";
await import("./payments.routes.test.ts");

export {};
