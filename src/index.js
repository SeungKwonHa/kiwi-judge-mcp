#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { formatVerdict, judge, JudgeError, listPrograms } from "./judge.js";

/**
 * kiwi-judge-mcp — 정부지원사업 사업계획서(HWP·HWPX) 제출 전 판결 MCP 서버 (stdio).
 * 로컬 파일을 읽어 Kiwi Office API 로 보내고, 판결(제출 가능 / 확인 필요 / 고쳐야 함)과 근거를 돌려준다.
 */

const server = new McpServer(
  { name: "kiwi-judge", version: "0.2.0" },
  {
    instructions:
      "정부지원사업 사업계획서·신청서(한글 HWP·HWPX)를 제출 전에 판결한다. 사용자가 파일 경로를 주면 judge_business_plan 을 부르고, " +
      "판결(제출 가능·확인 필요·고쳐야 함)과 고칠 곳·근거를 사용자에게 알려 준다. 예산서(.xlsx)를 함께 주면 파일끼리 숫자도 맞춰 본다. " +
      "블라인드 심사 확인에는 회사·대표자 이름이 필요하니 알고 있으면 함께 넘긴다. 형식 결격만 판단하며 내용 점수는 판단하지 않는다.",
  },
);

const asError = (error) => ({ content: [{ type: "text", text: error instanceof JudgeError ? error.message : `판결하지 못했습니다: ${error?.message ?? error}` }], isError: true });

server.registerTool(
  "judge_business_plan",
  {
    title: "사업계획서 제출 전 판결",
    description:
      "로컬 한글 사업계획서(.hwp·.hwpx, 예산서 .xlsx 함께 가능)를 제출 전에 판결한다: 남은 예시 값(OO·00), 빈칸·안 쓴 항목, 정부지원 상한·비율·자기부담 현금, 표 합계, 분량(목차 제외 규칙), " +
      "블라인드(이름·학교·생년·성별·직장), 주민등록번호, 작성 안내 문구, 목차 쪽, 파일끼리 숫자. 지원사업을 알아보고 공식 양식·공고문 조건과 근거를 함께 준다.",
    inputSchema: {
      files: z.array(z.string()).min(1).max(5).describe("판결할 파일 경로 (절대 경로 또는 ~/…, 5개까지)"),
      program_id: z.string().optional().describe("지원사업 id (모르면 비움 — 서류로 알아본다). list_programs 로 확인"),
      company_name: z.string().optional().describe("블라인드 확인용 회사 이름"),
      representative_name: z.string().optional().describe("블라인드 확인용 대표자 이름"),
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  async ({ files, program_id, company_name, representative_name }) => {
    try {
      const result = await judge({ files, programId: program_id, companyName: company_name, representativeName: representative_name });
      return { content: [{ type: "text", text: formatVerdict(result) }], structuredContent: result };
    } catch (error) {
      return asError(error);
    }
  },
);

server.registerTool(
  "list_programs",
  {
    title: "판결 가능한 지원사업 목록",
    description: "공식 양식·공고문에서 조건(상한·비율·분량·블라인드·목차 등)을 뽑아 둔 지원사업 목록. judge_business_plan 의 program_id 로 쓴다.",
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  async () => {
    try {
      const programs = await listPrograms();
      const text = programs.map((p) => `${p.id} — ${p.name}${p.conditions?.length ? ` (조건: ${p.conditions.join(", ")})` : ""}`).join("\n");
      return { content: [{ type: "text", text: text || "목록이 비었습니다." }], structuredContent: { programs } };
    } catch (error) {
      return asError(error);
    }
  },
);

await server.connect(new StdioServerTransport());
