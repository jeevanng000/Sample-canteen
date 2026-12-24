import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { after, before, describe, it } from 'node:test';

describe('Saptien MCP stdio bridge', () => {
  let apiServer: ReturnType<typeof createServer>;
  let apiBaseUrl = '';

  before(async () => {
    apiServer = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = Buffer.concat(chunks).toString('utf8');
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/api/health') {
        res.end(JSON.stringify({ ok: true, status: 'ONLINE' }));
        return;
      }
      if (req.url === '/api/auth/validate-email' && req.method === 'POST') {
        assert.equal(req.headers.origin, apiBaseUrl);
        assert.equal(req.headers['x-requested-with'], 'SaptienCanteenClient');
        const parsed = JSON.parse(body) as { email?: string };
        res.statusCode = parsed.email === 'person@example.edu' ? 200 : 400;
        res.end(
          JSON.stringify(
            parsed.email === 'person@example.edu'
              ? { allowed: true, email: parsed.email }
              : { allowed: false, error: 'Invalid email.' }
          )
        );
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ error: 'Not found.' }));
    });
    await new Promise<void>((resolve) => apiServer.listen(0, '127.0.0.1', resolve));
    const address = apiServer.address();
    assert.ok(address && typeof address === 'object');
    apiBaseUrl = `http://127.0.0.1:${address.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) =>
      apiServer.close((err) => (err ? reject(err) : resolve()))
    );
  });

  it('negotiates MCP, lists only read-only API tools, and calls them over stdio', async () => {
    const child = spawn(
      process.execPath,
      ['node_modules/tsx/dist/cli.mjs', 'src/mcp/server.ts'],
      {
        cwd: process.cwd(),
        env: { ...process.env, SAPTIEN_API_BASE_URL: apiBaseUrl },
        stdio: ['pipe', 'pipe', 'pipe'],
      }
    );
    const lines: string[] = [];
    let buffered = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      buffered += chunk;
      const complete = buffered.split('\n');
      buffered = complete.pop() || '';
      lines.push(...complete.filter(Boolean));
    });

    const readResponse = async (id: number) => {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const index = lines.findIndex((line) => {
          try {
            return (JSON.parse(line) as { id?: number }).id === id;
          } catch {
            return false;
          }
        });
        if (index >= 0) return JSON.parse(lines.splice(index, 1)[0]) as Record<string, any>;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      throw new Error(`Timed out waiting for MCP response ${id}.`);
    };

    const send = (message: Record<string, unknown>) => {
      child.stdin.write(`${JSON.stringify(message)}\n`);
    };

    try {
      send({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } },
      });
      const initialized = await readResponse(1);
      assert.equal(initialized.result.protocolVersion, '2025-03-26');

      send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
      const tools = await readResponse(2);
      assert.deepEqual(
        tools.result.tools.map((tool: { name: string }) => tool.name),
        ['get_canteen_api_health', 'validate_customer_email']
      );

      send({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'get_canteen_api_health', arguments: {} },
      });
      const health = await readResponse(3);
      assert.deepEqual(JSON.parse(health.result.content[0].text), {
        ok: true,
        status: 'ONLINE',
      });

      send({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'validate_customer_email',
          arguments: { email: 'person@example.edu' },
        },
      });
      const validation = await readResponse(4);
      assert.equal(JSON.parse(validation.result.content[0].text).allowed, true);

      send({
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'validate_customer_email', arguments: { email: 'bad' } },
      });
      const invalid = await readResponse(5);
      assert.equal(invalid.result.isError, true);
    } finally {
      child.kill();
      await new Promise<void>((resolve) => child.once('exit', () => resolve()));
    }
  });
});
