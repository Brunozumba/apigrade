import type { HttpMethod, PrimaryAuthType } from '../shared/types.ts';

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
  apiBaseUrl: string;
  pollingUrl: string | null;
  authType: PrimaryAuthType | 'unknown';
  authHeaderName: string;
  authRequired: boolean;
}

function resolveServerUrl(serverUrl: unknown, specUrl: URL): URL | null {
  if (typeof serverUrl !== 'string' || !serverUrl.trim() || /[{}]/.test(serverUrl)) return null;
  try {
    const resolved = new URL(serverUrl, specUrl);
    // Never let a third-party OpenAPI document redirect polling to an unrelated host.
    if (resolved.origin !== specUrl.origin || !['https:', 'http:'].includes(resolved.protocol)) return null;
    return resolved;
  } catch {
    return null;
  }
}

function inferOpenApiSecurity(spec: Record<string, unknown>): {
  authType: PrimaryAuthType | 'unknown'; authHeaderName: string; authRequired: boolean;
} {
  const isSwagger = typeof spec.swagger === 'string';
  const components = spec.components && typeof spec.components === 'object' ? spec.components as Record<string, unknown> : {};
  const schemes = (isSwagger ? spec.securityDefinitions : components.securitySchemes) as Record<string, unknown> | undefined;
  let requirements: unknown = spec.security;
  if (!Array.isArray(requirements) || requirements.length === 0) {
    const paths = spec.paths && typeof spec.paths === 'object' ? spec.paths as Record<string, unknown> : {};
    let operationSecurity: unknown[] | null = null;
    for (const item of Object.values(paths)) {
      if (!item || typeof item !== 'object') continue;
      for (const operation of Object.values(item as Record<string, unknown>)) {
        if (!operation || typeof operation !== 'object') continue;
        const security = (operation as Record<string, unknown>).security;
        if (Array.isArray(security) && security.length > 0) {
          operationSecurity = security;
          break;
        }
      }
      if (operationSecurity) break;
    }
    if (operationSecurity) requirements = operationSecurity;
  }
  if (!Array.isArray(requirements) || requirements.length === 0) {
    return { authType: 'none', authHeaderName: 'X-API-Key', authRequired: false };
  }
  if (requirements.some((entry) => entry && typeof entry === 'object' && Object.keys(entry as object).length === 0)) {
    return { authType: 'none', authHeaderName: 'X-API-Key', authRequired: false };
  }
  const firstRequirement = requirements.find((entry) => entry && typeof entry === 'object') as Record<string, unknown> | undefined;
  const schemeName = firstRequirement ? Object.keys(firstRequirement)[0] : undefined;
  const scheme = schemeName && schemes && typeof schemes[schemeName] === 'object'
    ? schemes[schemeName] as Record<string, unknown>
    : null;
  if (!scheme) return { authType: 'unknown', authHeaderName: 'X-API-Key', authRequired: true };
  const type = String(scheme.type || '').toLowerCase();
  const schemeValue = String(scheme.scheme || '').toLowerCase();
  if (type === 'http' && schemeValue === 'bearer') {
    return { authType: 'bearer', authHeaderName: 'Authorization', authRequired: true };
  }
  if (type === 'http' && schemeValue === 'basic') {
    return { authType: 'basic', authHeaderName: 'Authorization', authRequired: true };
  }
  if (type === 'apikey') {
    if (String(scheme.in || '').toLowerCase() === 'header' && typeof scheme.name === 'string') {
      return { authType: 'api_key', authHeaderName: scheme.name.slice(0, 64), authRequired: true };
    }
    return { authType: 'unknown', authHeaderName: 'X-API-Key', authRequired: true };
  }
  if (type === 'oauth2' || type === 'openidconnect') {
    return { authType: 'bearer', authHeaderName: 'Authorization', authRequired: true };
  }
  return { authType: 'unknown', authHeaderName: 'X-API-Key', authRequired: true };
}

export function parseOpenApiDocument(input: unknown, rawSpecUrl: string): ParsedOpenApiDocument | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const spec = input as Record<string, unknown>;
  const isOpenApi = typeof spec.openapi === 'string' || typeof spec.swagger === 'string';
  if (!isOpenApi || !spec.paths || typeof spec.paths !== 'object' || Array.isArray(spec.paths)) return null;

  let specUrl: URL;
  try { specUrl = new URL(rawSpecUrl); } catch { return null; }
  const info = spec.info && typeof spec.info === 'object' ? spec.info as Record<string, unknown> : {};
  const security = inferOpenApiSecurity(spec);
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

  const fallbackBase = new URL(specUrl.toString());
  fallbackBase.pathname = fallbackBase.pathname.replace(/\/(?:openapi|swagger|api-docs|v3\/api-docs)(?:\.json)?$/i, '') || '/';
  const apiBase = serverUrl || fallbackBase;
  const getEndpoint = endpoints.find((endpoint) => endpoint.method === 'GET' && !endpoint.path.includes('{'));
  let pollingUrl: string | null = null;
  if (getEndpoint) {
    const combined = new URL(apiBase.toString());
    const basePath = combined.pathname.replace(/\/+$/, '');
    const endpointPath = getEndpoint.path.replace(/^\/+/, '');
    combined.pathname = `${basePath}/${endpointPath}`.replace(/\/{2,}/g, '/');
    pollingUrl = combined.toString();
  }

  return {
    title: typeof info.title === 'string' ? info.title.slice(0, 120) : '',
    version: typeof info.version === 'string' ? info.version.slice(0, 40) : '',
    endpoints,
    apiBaseUrl: apiBase.toString(),
    pollingUrl,
    ...security,
  };
}
