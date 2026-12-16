import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { TOOL_INFO, tools, type ProofFiles, type Reader, type Writer } from "./tools";

/**
 * Builds the MCP server. Read-only tools are always registered. Write tools are registered
 * only when a Writer is supplied (NFA_MCP_WRITE=1 with a key), so an agent can't move money
 * unless the operator opted in.
 */
export function buildServer(reader: Reader, writer: Writer | null, files: ProofFiles) {
  const server = new McpServer({ name: "nfa-mcp", version: "0.1.0" });
  const t = tools(reader, writer, files);
  const ro = { readOnlyHint: true, openWorldHint: true };

  server.registerTool("list_ads", { title: "List USDC ads", description: TOOL_INFO.list_ads, inputSchema: { min_usdc: z.string().optional().describe("Only ads with at least this much USDC available, e.g. \"25\"") }, annotations: ro }, t.list_ads);
  server.registerTool("deal_status", { title: "Deal status", description: TOOL_INFO.deal_status, inputSchema: { deal_id: z.string().regex(/^\d+$/) }, annotations: ro }, t.deal_status);
  server.registerTool("merchant_summary", { title: "Merchant summary", description: TOOL_INFO.merchant_summary, inputSchema: { merchant: z.string().regex(/^[GC][A-Z2-7]{55}$/) }, annotations: ro }, t.merchant_summary);

  if (writer) {
    const w = { readOnlyHint: false, destructiveHint: false, openWorldHint: true };
    server.registerTool("open_deal", { title: "Open a deal", description: TOOL_INFO.open_deal, inputSchema: { ad_id: z.number().int().nonnegative(), amount_usdc: z.string() }, annotations: w }, t.open_deal);
    server.registerTool("submit_proof", {
      title: "Prove and submit a bank alert",
      description: TOOL_INFO.submit_proof,
      inputSchema: {
        deal_id: z.string().regex(/^\d+$/),
        eml_path: z.string().describe("Absolute path to the alert .eml on this machine"),
        kind: z.enum(["credit", "debit"]),
        to_salt: z.string().optional().describe("Credit: the merchant's inbox salt (0x…)"),
        name_salt: z.string().optional(),
      },
      annotations: w,
    }, t.submit_proof);
    server.registerTool("raise_dispute", { title: "Raise a dispute", description: TOOL_INFO.raise_dispute, inputSchema: { deal_id: z.string().regex(/^\d+$/) }, annotations: w }, t.raise_dispute);
  }
  return server;
}
