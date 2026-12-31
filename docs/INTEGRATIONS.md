# ApiGrade — Integrações

## Estado desta implementação

Esta documentação descreve a primeira versão funcional do módulo de Integrações. A funcionalidade é persistida no Neon PostgreSQL e utiliza a autenticação de utilizador já existente no ApiGrade.

## Criar uma integração

No painel, abrir **Integrações → Criar integração** e indicar nome, categoria, ambiente e URL principal opcional.

Na criação são gerados:
- um identificador único;
- uma API Key (ag_api_...), guardada apenas como hash;
- um segredo HMAC de webhook, guardado encriptado;
- um URL de recepção de eventos.

A API Key e o segredo HMAC são apresentados apenas uma vez. Guardar ambos num gestor de palavras-passe. A rotação revoga imediatamente as credenciais anteriores.

## Enviar eventos para o ApiGrade

Endpoint:

POST /api/integrations/{integrationId}/events

Autenticação: enviar a API Key no cabeçalho X-ApiGrade-Key ou como Authorization: Bearer <API_KEY>.

Cabeçalhos recomendados:
- Content-Type: application/json
- X-Event-Id: identificador único do evento
- X-Event-Type: payment.completed

Exemplo:

~~~bash
curl -X POST "https://SEU-DOMINIO/api/integrations/INTEGRATION_ID/events" \
  -H "Content-Type: application/json" \
  -H "X-ApiGrade-Key: ag_api_SUA_CHAVE" \
  -H "X-Event-Id: evt_123456" \
  -H "X-Event-Type: payment.completed" \
  -d '{"type":"payment.completed","data":{"paymentId":"pay_123","amount":2500}}'
~~~

Resposta aceite: HTTP 202. Se o mesmo identificador de evento for enviado novamente para a mesma integração, o ApiGrade responde com duplicate: true e não cria outra entrega.

## Criar ligações

Na página de detalhes da integração, criar uma ligação de saída com:
- nome;
- URL HTTP/HTTPS pública de destino;
- tipo de evento, ou * para todos os eventos.

Os destinos são validados contra URLs locais e endereços IP privados. No envio, os redireccionamentos voltam a ser validados para reduzir o risco de SSRF.

## Entrega e tentativas

Os eventos correspondentes às regras criam registos persistentes em integration_deliveries. O worker envia JSON por HTTP, com:
- X-ApiGrade-Signature (HMAC-SHA256 com timestamp);
- X-ApiGrade-Timestamp;
- X-Event-Id;
- X-Event-Type;
- Idempotency-Key.

As entregas falhadas são reagendadas com backoff exponencial até ao limite definido na regra. Depois passam para dead_letter.

O worker é executado pelo endpoint autenticado /api/internal/cron-tick. No Vercel Hobby, a configuração incluída agenda uma execução diária; por isso, não é adequada para retries de baixa latência. Para processamento frequente, configurar um scheduler externo gratuito que chame o endpoint com X-Cron-Secret, ou usar um runtime persistente com worker contínuo. Não é necessário contratar um plano pago para testar o módulo.

## Segurança

- A API Key não é guardada em texto simples.
- Segredos externos são encriptados com a chave de encriptação do ApiGrade.
- A interface só apresenta prefixos e valores mascarados depois da criação.
- Os endpoints de gestão exigem sessão autenticada e protecção CSRF.
- Eventos e entregas são isolados por proprietário.
- O envio externo usa validação SSRF e timeout.

## Associação de recursos existentes

O painel central pode associar APIs principais, APIs secundárias e webhooks já existentes. A associação é apenas uma ligação relacional: não copia, move, apaga nem altera o recurso original. Cada recurso só pode estar associado a uma integração por proprietário. A remoção da associação não apaga o recurso.

## Limitações desta fase

Ainda não estão disponíveis na interface:
- autenticação configurável por destino (Bearer, Basic, API Key e headers personalizados);
- transformação e filtros avançados de payload;
- gestão de categorias personalizadas, logótipos e etiquetas;
- gestão completa de destinos múltiplos e regras condicionais;
- visualização detalhada das respostas de cada entrega e replay manual;
- OAuth 2.0 e renovação automática de tokens.

Estas capacidades devem ser acrescentadas em fases seguintes antes de considerar o módulo integralmente concluído para produção.
