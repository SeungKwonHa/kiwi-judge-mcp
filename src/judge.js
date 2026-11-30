import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, isAbsolute, resolve } from "node:path";

/**
 * 사업계획서 판결 — 로컬 한글 파일을 Kiwi Office 공개 API(`POST /api/v1/check`)에 보내 판결을 받는다.
 * 판단은 서버가 한다 (한글 엔진 + 공식 양식·공고문 조건). 서버는 파일을 저장하지 않는다.
 */

export const DEFAULT_API_URL = "https://kiwioffice.cloud";
export const MAX_FILES = 5;
export const MAX_BYTES = 20 * 1024 * 1024;
const EXT = /\.(hwp|hwpx|xlsx)$/i;

export class JudgeError extends Error {
  constructor(message) {
    super(message);
    this.name = "JudgeError";
  }
}

/** 「~/서류/계획서.hwp」·상대 경로 → 절대 경로 */
export function resolvePath(path, cwd = process.cwd()) {
  const expanded = path.startsWith("~/") ? resolve(homedir(), path.slice(2)) : path;
  return isAbsolute(expanded) ? expanded : resolve(cwd, expanded);
}

/** 판결에 보낼 파일 읽기 (한글 .hwp·.hwpx, 예산서 .xlsx — 5개, 각 20MB 까지) */
export async function readPlanFiles(paths, cwd) {
  if (!Array.isArray(paths) || paths.length === 0) throw new JudgeError("판결할 파일 경로가 필요합니다 (files).");
  if (paths.length > MAX_FILES) throw new JudgeError(`한 번에 ${MAX_FILES}개까지 판결할 수 있습니다.`);
  const out = [];
  for (const raw of paths) {
    const path = resolvePath(String(raw), cwd);
    if (!EXT.test(path)) throw new JudgeError(`「${basename(path)}」 — 한글(.hwp .hwpx)이나 엑셀(.xlsx) 파일만 판결할 수 있습니다.`);
    const info = await stat(path).catch(() => null);
    if (!info?.isFile()) throw new JudgeError(`파일을 찾을 수 없습니다: ${path}`);
    if (info.size > MAX_BYTES) throw new JudgeError(`「${basename(path)}」이 너무 큽니다 (20MB 까지).`);
    out.push({ name: basename(path), bytes: await readFile(path) });
  }
  return out;
}

function config(env) {
  const apiUrl = (env.KIWI_API_URL || DEFAULT_API_URL).replace(/\/$/, "");
  return { apiUrl, apiKey: env.KIWI_API_KEY || "" };
}

async function readError(res) {
  const body = await res.json().catch(() => null);
  if (res.status === 401) return "API 키가 없거나 맞지 않습니다. https://kiwioffice.cloud/settings › 개발자 API 에서 키를 만들어 KIWI_API_KEY 로 넣어 주세요.";
  if (res.status === 429) return "요청이 너무 많습니다. 잠시 뒤 다시 시도해 주세요.";
  return body?.message || body?.error || `서버 오류 (HTTP ${res.status})`;
}

/** 판결 요청 → { verdict, report } */
export async function judge({ files, programId, companyName, representativeName }, { env = process.env, fetchImpl = fetch, cwd } = {}) {
  const { apiUrl, apiKey } = config(env);
  if (!apiKey) throw new JudgeError("KIWI_API_KEY 가 없습니다. https://kiwioffice.cloud/settings › 개발자 API 에서 키를 만들어 MCP 설정의 env 에 넣어 주세요.");
  const read = await readPlanFiles(files, cwd);
  const form = new FormData();
  for (const f of read) form.append("files", new Blob([f.bytes]), f.name);
  if (programId) form.append("program", programId);
  if (companyName) form.append("company", companyName);
  if (representativeName) form.append("person", representativeName);
  const res = await fetchImpl(`${apiUrl}/api/v1/check`, { method: "POST", headers: { authorization: `Bearer ${apiKey}`, "user-agent": "kiwi-judge-mcp/0.1" }, body: form });
  if (!res.ok) throw new JudgeError(await readError(res));
  return res.json();
}

/** 판결에 쓰는 지원사업 목록 (공식 양식·공고문에서 뽑은 조건이 있는 사업) */
export async function listPrograms({ env = process.env, fetchImpl = fetch } = {}) {
  const { apiUrl } = config(env);
  const res = await fetchImpl(`${apiUrl}/api/v1/check`, { headers: { "user-agent": "kiwi-judge-mcp/0.1" } });
  if (!res.ok) throw new JudgeError(await readError(res));
  return (await res.json()).programs ?? [];
}

const MARK = { fail: "✗", warn: "!", pass: "✓", skip: "·" };
const RESULT = { pass: "제출 가능", review: "확인 필요", fix: "고쳐야 함" };

/** 판결 → 사람이 읽는 글 (AI 가 그대로 전하거나 요약하기 좋게) */
export function formatVerdict({ verdict, report }) {
  const lines = [`판결: ${RESULT[verdict.result] ?? verdict.result} — ${verdict.headline}`];
  if (report.program) lines.push(`사업: ${report.program.name} (조건 출처: ${report.program.source})`);
  const pages = (report.files ?? []).filter((f) => f.pages).map((f) => `${f.name} ${f.pages}쪽`);
  if (pages.length) lines.push(`파일: ${pages.join(", ")}`);
  lines.push("");
  for (const c of report.checks ?? []) {
    lines.push(`${MARK[c.status] ?? "-"} ${c.title}: ${c.summary}`);
    if (c.status === "fail" || c.status === "warn") {
      for (const item of (c.items ?? []).slice(0, 6)) lines.push(`    - ${item.file ? `[${item.file}] ` : ""}${item.text}`);
      if (c.why) lines.push(`    왜: ${c.why}`);
    }
    for (const b of c.basis ?? []) lines.push(`    근거: 「${b.text}」${b.from ? ` — ${b.from}` : ""}`);
  }
  if (report.todo?.length) {
    lines.push("", "직접 확인할 것 (서류 글만으로는 알 수 없는 것):");
    for (const t of report.todo.slice(0, 20)) lines.push(`  □ ${t.text}`);
  }
  lines.push("", verdict.note);
  return lines.join("\n");
}
