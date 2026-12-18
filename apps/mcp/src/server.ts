import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { TOOL_INFO, tools, type ProofFiles, type Reader, type Writer } from "./tools";

/**
 * Builds the MCP server. Read-only tools are always registered. Write tools are registered
 * only when a Writer is supplied (NFA_MCP_WRITE=1 with a key), so an agent can't move money
 * unless the operator opted in.
 */
export function buildServer(reader: Reader, writer: Writer | null, files: ProofFiles) {
  const server = new McpServer({ name: "nfa-mcp", version: "0.2.0" });
  const t = tools(reader, writer, files);
  const ro = { readOnlyHint: true, openWorldHint: true };

  server.registerTool("list_ads", { title: "List USDC ads", description: TOOL_INFO.list_ads, inputSchema: { min_usdc: z.string().optional().describe("Only ads with at least this much USDC available, e.g. \"25\"") }, annotations: ro }, t.list_ads);
  server.registerTool("deal_status", { title: "Deal status", description: TOOL_INFO.deal_status, inputSchema: { deal_id: z.string().regex(/^\d+$/) }, annotations: ro }, t.deal_status);
  server.registerTool("merchant_summary", { title: "Merchant summary", description: TOOL_INFO.merchant_summary, inputSchema: { merchant: z.string().regex(/^[GC][A-Z2-7]{55}$/) }, annotations: ro }, t.merchant_summary);

  const platform = z.string().regex(/^[GC][A-Z2-7]{55}$/).describe("The platform's Stellar address (the key that opened the order)");
  const orderId = z.string().regex(/^(0x)?[0-9a-fA-F]{64}$/).optional().describe("The 64-hex on-chain order id");
  const orderRef = z.string().min(1).max(200).optional().describe("The platform's own order reference; hashed (SHA-256) into the order id, as the SDK's orderIdFor does");
  server.registerTool("order_status", { title: "Platform order status", description: TOOL_INFO.order_status, inputSchema: { platform, order_id: orderId, order_ref: orderRef }, annotations: ro }, t.order_status);
  server.registerTool("check_receipt", { title: "Check an alert receipt", description: TOOL_INFO.check_receipt, inputSchema: { receipt: z.string().min(1).max(300).describe("A receipt link (https://…/r/<id>) or the 20-hex id") }, annotations: ro }, t.check_receipt);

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
    server.registerTool("open_order", {
      title: "Open a platform order",
      description: TOOL_INFO.open_order,
      inputSchema: {
        order_ref: orderRef,
        order_id: orderId,
        bank_id: z.string().regex(/^[A-Z0-9_]{1,16}$/).default("TESTBANK").describe("The recipient's bank id in nfa_registry"),
        recipient_last4: z.number().int().min(0).max(9999).describe("Last 4 digits of the merchant's receiving account"),
        recipient_email_hash: z.string().regex(/^(0x)?[0-9a-fA-F]{1,64}$/).optional().describe("Salted hash of the merchant's alert inbox (from their NFA profile); omit for account-digit banks"),
        amount_naira: z.string().regex(/^[\d,]+(\.\d{1,2})?$/).describe("Base amount in naira, e.g. \"50000\" or \"50,000.00\""),
        add_offset: z.boolean().default(true).describe("Let the contract add a unique ₦1–999 so the alert matches this order only (recommended)"),
        expires_in_secs: z.number().int().min(60).max(7 * 86400).default(3600),
      },
      annotations: w,
    }, t.open_order);
    server.registerTool("raise_dispute", { title: "Raise a dispute", description: TOOL_INFO.raise_dispute, inputSchema: { deal_id: z.string().regex(/^\d+$/) }, annotations: w }, t.raise_dispute);
  }
  return server;
}
