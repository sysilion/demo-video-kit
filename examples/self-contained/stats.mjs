// Tiny fake CLI used by the example's terminal scene (real output, no network).
const ko = process.argv.includes("--ko");
const rows = ko
  ? [["오늘", 4, 3], ["이번 주", 21, 17], ["이번 달", 88, 71]]
  : [["today", 4, 3], ["this week", 21, 17], ["this month", 88, 71]];
console.log(ko ? "tasklet 통계 v1.2.0" : "tasklet stats v1.2.0");
console.log("");
for (const [k, n, d] of rows) {
  const p = Math.round((100 * d) / n);
  console.log(`${k.padEnd(12)} ${"█".repeat(Math.round(p / 5)).padEnd(20, "░")} ${String(p).padStart(3)}%  (${d}/${n})`);
}
console.log("");
console.log(ko ? "✓ 동기화 완료 (로컬, 0.04초)" : "✓ synced (local, 0.04s)");
