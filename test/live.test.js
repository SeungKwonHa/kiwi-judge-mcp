import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

// 실제 Kiwi Office API 로 판결 (KIWI_API_KEY 가 있을 때만 — CI 는 저장소 비밀 값으로).
// 서류는 합성 견본: sample-plan = 결격 사유를 심은 초기창업패키지 계획서, clean-plan = 제대로 낸 계획서.
const key = process.env.KIWI_API_KEY;
const fixture = (name) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

test("live: judges real documents through the real API", { skip: !key && "KIWI_API_KEY 가 없어 건너뜀" }, async () => {
  const transport = new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL("../src/index.js", import.meta.url))], env: { ...process.env } });
  const client = new Client({ name: "live-test", version: "1" });
  await client.connect(transport);
  try {
    const programs = await client.callTool({ name: "list_programs", arguments: {} });
    assert.match(programs.content[0].text, /2026-chogi/);

    const bad = await client.callTool({ name: "judge_business_plan", arguments: { files: [fixture("sample-plan.hwpx")], company_name: "주식회사 키위견본", representative_name: "김견본" } });
    assert.ok(!bad.isError, bad.content[0].text);
    const v = bad.structuredContent;
    assert.equal(v.verdict.result, "fix");
    assert.equal(v.report.program.id, "2026-chogi");
    const failed = v.report.checks.filter((c) => c.status === "fail").map((c) => c.id);
    for (const id of ["placeholder", "budget", "blind", "privacy", "numbers"]) assert.ok(failed.includes(id), `${id} 를 찾아야 한다: ${failed}`);
    assert.match(bad.content[0].text, /근거: 「※ 정부지원사업비는 최대 1억원/);

    const good = await client.callTool({ name: "judge_business_plan", arguments: { files: [fixture("clean-plan.hwpx")], company_name: "주식회사 키위견본", representative_name: "김견본" } });
    assert.ok(!good.isError, good.content[0].text);
    assert.equal(good.structuredContent.verdict.result, "pass", good.content[0].text);
  } finally {
    await client.close();
  }
});
