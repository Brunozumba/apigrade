import React from 'react';
import type { PrimaryApiPublic, WebhookPublic } from '../shared/types';

function primaryAuthDescription(api: PrimaryApiPublic): string {
  switch (api.authType) {
    case 'api_key':
      return `API Key no cabeçalho ${api.authHeaderName || 'X-API-Key'}.`;
    case 'bearer':
      return 'Bearer Token no cabeçalho Authorization: Bearer.';
    case 'basic':
      return 'HTTP Basic Authentication no cabeçalho Authorization. A ligação tem de utilizar HTTPS.';
    case 'custom_header':
      return `Cabeçalho personalizado: ${api.authHeaderName || 'nome não definido'}.`;
    case 'none':
      return 'Sem autenticação configurada na origem.';
    default:
      return 'Mecanismo configurado na API de origem. Confirme o contrato do fornecedor.';
  }
}

function webhookAuthDescription(webhook: WebhookPublic): string {
  if (webhook.authType === 'hmac') {
    return 'HMAC-SHA256. A assinatura deve ser validada sobre o corpo bruto do pedido e o timestamp, usando o segredo de assinatura configurado.';
  }
  if (webhook.authType === 'api_key') {
    return `API Key no cabeçalho ${webhook.authHeaderName || 'X-API-Key'}.`;
  }
  if (webhook.authType === 'bearer') return 'Bearer Token no cabeçalho Authorization.';
  if (webhook.authType === 'basic') return 'HTTP Basic Authentication. Utilizar HTTPS.';
  if (webhook.authType === 'custom_header') {
    return `Cabeçalho personalizado: ${webhook.authHeaderName || 'nome não definido'}.`;
  }
  return 'Sem autenticação adicional configurada. Proteja o URL de ingestão e limite a sua divulgação.';
}

function safeEndpointUrl(baseUrl: string, path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return `${baseUrl.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

export const WorkspaceApiDocumentation: React.FC<{
  primaryApis: PrimaryApiPublic[];
  webhooks: WebhookPublic[];
}> = ({ primaryApis, webhooks }) => {
  const hasContent = primaryApis.length > 0 || webhooks.length > 0;

  if (!hasContent) return null;

  return (
    <section className="space-y-5">
      <div>
        <h2 className="font-display text-xl font-bold text-slate-900">Documentação das APIs principais e webhooks</h2>
        <p className="mt-1 text-sm text-slate-600">
          Instruções construídas a partir da configuração guardada no ApiGrade. As credenciais privadas da API de origem não são incluídas nos exemplos.
        </p>
      </div>

      {primaryApis.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-500">APIs principais / origens</h3>
          {primaryApis.map((api) => (
            <details key={api.id} className="rounded-xl border border-slate-200 bg-white p-4" open>
              <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2">
                <span className="font-semibold text-slate-900">{api.name}</span>
                <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] text-slate-600">
                  {api.isManaged ? 'Gerida pelo ApiGrade' : 'Origem externa'}
                </span>
                <span className="ml-auto text-xs text-slate-500">{api.status === 'active' ? 'Activa' : 'Suspensa'}</span>
              </summary>
              <div className="mt-4 space-y-3 text-xs">
                <div>
                  <div className="font-semibold text-slate-700">URL base da origem</div>
                  <code className="break-all font-mono text-slate-600">{api.baseUrl}</code>
                </div>
                <div>
                  <div className="font-semibold text-slate-700">Autenticação da origem</div>
                  <p className="text-slate-600">{primaryAuthDescription(api)}</p>
                  <p className="mt-1 text-slate-500">
                    {api.hasSecretConfigured ? `Credencial configurada (${api.maskedSecretHint || 'valor ocultado'}).` : 'Não existe segredo guardado nesta configuração.'}
                    {api.secretNeedsReentry ? ' A credencial existente não pode ser descodificada; é necessária nova configuração.' : ''}
                  </p>
                </div>
                <div>
                  <div className="font-semibold text-slate-700">Métodos permitidos</div>
                  <p className="font-mono text-slate-600">{api.allowedMethods.join(', ') || 'Não especificados'}</p>
                </div>
                <div>
                  <div className="font-semibold text-slate-700">Endpoints configurados</div>
                  {api.endpoints.length > 0 ? (
                    <div className="mt-2 space-y-2">
                      {api.endpoints.map((endpoint) => {
                        const url = safeEndpointUrl(api.baseUrl, endpoint.path);
                        return (
                          <div key={endpoint.id} className="rounded-lg border border-slate-100 bg-slate-50 p-3">
                            <div className="font-semibold text-slate-800">{endpoint.description || endpoint.path}</div>
                            <div className="mt-1 break-all font-mono text-slate-600">{endpoint.method} {url}</div>
                            <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-words rounded bg-slate-950 p-3 text-[11px] text-slate-100">
                              {`curl -X ${endpoint.method} "${url}" \\\n  -H "Accept: application/json" \\\n  -H "Content-Type: application/json"`}
                            </pre>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-slate-500">Ainda não existem endpoints definidos para esta API.</p>
                  )}
                </div>
                {api.inboundWebhookUrl && (
                  <div>
                    <div className="font-semibold text-slate-700">URL de recepção de eventos desta API</div>
                    <code className="mt-1 block break-all font-mono text-slate-600">{api.inboundWebhookUrl}</code>
                    <p className="mt-1 text-amber-800">Este URL contém um token de ingestão. Partilhe-o apenas com o fornecedor que deve enviar eventos. HMAC configurado: {api.hasWebhookSigningSecret ? 'sim' : 'não'}.</p>
                  </div>
                )}
                <div className="rounded-lg bg-blue-50 p-3 text-blue-900">
                  A API principal representa a origem e as credenciais privadas utilizadas pelo backend. Para consumir uma API gerada pelo ApiGrade, utilize a API secundária correspondente, o respectivo endpoint e a sua API Key de consumidor. Nunca exponha a chave da origem no browser.
                </div>
              </div>
            </details>
          ))}
        </div>
      )}

      {webhooks.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Webhooks / eventos</h3>
          {webhooks.map((webhook) => {
            const inbound = webhook.direction === 'inbound';
            const url = inbound ? webhook.generatedIngestUrl : webhook.targetUrl;
            const method = inbound ? 'POST' : (webhook.method || 'POST');
            const eventList = webhook.subscribedEvents.length ? webhook.subscribedEvents.join(', ') : 'Todos os eventos';
            const headers = Object.keys(webhook.customHeaders || {});
            const signatureExample = `import { createHmac } from 'node:crypto';\n\nconst timestamp = Math.floor(Date.now() / 1000);\nconst rawBody = JSON.stringify(payload);\nconst digest = createHmac('sha256', process.env.APIGRADE_WEBHOOK_SECRET)\n  .update(timestamp + "." + rawBody)\n  .digest('hex');\nconst signature = \`t=\${timestamp},v1=\${digest}\`;`;
            return (
              <details key={webhook.id} className="rounded-xl border border-slate-200 bg-white p-4">
                <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-900">{webhook.name}</span>
                  <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] text-slate-600">{inbound ? 'Entrada' : 'Saída'}</span>
                  <span className="ml-auto text-xs text-slate-500">{webhook.status === 'active' ? 'Activo' : 'Inactivo'}</span>
                </summary>
                <div className="mt-4 space-y-3 text-xs">
                  <div>
                    <div className="font-semibold text-slate-700">{inbound ? 'URL para o fornecedor enviar eventos' : 'URL de destino que recebe eventos'}</div>
                    <code className="mt-1 block break-all font-mono text-slate-600">{url || '(não configurado)'}</code>
                  </div>
                  <div>
                    <div className="font-semibold text-slate-700">Método e autenticação</div>
                    <p className="text-slate-600">{method} · {webhookAuthDescription(webhook)}</p>
                    {webhook.signingSecretHint && <p className="mt-1 text-slate-500">Indicação do segredo: {webhook.signingSecretHint}. O valor completo não é apresentado nesta documentação.</p>}
                  </div>
                  <div>
                    <div className="font-semibold text-slate-700">Eventos</div>
                    <p className="text-slate-600">{eventList}</p>
                  </div>
                  {headers.length > 0 && (
                    <div>
                      <div className="font-semibold text-slate-700">Nomes dos cabeçalhos personalizados</div>
                      <p className="text-slate-600">{headers.join(', ')} (os valores não são apresentados)</p>
                    </div>
                  )}
                  {inbound && webhook.authType === 'hmac' && (
                    <div>
                      <div className="font-semibold text-slate-700">Assinatura HMAC-SHA256</div>
                      <p className="text-slate-600">O emissor deve assinar o timestamp Unix, um ponto e o corpo HTTP bruto, nessa ordem. Envie a assinatura no formato t=&lt;timestamp&gt;,v1=&lt;digest_hex&gt; através do cabeçalho de assinatura configurado.</p>
                      <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded bg-slate-950 p-3 text-[11px] text-slate-100">{signatureExample}</pre>
                    </div>
                  )}
                  <div>
                    <div className="font-semibold text-slate-700">Exemplo de pedido</div>
                    <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded bg-slate-950 p-3 text-[11px] text-slate-100">
                      {`curl -X ${method} "${url || '<WEBHOOK_URL>'}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"event":"${webhook.subscribedEvents[0] || 'example.event'}","data":{"id":"evt_example"}}'`}
                    </pre>
                  </div>
                  <p className="text-slate-500">Tentativas máximas: {webhook.maxRetries} · Intervalo inicial de retry: {webhook.retryBackoffMs} ms · Entregas: {webhook.deliveredCount} · Falhas: {webhook.failedCount}.</p>
                  <p className="text-amber-800">Trate o URL de ingestão e os segredos de assinatura como credenciais. Não publique estes valores em repositórios, logs ou código do navegador.</p>
                </div>
              </details>
            );
          })}
        </div>
      )}
    </section>
  );
};
