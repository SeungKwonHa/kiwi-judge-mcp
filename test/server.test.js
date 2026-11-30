import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

// 실제 MCP 클라이언트로 서버를 띄워 도구를 부른다 (API 는 가짜 서버)
test("stdio MCP server: lists tools and judges a file end to end", async () => {
  const api = createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.method === "GET") return res.end(JSON.stringify({ programs: [{ id: "2026-chogi", name: "2026 초기창업패키지(일반형)", conditions: ["cap", "pages"] }] }));
    if (req.headers.authorization !== "Bearer kiwi_sk_test") return res.writeHead(401).end("{}");
    req.resume();
    req.on("end", () => res.end(JSON.stringify({ verdict: { result: "pass", headline: "형식 결격이 없습니다", reasons: [], note: "형식 결격만 판단합니다." }, report: { program: null, files: [], checks: [], todo: [] } })));
  });
  await new Promise((r) => api.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${api.address().port}`;
  const dir = await mkdtemp(join(tmpdir(), "kjm-"));
  const file = join(dir, "plan.hwpx");
  await writeFile(file, "PK");

  const transport = new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL("../src/index.js", import.meta.url))], env: { ...process.env, KIWI_API_KEY: "kiwi_sk_test", KIWI_API_URL: url } });
  const client = new Client({ name: "test", version: "1" });
  await client.connect(transport);
  try {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), ["judge_business_plan", "list_programs"]);
    const judged = await client.callTool({ name: "judge_business_plan", arguments: { files: [file] } });
    assert.match(judged.content[0].text, /^판결: 제출 가능/);
    const programs = await client.callTool({ name: "list_programs", arguments: {} });
    assert.match(programs.content[0].text, /2026-chogi/);
    const bad = await client.callTool({ name: "judge_business_plan", arguments: { files: [join(dir, "nope.hwp")] } });
    assert.equal(bad.isError, true);
  } finally {
    await client.close();
    api.close();
  }
});
