/** How to connect an AI assistant to this install's MCP endpoint
 * (/api/mcp, read-only, acting as the token's owner). */
export interface McpSetup {
  url: string;
  /** One command for Claude Code. */
  claudeCode: string;
  /** The mcpServers entry most MCP clients read. */
  json: string;
}

export function mcpSetup(origin: string, token: string): McpSetup {
  const url = `${origin.replace(/\/+$/, '')}/api/mcp`;
  const bearer = `Bearer ${token || '<your token>'}`;
  return {
    url,
    claudeCode: `claude mcp add --transport http openscale ${url} --header "Authorization: ${bearer}"`,
    json: JSON.stringify({ mcpServers: { openscale: { type: 'http', url, headers: { Authorization: bearer } } } }, null, 2),
  };
}
