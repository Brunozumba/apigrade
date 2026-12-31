import React from 'react';
import type {
  IntegrationApiPublic,
  IntegrationCredentialPublic,
  IntegrationEndpointPublic,
  IntegrationPublic,
  IntegrationWebhookPublic,
} from '../shared/integrations';

interface IntegrationGuidesProps {
  integration: IntegrationPublic;
  credentials: IntegrationCredentialPublic[];
  apis: IntegrationApiPublic[];
  endpoints: IntegrationEndpointPublic[];
  webhooks: IntegrationWebhookPublic[];
}

interface AuthDocumentation {
  title: string;
  explanation: string;
  headerExample: string;
  warning?: string;
}

function credentialById(
  credentials: IntegrationCredentialPublic[],
  id: string | null | undefined,
): IntegrationCredentialPublic | undefined {
  return id ? credentials.find((credential) => credential.id === id) : undefined;
}

function describeAuth(credential?: IntegrationCredentialPublic): AuthDocumentation {
  if (!credential) {
    return {
      title: 'Sem credencial associada',
      explanation: 'O ApiGrade não injecta um cabeçalho de autenticação nesta chamada. Só funciona se o fornecedor aceitar acesso público ou se a autenticação estiver configurada noutro cabeçalho/parâmetro.',
      headerExample: '(nenhum cabeçalho de autenticação automático)',
      warning: 'Não coloque uma chave privada directamente no frontend. Quando a API exigir autenticação, associe uma credencial externa guardada no cofre de credenciais do ApiGrade.',
    };
  }

  const header = credential.headerName.trim();
  switch (credential.type) {
    case 'api_key': {
      const name = header || 'X-API-Key';
      return {
        title: `API Key — cabeçalho ${name}`,
        explanation: `O ApiGrade envia a credencial no cabeçalho ${name}. A chave é guardada cifrada no servidor; a interface apresenta apenas a indicação mascarada.`,
        headerExample: `${name}: <API_KEY_DO_FORNECEDOR>`,
      };
    }
    case 'bearer_token':
    case 'custom_token':
      return {
        title: 'Bearer Token',
        explanation: 'O ApiGrade envia o token no cabeçalho Authorization com o esquema Bearer.',
        headerExample: 'Authorization: Bearer <TOKEN_DO_FORNECEDOR>',
      };
    case 'basic_auth':
      return {
        title: 'HTTP Basic Authentication',
        explanation: 'Guarde a credencial no formato utilizador:palavra-passe. O ApiGrade converte-a para Base64 e envia Authorization: Basic. Não é encriptação; use HTTPS.',
        headerExample: 'Authorization: Basic <BASE64_DE_UTILIZADOR_DOIS_PONTOS_PALAVRA_PASSE>',
      };
    case 'api_secret': {
      const name = header || 'X-API-Secret';
      return {
        title: `API Secret — cabeçalho ${name}`,
        explanation: `O segredo é enviado no cabeçalho ${name}; não é convertido em Bearer Token.`,
        headerExample: `${name}: <API_SECRET_DO_FORNECEDOR>`,
      };
    }
    case 'custom_header':
      return {
        title: `Cabeçalho personalizado — ${header || '(nome por configurar)'}`,
        explanation: 'O valor secreto é enviado exactamente no cabeçalho personalizado definido na credencial.',
        headerExample: `${header || '<NOME_DO_CABECALHO>'}: <VALOR_SECRETO>`,
        warning: header ? undefined : 'Defina o nome do cabeçalho antes de testar a ligação.',
      };
    case 'oauth2_client_id':
      return {
        title: 'OAuth 2.0 Client ID (modo de cabeçalho)',
        explanation: `O comportamento actual envia o Client ID num cabeçalho (${header || 'X-Client-Id'}). Isto, por si só, não executa o fluxo OAuth 2.0: não obtém access tokens, não troca authorization codes e não renova refresh tokens.`,
        headerExample: `${header || 'X-Client-Id'}: <CLIENT_ID>`,
        warning: 'Para OAuth 2.0 completo é necessário um adaptador do fornecedor com token URL, grant type, scopes, armazenamento e renovação de tokens. Não trate este cabeçalho como um Bearer Token.',
      };
    case 'oauth2_client_secret':
      return {
        title: 'OAuth 2.0 Client Secret (modo de cabeçalho)',
        explanation: `O comportamento actual envia o Client Secret num cabeçalho (${header || 'X-Client-Secret'}). Não existe troca automática por access token nem renovação de refresh token neste modo.`,
        headerExample: `${header || 'X-Client-Secret'}: <CLIENT_SECRET>`,
        warning: 'O Client Secret nunca deve ser exposto num navegador ou aplicação móvel. Para OAuth 2.0 real, implementar o adaptador específico do fornecedor.',
      };
    case 'webhook_secret':
    case 'hmac_secret':
      return {
        title: 'Segredo de assinatura HMAC-SHA256',
        explanation: 'Este tipo é utilizado para assinar ou validar o corpo bruto de webhooks. Não é enviado como API Key nem como Bearer Token.',
        headerExample: 'X-ApiGrade-Signature: t=<UNIX_TIMESTAMP>,v1=<HMAC_SHA256_HEX>',
        warning: 'Use esta credencial no campo de assinatura de um webhook. Não a seleccione como autenticação normal de uma API.',
      };
    default:
      return {
        title: credential.type,
        explanation: 'A credencial está guardada no ApiGrade. Confirme com a documentação do fornecedor o protocolo e o cabeçalho suportado antes de efectuar chamadas.',
        headerExample: '(confirmar o protocolo do fornecedor)',
      };
  }
}

function curlAuthHeader(auth: AuthDocumentation): string {
  const example = auth.headerExample.trim();
  if (!example || example.startsWith('(') || /HMAC-SHA256/.test(auth.title)) return '';
  return `  -H "${example.replace(/"/g, '\\"')}" \\\n`;
}

function safeHeaders(headers: Record<string, string> | undefined): Array<{ name: string; value: string }> {
  return Object.entries(headers ?? {}).map(([name, value]) => ({
    name,
    value: /authorization|api[-_]?key|secret|token|password|signature|cookie/i.test(name)
      ? '•••••••• (valor ocultado)'
      : value,
  }));
}

function safeQueryParams(params: Record<string, string> | undefined): Array<{ name: string; value: string }> {
  return Object.entries(params ?? {}).map(([name, value]) => ({
    name,
    value: /api[-_]?key|secret|token|password|signature|auth|credential/i.test(name)
      ? '•••••••• (valor ocultado)'
      : value,
  }));
}

function Code({ children }: { children: string }) {
  return (
    <pre className="overflow-x-auto rounded-lg bg-slate-950 p-3 text-[11px] leading-relaxed text-slate-100 whitespace-pre-wrap break-words">
      {children}
    </pre>
  );
}

function AuthBlock({ auth }: { auth: AuthDocumentation }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2 text-xs">
      <div className="font-semibold text-slate-900">Autenticação: {auth.title}</div>
      <p className="text-slate-600">{auth.explanation}</p>
      <Code>{auth.headerExample}</Code>
      {auth.warning && <p className="text-amber-800">{auth.warning}</p>}
    </div>
  );
}

function ApiGuide({
  api,
  credentials,
}: {
  api: IntegrationApiPublic;
  credentials: IntegrationCredentialPublic[];
}) {
  const auth = describeAuth(credentialById(credentials, api.authCredentialId));
  const headers = safeHeaders(api.defaultHeaders);
  const headerText = headers.length
    ? headers.map((header) => `- ${header.name}: ${header.value}`).join('\n')
    : '- Nenhum cabeçalho adicional configurado.';
  const safeParams = safeQueryParams(api.defaultQueryParams);
  const queryText = safeParams.length
    ? safeParams.map(({ name, value }) => `${name}=${/ocultado/.test(value) ? value : encodeURIComponent(value)}`).join('&')
    : '(sem parâmetros predefinidos)';
  return (
    <details className="rounded-xl border border-slate-200 bg-white p-4" open>
      <summary className="cursor-pointer list-none flex flex-wrap items-center gap-2">
        <span className="font-semibold text-slate-900">{api.name}</span>
        <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] text-slate-600">{api.kind === 'managed' ? 'Gerida ApiGrade' : 'API externa'}</span>
        <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] text-slate-600">{api.defaultMethod}</span>
        <span className="ml-auto text-xs text-blue-700">Ver instruções</span>
      </summary>
      <div className="mt-4 space-y-3 text-xs">
        <div><div className="font-semibold text-slate-700">Base URL</div><div className="break-all font-mono text-slate-600">{api.baseUrl || '(não configurada)'}</div></div>
        <div><div className="font-semibold text-slate-700">Versão / ambiente</div><div className="text-slate-600">{api.version || 'não indicada'} · {api.environment}</div></div>
        <div><div className="font-semibold text-slate-700">Método predefinido</div><div className="text-slate-600">{api.defaultMethod}. Cada endpoint pode definir o seu próprio método.</div></div>
        <AuthBlock auth={auth} />
        <div><div className="font-semibold text-slate-700">Cabeçalhos adicionais</div><Code>{headerText}</Code></div>
        <div><div className="font-semibold text-slate-700">Parâmetros de query</div><Code>{queryText}</Code></div>
        <div><div className="font-semibold text-slate-700">Como utilizar</div><p className="text-slate-600">Esta API está registada como origem externa/gerida. O teste e as rotas executadas pelo ApiGrade usam a credencial associada no servidor. Quando o seu sistema chamar directamente o fornecedor, faça a chamada no backend e mantenha os segredos em variáveis de ambiente; nunca copie segredos para JavaScript público.</p></div>
        <Code>{`curl -X ${api.defaultMethod} "${api.baseUrl || '<BASE_URL>'}" \\\n  -H "Accept: application/json" \\\n  -H "Content-Type: application/json" \\\n${curlAuthHeader(auth)}`}</Code>
        <div className="text-slate-500">Timeout: {api.timeoutMs} ms · Limite configurado: {api.rateLimitPerMin} pedidos/min · Retries: {api.retries} · Estado: {api.status}.</div>
        <p className="rounded-lg bg-amber-50 p-3 text-amber-900">Nota de arquitectura: o registo de uma API externa e o seu teste não criam automaticamente um proxy público genérico. Para encaminhar eventos, configure uma Ligação e um destino; para invocar a API externa, o adaptador/worker do ApiGrade utiliza a credencial guardada no servidor.</p>
      </div>
    </details>
  );
}

function EndpointGuide({
  endpoint,
  apis,
  credentials,
}: {
  endpoint: IntegrationEndpointPublic;
  apis: IntegrationApiPublic[];
  credentials: IntegrationCredentialPublic[];
}) {
  const parentApi = apis.find((api) => api.id === endpoint.apiId);
  const credential = credentialById(credentials, endpoint.authCredentialId || parentApi?.authCredentialId);
  const auth = describeAuth(credential);
  const url = /^https?:\/\//i.test(endpoint.path)
    ? endpoint.path
    : `${(parentApi?.baseUrl || '').replace(/\/+$/, '')}/${endpoint.path.replace(/^\/+/, '')}`;
  const headers = safeHeaders(endpoint.headers);
  const headerText = headers.length
    ? headers.map((header) => `- ${header.name}: ${header.value}`).join('\n')
    : '- Nenhum cabeçalho específico configurado.';
  const params = safeQueryParams(endpoint.queryParams);
  const queryText = params.length
    ? params.map(({ name, value }) => `${name}=${/ocultado/.test(value) ? value : encodeURIComponent(value)}`).join('&')
    : '(sem parâmetros específicos)';
  return (
    <details className="rounded-xl border border-slate-200 bg-white p-4">
      <summary className="cursor-pointer list-none flex flex-wrap items-center gap-2">
        <span className="font-semibold text-slate-900">{endpoint.name}</span>
        <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] text-slate-600">{endpoint.method}</span>
        <span className="ml-auto text-xs text-blue-700">Ver instruções</span>
      </summary>
      <div className="mt-4 space-y-3 text-xs">
        <div><div className="font-semibold text-slate-700">URL resolvida</div><div className="break-all font-mono text-slate-600">{url || endpoint.path}</div></div>
        <div><div className="font-semibold text-slate-700">API associada</div><div className="text-slate-600">{parentApi?.name ?? 'Sem API principal associada'}</div></div>
        <AuthBlock auth={auth} />
        <div><div className="font-semibold text-slate-700">Cabeçalhos específicos</div><Code>{headerText}</Code></div>
        <div><div className="font-semibold text-slate-700">Parâmetros de query</div><Code>{queryText}</Code></div>
        <div><div className="font-semibold text-slate-700">Exemplo de chamada</div><Code>{`curl -X ${endpoint.method} "${url || '<URL_DO_ENDPOINT>'}" \\\n  -H "Accept: application/json" \\\n  -H "Content-Type: application/json" \\\n${curlAuthHeader(auth)}${endpoint.sampleBody ? ` \\\n  -d '${JSON.stringify(endpoint.sampleBody)}'` : ''}`}</Code></div>
        <p className="text-slate-500">Timeout: {endpoint.timeoutMs} ms · Limite configurado: {endpoint.rateLimitPerMin} pedidos/min · Estado: {endpoint.status}. O ApiGrade usa esta configuração nos testes e nas operações internas suportadas; não a confunda com um proxy público universal.</p>
      </div>
    </details>
  );
}

function WebhookGuide({
  webhook,
  credentials,
}: {
  webhook: IntegrationWebhookPublic;
  credentials: IntegrationCredentialPublic[];
}) {
  const auth = describeAuth(credentialById(credentials, webhook.authCredentialId));
  const signing = credentialById(credentials, webhook.signingCredentialId);
  const signingName = signing ? signing.name : 'nenhum segredo de assinatura associado';
  const headerText = safeHeaders(webhook.headers);
  const extraHeaders = headerText.length
    ? headerText.map((header) => `${header.name}: ${header.value}`).join('\n')
    : '(sem cabeçalhos personalizados)';
  const sampleBody = JSON.stringify({ event: webhook.events[0] === '*' ? 'example.event' : webhook.events[0], data: { id: 'evt_example' } });
  const signatureCode = `import { createHmac } from 'node:crypto';

const timestamp = Math.floor(Date.now() / 1000);
const rawBody = JSON.stringify(payload);
const digest = createHmac('sha256', process.env.APIGRADE_WEBHOOK_SECRET)
  .update(timestamp + "." + rawBody)
  .digest('hex');
const signature = \`t=\${timestamp},v1=\${digest}\`;
`;
  return (
    <details className="rounded-xl border border-slate-200 bg-white p-4">
      <summary className="cursor-pointer list-none flex flex-wrap items-center gap-2">
        <span className="font-semibold text-slate-900">{webhook.name}</span>
        <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] text-slate-600">{webhook.direction === 'inbound' ? 'Entrada' : 'Saída'}</span>
        <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] text-slate-600">{webhook.method}</span>
        <span className="ml-auto text-xs text-blue-700">Ver instruções</span>
      </summary>
      <div className="mt-4 space-y-3 text-xs">
        <div><div className="font-semibold text-slate-700">URL</div><div className="break-all font-mono text-slate-600">{webhook.direction === 'inbound' ? webhook.ingestUrl : webhook.url}</div></div>
        <div><div className="font-semibold text-slate-700">Eventos</div><div className="text-slate-600">{webhook.events.join(', ') || '*'}</div></div>
        {webhook.direction === 'outbound' ? (
          <>
            <AuthBlock auth={auth} />
            <div><div className="font-semibold text-slate-700">Assinatura de saída</div><div className="text-slate-600">Credencial: {signingName}. HMAC obrigatório: {webhook.requireHmac ? 'sim' : 'não'}.</div></div>
            {signing && <Code>{signatureCode}</Code>}
            <div><div className="font-semibold text-slate-700">Cabeçalhos adicionais</div><Code>{extraHeaders}</Code></div>
            <div><div className="font-semibold text-slate-700">Formato do payload</div><Code>{sampleBody}</Code></div>
            <p className="text-slate-600">O ApiGrade envia o evento para o URL de destino usando o método configurado. Quando existe credencial de assinatura, o corpo bruto é assinado com HMAC-SHA256 e são enviados os cabeçalhos X-ApiGrade-Signature e X-Webhook-Signature. O receptor deve validar a assinatura antes de processar o evento e responder com HTTP 2xx depois de o aceitar.</p>
          </>
        ) : (
          <>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
              <div className="font-semibold text-slate-900">Autenticação de entrada</div>
              <p className="text-slate-600">HMAC obrigatório: {webhook.requireHmac ? 'sim' : 'não'}. Verificação de timestamp: {webhook.verifyTimestamp ? 'sim' : 'não'}; tolerância: {webhook.timestampToleranceSec} segundos.</p>
              <p className="text-slate-600">Segredo de assinatura: {signingName}. A URL contém um token secreto no caminho e deve ser protegida como uma credencial.</p>
              {webhook.authCredentialId && <AuthBlock auth={auth} />}
              {webhook.requireHmac && <Code>{signatureCode}</Code>}
              {!webhook.requireHmac && <p className="text-amber-800">Sem HMAC obrigatório, a protecção depende do token secreto na URL e de qualquer credencial adicional configurada. Recomenda-se activar HMAC quando o emissor o suporta.</p>}
            </div>
            <div><div className="font-semibold text-slate-700">Exemplo de envio</div>
              {webhook.requireHmac ? (
                <Code>{`import { createHmac } from 'node:crypto';

const payload = { event: '${webhook.events[0] === '*' ? 'example.event' : webhook.events[0]}', data: { id: 'evt_123' } };
const rawBody = JSON.stringify(payload);
const timestamp = Math.floor(Date.now() / 1000);
const digest = createHmac('sha256', process.env.APIGRADE_WEBHOOK_SECRET)
  .update(timestamp + "." + rawBody)
  .digest('hex');

await fetch('${webhook.ingestUrl}', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'X-ApiGrade-Event': payload.event,
    'X-Webhook-ID': 'evt_123',
    'X-ApiGrade-Signature': \`t=\${timestamp},v1=\${digest}\`,
  },
  body: rawBody,
});`}</Code>
              ) : (
                <Code>{`curl -X POST "${webhook.ingestUrl}" \\\n  -H "Content-Type: application/json" \\\n  -H "X-ApiGrade-Event: ${webhook.events[0] === '*' ? 'example.event' : webhook.events[0]}" \\\n  -H "X-Webhook-ID: evt_123" \\\n  -d '${sampleBody}'`}</Code>
              )}
            </div>
          </>
        )}
        <p className="text-slate-500">Retries máximos: {webhook.maxRetries} · Backoff inicial: {webhook.retryBackoffMs} ms · Timeout: {webhook.timeoutMs} ms · Limite: {webhook.rateLimitPerMin}/min · Estado: {webhook.status}.</p>
      </div>
    </details>
  );
}

export function IntegrationGuides({
  integration,
  credentials,
  apis,
  endpoints,
  webhooks,
}: IntegrationGuidesProps) {
  const eventsUrl = integration.apiEndpointUrl.replace(/\/api\/v1\/integrations\/.+$/, '/api/v1/integrations/events');
  const apiKeyCredential = credentials.find((credential) =>
    credential.origin === 'apigrade' && credential.type === 'api_key' && credential.direction !== 'outbound'
  );

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-blue-200 bg-blue-50 p-5 space-y-2">
        <h3 className="text-sm font-semibold text-blue-950">Guia de integração — {integration.name}</h3>
        <p className="text-xs text-blue-900">Esta documentação é construída a partir das APIs, endpoints, credenciais e webhooks actualmente configurados. Os valores secretos nunca são apresentados aqui; use os segredos revelados uma única vez na criação/rotação e guarde-os num gestor de segredos.</p>
      </div>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
        <h3 className="text-sm font-semibold text-slate-900">1. API de entrada do ApiGrade — aplicação externa para ApiGrade</h3>
        <div className="text-xs text-slate-600 space-y-1">
          <div><strong>Endpoint:</strong> <span className="break-all font-mono">{eventsUrl}</span></div>
          <div><strong>Método:</strong> POST · <strong>Formato:</strong> application/json</div>
          <div><strong>Autenticação:</strong> API Key gerada pelo ApiGrade, enviada em <code>X-ApiGrade-Key</code>.</div>
          <div><strong>Credencial:</strong> {apiKeyCredential?.name ?? 'API Key Principal'} · prefixo {integration.apiKeyPrefix || '(não disponível)'}.</div>
          <div><strong>Segredo:</strong> a chave completa é apresentada apenas na criação/rotação. Não use o prefixo como chave. Guarde a chave no backend de cada aplicação cliente.</div>
        </div>
        <Code>{`curl -X POST "${eventsUrl}" \\\n  -H "Content-Type: application/json" \\\n  -H "X-ApiGrade-Key: <APIGRADE_API_KEY>" \\\n  -H "Idempotency-Key: <ID_UNICO_DO_EVENTO>" \\\n  -d '{"event":"payment.completed","payload":{"payment_id":"pay_123","amount":15000,"currency":"AOA"}}'`}</Code>
        <p className="text-xs text-slate-600">A autenticação desta API é sempre a chave ApiGrade da integração; não herda a autenticação do fornecedor externo. A autenticação da API externa é usada separadamente nas chamadas de saída que o ApiGrade executa.</p>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
        <h3 className="text-sm font-semibold text-slate-900">2. APIs externas e APIs geridas</h3>
        <p className="text-xs text-slate-600">Cada API mostra o URL base, método, versão, cabeçalhos, parâmetros e o procedimento exacto correspondente à credencial associada. Os segredos externos são injectados pelo servidor, nunca copiados para o frontend.</p>
        {apis.length ? apis.map((api) => <ApiGuide key={api.id} api={api} credentials={credentials} />) : <p className="text-xs text-slate-500">Ainda não existem APIs registadas nesta integração.</p>}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
        <h3 className="text-sm font-semibold text-slate-900">3. Endpoints e métodos</h3>
        <p className="text-xs text-slate-600">Cada endpoint herda a credencial da API associada quando não tem uma credencial própria. O método HTTP e o caminho são específicos do endpoint.</p>
        {endpoints.length ? endpoints.map((endpoint) => <EndpointGuide key={endpoint.id} endpoint={endpoint} apis={apis} credentials={credentials} />) : <p className="text-xs text-slate-500">Ainda não existem endpoints personalizados registados.</p>}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
        <h3 className="text-sm font-semibold text-slate-900">4. Webhooks — entrada e saída</h3>
        <p className="text-xs text-slate-600">Entrada significa que outro sistema envia eventos ao ApiGrade. Saída significa que o ApiGrade envia eventos ao URL do sistema receptor. A direcção determina quem deve instalar o URL e quem assina/valida o evento.</p>
        {webhooks.length ? webhooks.map((webhook) => <WebhookGuide key={webhook.id} webhook={webhook} credentials={credentials} />) : <p className="text-xs text-slate-500">Ainda não existem webhooks configurados.</p>}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-2">
        <h3 className="text-sm font-semibold text-slate-900">5. Credenciais, secrets e segurança</h3>
        <p className="text-xs text-slate-600">As credenciais são separadas por integração, direcção e ambiente. Os valores são cifrados no servidor; esta página mostra apenas metadados mascarados.</p>
        <div className="space-y-2">
          {credentials.map((credential) => (
            <div key={credential.id} className="rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs">
              <div className="flex flex-wrap items-center gap-2"><strong>{credential.name}</strong><span className="rounded bg-white px-2 py-0.5">{credential.origin === 'apigrade' ? 'Gerada pelo ApiGrade' : 'Credencial externa'}</span><span className="font-mono text-slate-500">{credential.type}</span></div>
              <div className="mt-1 text-slate-600">Indicação: {credential.valueHint} · Direcção: {credential.direction} · Ambiente: {credential.environment} · Estado: {credential.status}</div>
              <div className="text-slate-600">Cabeçalho configurado: {credential.headerName || '(automático)'} · Âmbitos: {credential.scopes.join(', ') || '(não definidos)'}</div>
              {credential.expiresAt && <div className="text-slate-600">Expira em: {new Date(credential.expiresAt).toLocaleString()}</div>}
            </div>
          ))}
          {!credentials.length && <p className="text-xs text-slate-500">Sem credenciais registadas.</p>}
        </div>
        <ul className="list-disc pl-5 text-xs text-slate-600 space-y-1">
          <li>Não coloque API keys, tokens ou secrets em código frontend, repositórios públicos ou URLs.</li>
          <li>Use variáveis de ambiente/secret manager no backend e HTTPS em todos os ambientes de produção.</li>
          <li>Rode uma credencial quando houver suspeita de exposição; actualize o sistema cliente durante o período de tolerância configurado.</li>
          <li>O comportamento OAuth2 completo (authorization code, PKCE, access token e refresh token) exige um adaptador específico; Client ID/Secret isolados não equivalem a esse fluxo.</li>
        </ul>
      </section>
    </div>
  );
}
