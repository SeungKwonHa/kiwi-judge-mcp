import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatVerdict, judge, JudgeError, readPlanFiles, resolvePath } from "../src/judge.js";

const sample = { verdict: { result: "fix", headline: "고쳐야 할 것 1가지", reasons: [], note: "형식 결격만 판단합니다." }, report: { program: { name: "2026 초기창업패키지(일반형)", source: "공고" }, files: [{ name: "plan.hwpx", pages: 7 }], checks: [{ id: "placeholder", title: "양식의 예시 값", status: "fail", summary: "남아 있음", items: [{ file: "plan.hwpx", text: "「OO기술」" }], why: "미완성으로 보입니다", basis: [{ text: "※ 예시", from: "양식" }] }, { id: "pages", title: "분량", status: "pass", summary: "7쪽 / 15쪽" }], todo: [{ kind: "attachment", text: "사업자등록증명원", quote: "" }] } };

test("resolves ~ and relative paths", () => {
  assert.equal(resolvePath("a/b.hwp", "/x"), "/x/a/b.hwp");
  assert.ok(resolvePath("~/c.hwp").endsWith("/c.hwp"));
});

test("only Hangul and Excel files, five at most, files must exist", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kjm-"));
  await writeFile(join(dir, "plan.hwpx"), "PK");
  await writeFile(join(dir, "note.txt"), "x");
  assert.equal((await readPlanFiles([join(dir, "plan.hwpx")])).length, 1);
  await assert.rejects(readPlanFiles([join(dir, "note.txt")]), JudgeError);
  await assert.rejects(readPlanFiles([join(dir, "missing.hwp")]), /찾을 수 없습니다/);
  await assert.rejects(readPlanFiles([]), JudgeError);
  await assert.rejects(readPlanFiles(Array(6).fill(join(dir, "plan.hwpx"))), /5개/);
});

test("sends the files with the key and optional fields, returns the verdict", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kjm-"));
  await writeFile(join(dir, "plan.hwpx"), "PK");
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url, auth: init.headers.authorization, form: init.body };
    return new Response(JSON.stringify(sample), { status: 200 });
  };
  const out = await judge({ files: [join(dir, "plan.hwpx")], programId: "2026-chogi", companyName: "키위견본" }, { env: { KIWI_API_KEY: "kiwi_sk_test", KIWI_API_URL: "http://api.test/" }, fetchImpl });
  assert.equal(seen.url, "http://api.test/api/v1/check");
  assert.equal(seen.auth, "Bearer kiwi_sk_test");
  assert.equal(seen.form.get("program"), "2026-chogi");
  assert.equal(seen.form.get("company"), "키위견본");
  assert.equal(seen.form.getAll("files")[0].name, "plan.hwpx");
  assert.equal(out.verdict.result, "fix");
});

test("explains a missing or wrong key", async () => {
  await assert.rejects(judge({ files: ["x.hwp"] }, { env: {} }), /KIWI_API_KEY/);
  const dir = await mkdtemp(join(tmpdir(), "kjm-"));
  await writeFile(join(dir, "plan.hwp"), "x");
  const fetchImpl = async () => new Response("{}", { status: 401 });
  await assert.rejects(judge({ files: [join(dir, "plan.hwp")] }, { env: { KIWI_API_KEY: "bad" }, fetchImpl }), /developers\/keys/);
});

test("formats the verdict with reasons, basis and the checklist", () => {
  const text = formatVerdict(sample);
  assert.match(text, /^판결: 고쳐야 함/);
  assert.match(text, /✗ 양식의 예시 값/);
  assert.match(text, /「OO기술」/);
  assert.match(text, /근거: 「※ 예시」 — 양식/);
  assert.match(text, /□ 사업자등록증명원/);
  assert.match(text, /형식 결격만 판단/);
});
