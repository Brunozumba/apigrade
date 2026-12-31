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

## Descoberta automática de serviços

As aplicações podem detectar a API pública do ApiGrade sem credenciais:

- `GET /.well-known/apigrade.json`
- `GET /connect/v1/discovery`
- `GET /connect/v1/health`
- `GET /connect/v1/apps/resolve?url=https%3A%2F%2Fapp.exemplo` (resolve uma aplicação registada pelo URL público)

A resposta descreve a versão do protocolo, capacidades e endpoints. O endpoint de recepção compatível com o protocolo Connect é:

`POST /connect/v1/events/{integrationId}`

É um alias do endpoint legado e aceita `X-ApiGrade-Key` ou `Authorization: Bearer`. A descoberta é pública; o envio de eventos continua autenticado. Não se deve confundir descoberta pública com autorização para aceder a dados privados.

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

## Variáveis e segredos: o que pertence a cada sistema

A descoberta pública do ApiGrade não substitui as credenciais privadas dos fornecedores ou os dados comerciais da aplicação ligada.

| Elemento | Onde é gerido | Deve ser colocado no AI Studio de cada app? |
|---|---|---|
| URL/base do ApiGrade | Descoberta pública `/.well-known/apigrade.json` | Não é segredo; basta o URL |
| API Key da integração ApiGrade | ApiGrade → Integrações → credenciais da aplicação | Só quando a aplicação envia eventos por backend; deve ser provisionada por autorização segura |
| Segredo HMAC de webhook | ApiGrade gera por integração; destino usa-o para validar assinaturas | Não deve ser público nem partilhado entre aplicações |
| APIGRADE_SERVER_SECRET | Não é uma variável obrigatória do protocolo público implementado | Não inventar nem reutilizar como chave global |
| Comerciante / IBAN no Neon | Base de dados do Paguei | Não é fornecido pelo ApiGrade |
| MOMENU_API_KEY | Conta/ambiente de pagamentos MoMenu, gerido pelo Paguei | Continua a ser segredo exclusivo do Paguei |
| Pagamentos reais | Paguei + MoMenu + webhook + conta do comerciante | Exigem testes reais controlados; a descoberta ApiGrade não os valida |

**Importante:** HTTP 401 da MoMenu não é corrigido pelo ApiGrade. Significa que a chamada à MoMenu não foi autenticada com uma chave válida para esse ambiente/conta, ou que o formato/cabeçalho não corresponde ao contrato MoMenu. Nunca enviar a chave MoMenu para o ApiGrade.

## Estado real da ligação automática

O ApiGrade publica agora descoberta pública e um endpoint compatível de recepção de eventos. Isto permite que uma aplicação detecte capacidades e endpoints sem credenciais. O endpoint de eventos continua protegido por API Key.

A ligação sem copiar credenciais exige um fluxo de autorização de utilizador (OAuth 2.1/PKCE ou pairing de utilização única) e um pequeno adaptador em cada aplicação. Esse fluxo ainda não está implementado nesta versão. Portanto, não considerar o onboarding "colar apenas o URL e fica tudo ligado" como concluído.

## Segurança

- A API Key não é guardada em texto simples.
- Segredos externos são encriptados com a chave de encriptação do ApiGrade.
- A interface só apresenta prefixos e valores mascarados depois da criação.
- Os endpoints de gestão exigem sessão autenticada e protecção CSRF.
- Eventos e entregas são isolados por proprietário.
- O envio externo usa validação SSRF e timeout.

## Associação de recursos existentes

O painel central pode associar APIs principais, APIs secundárias e webhooks já existentes. A associação é apenas uma ligação relacional: não copia, move, apaga nem altera o recurso original. Cada recurso só pode estar associado a uma integração por proprietário. A remoção da associação não apaga o recurso.

## O que falta antes de produção

- Fluxo OAuth 2.0 completo, incluindo autorização, armazenamento seguro de refresh tokens e renovação automática.
- Gestão avançada de destinos e regras condicionais pela interface.
- Testes end-to-end com Neon e um receptor HTTP externo real.
- Testes de concorrência do worker e de encaminhamento entre integrações internas.
- Rever a protecção dos payloads: os eventos são actualmente guardados em JSONB no PostgreSQL e não têm encriptação adicional ao nível da aplicação.
- Confirmar o agendamento do worker no ambiente de alojamento. O cron incluído no Vercel Hobby corre diariamente; para processamento frequente é necessário um runtime persistente ou um scheduler externo.

As APIs e webhooks antigos continuam a ser os registos originais. A associação central não migra nem elimina esses registos.

## Emparelhamento seguro por código de utilização única

O proprietário da integração pode iniciar o emparelhamento através de uma sessão autenticada:

- `POST /api/integrations/{integrationId}/pairing-codes` — emite um código aleatório de utilização única, válido por 10 minutos.
- `POST /connect/v1/pair/exchange` — recebe `{ "code": "..." }` e troca o código por credenciais novas e específicas da aplicação.

Regras de segurança:
- O código bruto só é devolvido uma vez; a base de dados guarda apenas o hash SHA-256.
- A emissão de um novo código revoga os códigos pendentes anteriores dessa integração.
- A troca usa uma actualização condicional atómica no PostgreSQL para impedir reutilização concorrente.
- O endpoint de troca tem limitação de tentativas por endereço IP.
- A troca emite uma nova API Key e um novo segredo HMAC para a integração. As credenciais anteriores dessa integração deixam de funcionar.
- A aplicação cliente deve guardar a API Key e o segredo HMAC exclusivamente no seu backend/gestor de segredos. Nunca os deve devolver ao browser, registar em logs ou enviar para outra aplicação.
- O código de emparelhamento também é uma credencial temporária: deve ser transmitido apenas ao backend da aplicação que está a ser ligada.

Este fluxo elimina a cópia manual de chaves permanentes. Ainda exige que o proprietário autorize a emissão do código e que o código temporário chegue ao backend cliente. Não é OAuth 2.1/PKCE nem uma autorização silenciosa pelo browser.

## Recepção no URL base `/webhooks`

Alguns fornecedores só permitem configurar um URL fixo e não aceitam um identificador dinâmico no caminho. Para esses casos, o ApiGrade aceita também o URL base `/webhooks`, mas apenas quando existe exactamente **um** webhook de entrada activo na conta.

- Com um único webhook de entrada activo, o pedido é encaminhado para esse webhook.
- Com zero webhooks activos, a API responde `404`.
- Com mais de um webhook de entrada activo, a API responde `409` e exige o URL específico `/webhooks/{slug}`.
- O modo base não desactiva nem contorna a validação HMAC, a protecção contra replay, a idempotência, os registos de auditoria ou as regras de encaminhamento. Reutiliza o mesmo processador do URL com slug.

Para contas com vários webhooks, continue a utilizar o URL específico mostrado no painel.

## Ligação automática de API externa (plug and play)

No menu de APIs, a opção **Conectar API Externa** aceita um URL base e o botão **Detectar e criar automaticamente** executa o seguinte fluxo para origens públicas:

1. Valida o URL e o DNS contra SSRF.
2. Detecta os métodos HTTP, o formato da resposta, os cabeçalhos e os campos JSON observáveis.
3. Cria a API principal externa com o URL exacto como origem.
4. Gera automaticamente um endpoint API proxy e um webhook de entrada associado.
5. Deriva os nomes técnicos e slugs do hostname e do caminho do URL, nunca do nome pessoal do utilizador.
6. Activa polling automático quando a origem permite GET; o ApiGrade consulta directamente o URL de origem e publica diferenças como eventos.

A detecção não inventa credenciais. Se a origem exigir autenticação ou assinatura HMAC, a criação automática fica suspensa até ser fornecida a credencial verdadeira. Não se deve enviar uma chave gerada pelo ApiGrade como se fosse a chave da API externa.

O webhook criado é o receptor de eventos no ApiGrade. Para receber eventos push em tempo real, a plataforma de origem tem de permitir registar o URL de callback gerado e, quando aplicável, o segredo de assinatura. O ApiGrade não consegue configurar remotamente um fornecedor que não exponha uma API de gestão de webhooks. Nesses casos, o polling é o mecanismo de consumo automático suportado.

A repetição da detecção para o mesmo URL não cria duplicados; o utilizador é encaminhado para a integração já existente.

### Detecção avançada e recuperação automática

A detecção tenta consultar automaticamente documentos OpenAPI/Swagger comuns (até quatro caminhos candidatos, com limite de tamanho e timeout). Quando encontra um documento válido, importa até 100 operações HTTP para o catálogo da API, infere eventos a partir dos caminhos/descrições e selecciona uma operação GET sem parâmetros obrigatórios como alvo de polling.

Se não existir OpenAPI, o ApiGrade utiliza os métodos e a resposta observados no URL base. Não cria uma integração quando a origem está inacessível e não existe documentação detectável, nem quando a autenticação obrigatória não está configurada.

O polling usa o URL de leitura detectado, validado por DNS/SSRF e limitado ao mesmo domínio da origem. As falhas transitórias são registadas e recuperadas com backoff exponencial, limitado a uma hora; execuções simultâneas da mesma origem são bloqueadas. O painel apresenta falhas consecutivas, erro mais recente e próxima tentativa prevista.

As chamadas de leitura GET/HEAD/OPTIONS repetem automaticamente falhas de rede e respostas HTTP transitórias (408, 425, 429 e 5xx). As entregas de webhook repetem apenas falhas transitórias; erros permanentes de configuração/autorização (por exemplo 401, 403, 404 ou 422) seguem directamente para dead-letter, evitando tentativas inúteis.

**Limites que exigem autorização externa:** o ApiGrade não consegue inventar uma API key, conceder permissões, nem registar remotamente um webhook num fornecedor que não disponibilize uma operação de gestão de subscrições. Quando existe apenas uma API de leitura, o polling é a alternativa automática; para eventos push em tempo real, o URL gerado tem de ser aceite pela plataforma de origem. A execução contínua do polling também depende de o runtime manter o worker activo ou chamar o endpoint autenticado de cron.
