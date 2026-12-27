// 가짜 Supabase 관리자 클라이언트 — insert 만 기록한다(자동 인식 사용 기록용).
export function createAdminClient() {
  const h = globalThis.__ocrRouteHarness;
  return {
    from(table) {
      return {
        async insert(row) {
          h.events.push({ type: "db.insert", table, row });
          return { error: h.insertError };
        },
      };
    },
  };
}
