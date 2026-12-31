import type { HttpMethod } from '../shared/types.ts';

const HTTP_METHODS: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'PROPFIND', 'PROPPATCH', 'MKCOL', 'COPY', 'MOVE', 'LOCK', 'UNLOCK', 'SEARCH', 'REPORT', 'PURGE'];

export interface DiscoveredOpenApiEndpoint {
  path: string;
  method: HttpMethod;
  description: string;
}

export interface ParsedOpenApiDocument {
  title: string;
  version: string;
  endpoints: DiscoveredOpenApiEndpoint[];
  pollingUrl: string | null;
}

function resolveServerUrl(serverUrl: unknown, specUrl: URL): URL | null {
  if (typeof serverUrl !== 'string' || !serverUrl.trim()) return null;
  try {
    const resolved = new URL(serverUrl, specUrl);
    // Never let a third-party OpenAPI document redirect polling to an unrelated host.
    if (resolved.origin !== specUrl.origin || !['https:', 'http:'].includes(resolved.protocol)) return null;
    return resolved;
  } catch {
    return null;
  }
}

export function parseOpenApiDocument(input: unknown, rawSpecUrl: string): ParsedOpenApiDocument | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const spec = input as Record<string, unknown>;
  const isOpenApi = typeof spec.openapi === 'string' || typeof spec.swagger === 'string';
  if (!isOpenApi || !spec.paths || typeof spec.paths !== 'object' || Array.isArray(spec.paths)) return null;

  let specUrl: URL;
  try { specUrl = new URL(rawSpecUrl); } catch { return null; }
  const info = spec.info && typeof spec.info === 'object' ? spec.info as Record<string, unknown> : {};
  const servers = Array.isArray(spec.servers) ? spec.servers : [];
  const firstServer = servers[0] && typeof servers[0] === 'object' ? (servers[0] as Record<string, unknown>).url : null;
  const serverUrl = resolveServerUrl(firstServer, specUrl);
  const paths = spec.paths as Record<string, unknown>;
  const endpoints: DiscoveredOpenApiEndpoint[] = [];

  for (const [path, rawItem] of Object.entries(paths)) {
    if (!path.startsWith('/') || !rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) continue;
    const pathItem = rawItem as Record<string, unknown>;
    for (const method of HTTP_METHODS) {
      const operation = pathItem[method.toLowerCase()];
      if (!operation || typeof operation !== 'object' || Array.isArray(operation)) continue;
      const op = operation as Record<string, unknown>;
      const summary = typeof op.summary === 'string' ? op.summary : '';
      const operationId = typeof op.operationId === 'string' ? op.operationId : '';
      const description = (summary || operationId || (typeof op.description === 'string' ? op.description : '') || path).slice(0, 140);
      endpoints.push({ path, method, description });
      if (endpoints.length >= 100) break;
    }
    if (endpoints.length >= 100) break;
  }

  const getEndpoint = endpoints.find((endpoint) => endpoint.method === 'GET' && !endpoint.path.includes('{'));
  let pollingUrl: string | null = null;
  if (getEndpoint) {
    const fallbackBase = new URL(specUrl.toString());
    fallbackBase.pathname = fallbackBase.pathname.replace(/\\/(?:openapi|swagger|api-docs|v3\\/api-docs)(?:\\.json)?$/i, '') || '/';
    const base = serverUrl || fallbackBase;
    const combined = new URL(base.toString());
    const basePath = combined.pathname.replace(/\/+$/, '');
    const endpointPath = getEndpoint.path.replace(/^\/+/, '');
    combined.pathname = `${basePath}/${endpointPath}`.replace(/\/{2,}/g, '/');
    pollingUrl = combined.toString();
  }

  return {
    title: typeof info.title === 'string' ? info.title.slice(0, 120) : '',
    version: typeof info.version === 'string' ? info.version.slice(0, 40) : '',
    endpoints,
    pollingUrl,
  };
}
