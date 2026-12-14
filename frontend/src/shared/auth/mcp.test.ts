import { describe, expect, it } from 'vitest';
import { mcpSetup } from './mcp';

describe('mcpSetup', () => {
  it('points at /api/mcp on the page’s own origin', () => {
    const s = mcpSetup('https://data.example.com', 'osk_abc');
    expect(s.url).toBe('https://data.example.com/api/mcp');
  });

  it('builds a Claude Code command and a JSON config carrying the token', () => {
    const s = mcpSetup('http://localhost:5173/', 'osk_abc');
    expect(s.url).toBe('http://localhost:5173/api/mcp');
    expect(s.claudeCode).toBe(
      'claude mcp add --transport http openscale http://localhost:5173/api/mcp --header "Authorization: Bearer osk_abc"',
    );
    expect(JSON.parse(s.json)).toEqual({
      mcpServers: {
        openscale: { type: 'http', url: 'http://localhost:5173/api/mcp', headers: { Authorization: 'Bearer osk_abc' } },
      },
    });
  });

  it('uses a placeholder until there is a token', () => {
    expect(mcpSetup('https://x.example', '').claudeCode).toContain('Bearer <your token>');
  });
});
