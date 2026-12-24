import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const API_BASE_URL = process.env.SAPTIEN_API_BASE_URL || 'http://127.0.0.1:3000';
const SUPPORTED_PROTOCOL_VERSIONS = new Set(['2024-11-05', '2025-03-26']);

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

interface ToolResult {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
}

function getApiBaseUrl(): URL {
  let base: URL;
  try {
    base = new URL(API_BASE_URL);
  } catch {
    throw new Error('SAPTIEN_API_BASE_URL must be an absolute HTTP(S) URL.');
  }
  if (
    !['http:', 'https:'].includes(base.protocol) ||
    base.username ||
    base.password ||
    base.search ||
    base.hash
  ) {
    throw new Error('SAPTIEN_API_BASE_URL must be an HTTP(S) origin without credentials or query.');
  }
  return base;
}

async function callApi(
  path: string,
  init?: RequestInit
): Promise<{ response: Response; data: Record<string, unknown> }> {
  const base = getApiBaseUrl();
  const response = await fetch(new URL(path, base), {
    ...init,
    signal: AbortSignal.timeout(10_000),
    headers: {
      'X-Requested-With': 'SaptienCanteenClient',
      ...(init?.method === 'POST'
        ? { Origin: base.origin, 'Content-Type': 'application/json' }
        : {}),
      ...init?.headers,
    },
  });
  const payload: unknown = await response.json();
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Canteen API returned an invalid response.');
  }
  return { response, data: payload as Record<string, unknown> };
}

function textResult(data: Record<string, unknown>, isError = false): ToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(data) }],
    ...(isError ? { isError: true } : {}),
  };
}

async function callTool(name: unknown, args: unknown): Promise<ToolResult> {
  if (typeof name !== 'string') {
    return textResult({ error: 'Tool name is required.' }, true);
  }
  const input =
    args && typeof args === 'object' && !Array.isArray(args)
      ? (args as Record<string, unknown>)
      : {};

  try {
    if (name === 'get_canteen_api_health') {
      const { response, data } = await callApi('/api/health');
      if (!response.ok) return textResult({ error: `Canteen API returned HTTP ${response.status}.` }, true);
      return textResult(data);
    }

    if (name === 'validate_customer_email') {
      if (typeof input.email !== 'string' || input.email.length > 200) {
        return textResult({ error: 'Provide an email address under 200 characters.' }, true);
      }
      const { response, data } = await callApi('/api/auth/validate-email', {
        method: 'POST',
        body: JSON.stringify({ email: input.email }),
      });
      if (!response.ok) return textResult(data, true);
      return textResult(data);
    }

    return textResult({ error: `Unknown tool: ${name}` }, true);
  } catch (error) {
    return textResult(
      { error: error instanceof Error ? error.message : 'Canteen API request failed.' },
      true
    );
  }
}

function send(message: Record<string, unknown>) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

async function handleMessage(input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return;
  const message = input as Partial<JsonRpcRequest>;
  if (message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    if (Object.hasOwn(message, 'id')) {
      send({
        jsonrpc: '2.0',
        id: message.id ?? null,
        error: { code: -32600, message: 'Invalid JSON-RPC request.' },
      });
    }
    return;
  }
  if (!Object.hasOwn(message, 'id')) return;

  let result: unknown;
  try {
    switch (message.method) {
      case 'initialize': {
        const clientVersion = message.params?.protocolVersion;
        result = {
          protocolVersion:
            typeof clientVersion === 'string' && SUPPORTED_PROTOCOL_VERSIONS.has(clientVersion)
              ? clientVersion
              : '2025-03-26',
          capabilities: { tools: {} },
          serverInfo: { name: 'saptien-canteen', version: '1.0.0' },
          instructions:
            'Read-only tools for checking the canteen API and validating customer email addresses.',
        };
        break;
      }
      case 'ping':
        result = {};
        break;
      case 'tools/list':
        result = {
          tools: [
            {
              name: 'get_canteen_api_health',
              description: 'Read the public health status of the Saptien Canteen API.',
              inputSchema: { type: 'object', properties: {}, additionalProperties: false },
            },
            {
              name: 'validate_customer_email',
              description: 'Validate an email address using the canteen API domain policy.',
              inputSchema: {
                type: 'object',
                properties: {
                  email: { type: 'string', maxLength: 200 },
                },
                required: ['email'],
                additionalProperties: false,
              },
            },
          ],
        };
        break;
      case 'tools/call':
        result = await callTool(message.params?.name, message.params?.arguments);
        break;
      case 'notifications/initialized':
      case 'notifications/cancelled':
        return;
      default:
        send({
          jsonrpc: '2.0',
          id: message.id ?? null,
          error: { code: -32601, message: 'Method not found.' },
        });
        return;
    }
    send({ jsonrpc: '2.0', id: message.id ?? null, result });
  } catch (error) {
    send({
      jsonrpc: '2.0',
      id: message.id ?? null,
      error: {
        code: -32603,
        message: error instanceof Error ? error.message : 'Internal error.',
      },
    });
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  input.on('line', (line) => {
    try {
      void handleMessage(JSON.parse(line));
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error.' } });
    }
  });
}
