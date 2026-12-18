// Unit tests for the tool-result limits (no database needed).
import { assert, assertEquals } from "@std/assert";
import { MAX_RESULT_BYTES, MAX_ROWS, shapeResult } from "./tools.ts";

const bytes = (v: unknown) =>
  new TextEncoder().encode(JSON.stringify(v)).length;

Deno.test("long strings are cut to 200 characters plus an ellipsis, also in nested objects", () => {
  const long = "x".repeat(5000);
  const r = shapeResult([{
    name: long,
    job: { name: long },
    tags: [long],
    hours: 7.5,
  }], false);
  const row = r.rows[0] as {
    name: string;
    job: { name: string };
    tags: string[];
    hours: number;
  };
  assert(row.name.length <= 201, `name has ${row.name.length} chars`);
  assertEquals(row.name, "x".repeat(200) + "…");
  assertEquals(row.job.name, "x".repeat(200) + "…");
  assertEquals(row.tags[0], "x".repeat(200) + "…");
  assertEquals(row.hours, 7.5);
  assertEquals(r.truncated, false);
});

Deno.test("short strings and non-strings are unchanged", () => {
  const rows = [{ name: "Deck", budget: 1200, over_budget: true, note: null }];
  assertEquals(shapeResult(rows, false), { rows, count: 1, truncated: false });
});

Deno.test("a result over 16 KB drops trailing rows until it fits and is marked truncated", () => {
  // 50 rows of ~1 KB each after the 200-char cut: ~50 KB before the cap.
  const rows = Array.from({ length: 50 }, (_, i) => ({
    id: i,
    a: "a".repeat(200),
    b: "b".repeat(200),
    c: "c".repeat(200),
    d: "d".repeat(200),
    e: "e".repeat(200),
  }));
  assert(bytes({ count: 50, truncated: false, rows }) > MAX_RESULT_BYTES);
  const r = shapeResult(rows, false);
  assertEquals(r.truncated, true);
  assertEquals(r.count, r.rows.length);
  assert(r.count > 0 && r.count < 50, `kept ${r.count} rows`);
  assert(
    bytes({ count: r.count, truncated: r.truncated, rows: r.rows }) <=
      MAX_RESULT_BYTES,
  );
  // Rows are dropped from the end, in order.
  assertEquals((r.rows as { id: number }[]).map((x) => x.id), [
    ...Array(r.count).keys(),
  ]);
  // One more row would not have fitted.
  assert(
    bytes({
      count: r.count + 1,
      truncated: true,
      rows: rows.slice(0, r.count + 1),
    }) > MAX_RESULT_BYTES,
  );
});

Deno.test("hitting the row cap marks the result truncated", () => {
  const rows = Array.from({ length: MAX_ROWS }, (_, i) => ({ id: i }));
  const r = shapeResult(rows, true);
  assertEquals(r.count, MAX_ROWS);
  assertEquals(r.truncated, true);
});
