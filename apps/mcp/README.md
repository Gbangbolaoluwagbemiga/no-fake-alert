# nfa-mcp

A stdio MCP server, so Claude (or any MCP client) can read No Fake Alert and, if you allow
it, trade.

**Read-only by default:** `list_ads`, `deal_status`, `merchant_summary`.
**Write tools** (`open_deal`, `submit_proof`, `raise_dispute`) appear only with
`NFA_MCP_WRITE=1` and `NFA_MCP_SECRET` set to a **testnet** key.

Claude Desktop (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "no-fake-alert": {
      "command": "pnpm",
      "args": ["--silent", "--dir", "/path/to/no-fake-alert", "--filter", "@nofakealert/mcp", "start"]
    }
  }
}
```

`submit_proof` takes a **file path** (`eml_path`), proves that `.eml` locally, then submits. The email's contents never reach the model
or to any server. Tests: `pnpm --filter @nofakealert/mcp test`.
