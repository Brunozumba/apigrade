import React, { useState } from 'react';
import { BookOpen, ChevronDown, ChevronUp, HelpCircle, Search, X } from 'lucide-react';

export interface GlossaryItem {
  key: string;
  term: string;
  simpleTitle: string;
  category: 'APIs' | 'Webhooks' | 'Eventos' | 'Segurança';
  summary: string;
  analogy: string;
  whereUsed: string;
}

export const GLOSSARY_ITEMS: GlossaryItem[] = [
  {
    key: 'api',
    term: 'API',
    simpleTitle: 'Ponte de ligação entre aplicações',
    category: 'APIs',
    summary:
      'É a forma como dois programas ou sites conversam entre si automaticamente para pedir ou enviar informações (por exemplo, confirmar um pagamento ou consultar clientes).',
    analogy:
      'Pense numa API como um empregado de mesa: leva o pedido da sua aplicação até à cozinha (o outro sistema) e traz a resposta de volta.',
    whereUsed: 'Menu "Inserir API" e "APIs & URLs Geradas"',
  },
  {
    key: 'base-url',
    term: 'URL Base da API',
    simpleTitle: 'Endereço principal onde a API responde',
    category: 'APIs',
    summary:
      'É o endereço web inicial (ex: https://api.meusite.com/v1) que serve de ponto de partida para todos os pedidos feitos à API.',
    analogy:
      'É como a morada principal de um prédio. Cada funcionalidade específica (ex: /pagamentos ou /clientes) é o número de um apartamento dentro desse prédio.',
    whereUsed: 'Menu "Inserir API" e "APIs & URLs Geradas"',
  },
  {
    key: 'api-key',
    term: 'API Key (Chave de Acesso)',
    simpleTitle: 'Senha secreta para autorizar pedidos (Opcional)',
    category: 'Segurança',
    summary:
      'Um código secreto que identifica quem está a usar a API. No ApiGrade, ao inserir uma API original, a API Key é opcional — só precisa de a preencher se a sua API a exigir.',
    analogy:
      'Funciona como um cartão de entrada num edifício. Se a API for pública, a porta está aberta e não precisa de chave.',
    whereUsed: 'Menu "Inserir API" e "Chaves de Acesso"',
  },
  {
    key: 'primary-api',
    term: 'API Principal (Original)',
    simpleTitle: 'A sua API verdadeira ligada uma única vez',
    category: 'APIs',
    summary:
      'É o sistema original que já possui (por exemplo, a sua API de pagamentos, loja ou CRM). Guarda as credenciais no servidor encriptado do ApiGrade para nunca as espalhar por várias apps.',
    analogy:
      'É o cofre principal. Em vez de dar a chave do cofre a 10 pessoas, guarda-a no ApiGrade e cria acessos separados para cada uma.',
    whereUsed: 'Menu "Inserir API"',
  },
  {
    key: 'secondary-api',
    term: 'API Secundária (Cópias 1 a 10)',
    simpleTitle: 'Endereços seguros gerados a partir da API Principal',
    category: 'APIs',
    summary:
      'A partir de 1 API Principal, o ApiGrade cria até 10 endereços próprios (/v1/nome-01 até 10), cada um com a sua própria chave de acesso e Webhook, sem nunca revelar a chave da API original.',
    analogy:
      'São chaves copiadas com controlo individual: se quiser desligar o acesso de uma app específica, desactiva apenas a API 03 sem afectar as outras.',
    whereUsed: 'Menu "APIs & URLs Geradas"',
  },
  {
    key: 'webhook',
    term: 'Webhook',
    simpleTitle: 'Aviso automático em tempo real entre apps',
    category: 'Webhooks',
    summary:
      'É um endereço URL que recebe notificações instantâneas sempre que algo importante acontece (ex: "nova venda" ou "pagamento aprovado"), sem ter de ficar a perguntar de minuto a minuto.',
    analogy:
      'É como receber uma SMS do banco assim que entra dinheiro na conta, em vez de abrir a app do banco 50 vezes por dia para verificar.',
    whereUsed: 'Menu "Webhooks & Reencaminhamento"',
  },
  {
    key: 'webhook-inbound',
    term: 'Gerar Webhook (Para Receber Eventos)',
    simpleTitle: 'URL personalizado ApiGrade para receber avisos de fora',
    category: 'Webhooks',
    summary:
      'O ApiGrade gera um endereço personalizado e legível com o domínio ApiGrade (ex: https://api.apigrade.com/webhooks/pagamentos-loja), sem números aleatórios, e permite gerar até 10 variantes ligadas (-01 a -10) que recebem os mesmos eventos.',
    analogy:
      'É a sua caixa de correio personalizada no ApiGrade, com até 10 cópias automáticas para distribuir o mesmo aviso por várias equipas ou sistemas.',
    whereUsed: 'Menu "Webhooks & Reencaminhamento" → Gerar URL de Webhook',
  },
  {
    key: 'webhook-outbound',
    term: 'Inserir Webhook de uma App (Destino)',
    simpleTitle: 'URL da sua app para onde o ApiGrade envia eventos + até 10 variantes',
    category: 'Webhooks',
    summary:
      'Quando já tem uma app, site, Zapier, Make ou n8n pronto a receber avisos, cola aqui o URL HTTPS dessa app. A partir desse webhook principal inserido também pode gerar até 10 variantes que recebem automaticamente os mesmos eventos.',
    analogy:
      'É a morada de entrega principal das suas apps, que pode desdobrar em até 10 endereços secundários para que o mesmo evento chegue a várias aplicações em simultâneo.',
    whereUsed: 'Menu "Webhooks & Reencaminhamento" → Inserir Webhook Existente',
  },
  {
    key: 'forwarding',
    term: 'Reencaminhamento de Eventos',
    simpleTitle: 'Enviar automaticamente o que chega para outras apps',
    category: 'Webhooks',
    summary:
      'Quando um evento entra num Webhook gerado ou é detectado numa API, o ApiGrade distribui-o automaticamente para todas as apps interessadas — e também permite reencaminhar manualmente a partir do Histórico.',
    analogy:
      'Funciona como um reencaminhamento de e-mails: chega uma mensagem a um único endereço e ela segue automaticamente para o telemóvel, computador e equipa.',
    whereUsed: 'Menus "Webhooks & Reencaminhamento", "Eventos" e "Histórico & Falhas"',
  },
  {
    key: 'event',
    term: 'Evento',
    simpleTitle: 'Nome do acontecimento que dispara um aviso',
    category: 'Eventos',
    summary:
      'É uma etiqueta simples que identifica o que aconteceu — por exemplo, "payment.created" (pagamento criado) ou "order.completed" (encomenda concluída). Pode criar os seus próprios nomes.',
    analogy:
      'É o assunto de uma notificação. Permite escolher exactamente que tipo de avisos cada app deve receber.',
    whereUsed: 'Menu "Eventos"',
  },
  {
    key: 'polling',
    term: 'Verificação Automática (Polling)',
    simpleTitle: 'Consultar a API de tempos em tempos quando ela não tem Webhook',
    category: 'APIs',
    summary:
      'Algumas APIs antigas não enviam Webhooks sozinhas. Ao activar o Polling, o ApiGrade visita essa API automaticamente (ex: a cada 60 segundos), detecta novidades e cria eventos para as suas apps.',
    analogy:
      'É como um assistente que passa na caixa de correio de hora a hora e, quando vê uma carta nova, avisa-o imediatamente.',
    whereUsed: 'Menu "Inserir API" → Opções Avançadas',
  },
  {
    key: 'hmac',
    term: 'Assinatura de Segurança (HMAC)',
    simpleTitle: 'Selo digital que prova que o aviso veio mesmo do ApiGrade',
    category: 'Segurança',
    summary:
      'Um código criptográfico enviado junto com o Webhook para garantir que a mensagem é autêntica e não foi alterada por terceiros pelo caminho.',
    analogy:
      'É como um lacre oficial numa carta registada: quem recebe sabe imediatamente que não foi falsificada.',
    whereUsed: 'Menu "Webhooks & Reencaminhamento" e "Guia & Exemplos"',
  },
  {
    key: 'idempotency',
    term: 'Anti-Duplicação (Idempotência)',
    simpleTitle: 'Garantia de não processar o mesmo evento duas vezes',
    category: 'Eventos',
    summary:
      'Um código opcional associado ao evento. Se o mesmo aviso for enviado duas vezes por engano (por exemplo, falha de internet), o ApiGrade reconhece-o e ignora o duplicado.',
    analogy:
      'É como o número de uma factura: impede que o mesmo pagamento seja cobrado duas vezes.',
    whereUsed: 'Menu "Eventos" → Enviar Evento Manualmente',
  },
  {
    key: 'dlq',
    term: 'Fila de Falhas (Dead Letter Queue / DLQ)',
    simpleTitle: 'Lista de avisos que não puderam ser entregues',
    category: 'Eventos',
    summary:
      'Se uma app de destino estiver offline, o ApiGrade tenta reenviar várias vezes automaticamente. Se continuar offline, guarda o evento nesta fila para que possa reenviar manualmente quando a app voltar.',
    analogy:
      'É como uma encomenda que fica guardada nos correios quando não está ninguém em casa, pronta para pedir nova entrega.',
    whereUsed: 'Menu "Histórico & Falhas"',
  },
  {
    key: 'rate-limit',
    term: 'Limite de Pedidos (Rate Limit)',
    simpleTitle: 'Número máximo de pedidos permitidos por minuto',
    category: 'Segurança',
    summary:
      'Define quantas vezes por minuto uma aplicação pode chamar cada API Secundária, protegendo a sua API original contra sobrecargas ou abusos.',
    analogy:
      'É como um semáforo à entrada de uma ponte para evitar engarrafamentos.',
    whereUsed: 'Menu "APIs & URLs Geradas"',
  },
];

export const MENU_EXPLANATIONS: Array<{ title: string; tabId: string; description: string }> = [
  {
    title: 'Início (Painel Geral)',
    tabId: 'dashboard',
    description: 'Mostra o resumo de tudo o que está activo: quantas APIs, Webhooks e eventos foram entregues com sucesso.',
  },
  {
    title: 'Inserir API',
    tabId: 'primary-apis',
    description: 'Ligue a sua API original (com URL Base e API Key opcional), teste se responde e receba um Webhook automático para ela.',
  },
  {
    title: 'APIs & URLs Geradas',
    tabId: 'secondary-apis',
    description: 'Veja a sua URL Base do ApiGrade e gere até 10 APIs independentes com URL próprio, chave própria e Webhook próprio.',
  },
  {
    title: 'Webhooks & Reencaminhamento',
    tabId: 'webhooks',
    description: 'Gere URLs de Webhook para receber eventos de fora, insira Webhooks das suas apps de destino e reencaminhe eventos automaticamente.',
  },
  {
    title: 'Eventos',
    tabId: 'events',
    description: 'Crie tipos de avisos personalizados (ex: venda.aprovada) e dispare eventos de teste para ver o reencaminhamento a funcionar.',
  },
  {
    title: 'Histórico & Falhas',
    tabId: 'logs',
    description: 'Consulte tudo o que entrou e saiu, veja falhas de entrega (DLQ) e reencaminhe qualquer evento para outra app com 1 clique.',
  },
  {
    title: 'Chaves de Acesso',
    tabId: 'api-keys',
    description: 'Faça a gestão, rotação ou desactivação das chaves de acesso entregues às suas aplicações.',
  },
  {
    title: 'Guia & Exemplos',
    tabId: 'docs',
    description: 'Copie exemplos prontos a usar (cURL, JavaScript, Node.js e Python) para ligar as suas aplicações sem esforço.',
  },
  {
    title: 'Glossário & Como Usar',
    tabId: 'glossary',
    description: 'Dicionário em linguagem simples com o significado de cada termo e funcionalidade do sistema.',
  },
];

interface TermHelpProps {
  termKey: string;
  label?: string;
}

export const TermHelp: React.FC<TermHelpProps> = ({ termKey, label }) => {
  const [open, setOpen] = useState(false);
  const item = GLOSSARY_ITEMS.find((g) => g.key === termKey);
  if (!item) return null;

  return (
    <span className="relative inline-flex items-center align-middle">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={`O que significa ${label || item.term}?`}
        title={`O que significa ${label || item.term}?`}
        className="inline-flex items-center justify-center w-4 h-4 ml-1 text-slate-400 hover:text-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] rounded-full transition-colors"
      >
        <HelpCircle className="w-3.5 h-3.5" />
      </button>
      {open && (
        <span
          role="dialog"
          aria-label={`Explicação de ${item.term}`}
          className="fixed sm:absolute z-50 left-4 right-4 sm:left-0 sm:right-auto sm:w-80 top-auto mt-2 sm:top-6 bg-white border border-slate-300 shadow-lg rounded-xl p-3.5 text-left text-xs text-slate-700 space-y-1.5 font-normal whitespace-normal"
        >
          <span className="flex items-start justify-between gap-2">
            <span className="font-semibold text-slate-900">
              {item.term} — <span className="text-[#1D4ED8]">{item.simpleTitle}</span>
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Fechar explicação"
              className="text-slate-400 hover:text-slate-700 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </span>
          <span className="block leading-relaxed text-slate-600">{item.summary}</span>
          <span className="block pt-1 border-t border-slate-100 text-[11px] text-slate-500 italic">
            Exemplo simples: {item.analogy}
          </span>
        </span>
      )}
    </span>
  );
};

interface SectionGuideBannerProps {
  title: string;
  description: string;
  steps?: string[];
  onOpenGlossary?: () => void;
}

export const SectionGuideBanner: React.FC<SectionGuideBannerProps> = ({
  title,
  description,
  steps,
  onOpenGlossary,
}) => {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="bg-blue-50/70 border border-blue-200/80 rounded-xl p-4 text-xs text-slate-700">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <BookOpen className="w-4 h-4 text-[#1D4ED8] shrink-0" />
          <span className="font-semibold text-slate-900">{title}</span>
          <span className="hidden md:inline text-slate-600 truncate">— {description}</span>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          {onOpenGlossary && (
            <button
              type="button"
              onClick={onOpenGlossary}
              className="text-[#1D4ED8] hover:underline font-medium"
            >
              Ver Glossário Completo
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-blue-200 rounded-md text-slate-700 hover:bg-blue-50 font-medium"
          >
            <span>{expanded ? 'Ocultar guia' : 'Entender melhor'}</span>
            {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="mt-3 pt-3 border-t border-blue-200/70 space-y-2">
          <p className="text-slate-700 leading-relaxed">{description}</p>
          {steps && steps.length > 0 && (
            <ol className="list-decimal list-inside space-y-1 text-slate-600">
              {steps.map((st, idx) => (
                <li key={idx}>{st}</li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  );
};

interface GlossaryViewProps {
  onNavigate?: (tabId: string) => void;
}

export const GlossaryView: React.FC<GlossaryViewProps> = ({ onNavigate }) => {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<'Todas' | 'APIs' | 'Webhooks' | 'Eventos' | 'Segurança'>('Todas');

  const filtered = GLOSSARY_ITEMS.filter((item) => {
    if (category !== 'Todas' && item.category !== category) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      item.term.toLowerCase().includes(q) ||
      item.simpleTitle.toLowerCase().includes(q) ||
      item.summary.toLowerCase().includes(q) ||
      item.analogy.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">
          Glossário & Guia Simples do ApiGrade
        </h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Explicação clara, sem linguagem complicada, de cada termo e funcionalidade da plataforma.
        </p>
      </div>

      {/* 3-Step Plain-Language Flow */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Como funciona o ApiGrade em 3 passos simples</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Mesmo sem ser programador, basta seguir esta ordem para ligar e distribuir os seus sistemas.
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5">
            <div className="font-semibold text-slate-900">1. Ligue ou Gere um Ponto de Entrada</div>
            <p className="text-slate-600 leading-relaxed">
              No menu <strong>Inserir API</strong>, cole o endereço da sua API original (a API Key é opcional). Ou vá a{' '}
              <strong>Webhooks</strong> e clique em <strong>Gerar Webhook</strong> para obter um endereço pronto a receber eventos.
            </p>
          </div>
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5">
            <div className="font-semibold text-slate-900">2. Crie Cópias Seguras ou Destinos</div>
            <p className="text-slate-600 leading-relaxed">
              Em <strong>APIs & URLs Geradas</strong>, crie até 10 endereços independentes (cada um com chave própria). Em{' '}
              <strong>Webhooks</strong>, insira o endereço Webhook das suas apps para receberem os avisos.
            </p>
          </div>
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5">
            <div className="font-semibold text-slate-900">3. Reencaminhe e Acompanhe Tudo</div>
            <p className="text-slate-600 leading-relaxed">
              Quando chegar um dado ou evento, o ApiGrade reencaminha automaticamente para as apps escolhidas. Em{' '}
              <strong>Histórico & Falhas</strong>, vê cada entrega e pode reencaminhar novamente com 1 clique.
            </p>
          </div>
        </div>
      </div>

      {/* Menu Functionality Map */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Para que serve cada menu do sistema</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Clique em qualquer funcionalidade abaixo para ir directamente para essa secção.
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {MENU_EXPLANATIONS.map((m) => (
            <button
              key={m.tabId}
              type="button"
              onClick={() => onNavigate?.(m.tabId)}
              className="p-3.5 text-left bg-slate-50 hover:bg-blue-50/70 border border-slate-200 hover:border-blue-300 rounded-lg transition-colors space-y-1"
            >
              <div className="text-xs font-semibold text-slate-900">{m.title}</div>
              <p className="text-xs text-slate-600 leading-relaxed">{m.description}</p>
            </button>
          ))}
        </div>
      </div>

      {/* Searchable Dictionary */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[240px] max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Pesquisar um termo (ex: Webhook, API Key, URL Base)..."
              aria-label="Pesquisar termo no glossário"
              className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
            />
          </div>
          <div className="flex flex-wrap gap-1 p-1 bg-slate-200/70 rounded-lg">
            {(['Todas', 'APIs', 'Webhooks', 'Eventos', 'Segurança'] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  category === cat ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((item) => (
            <div key={item.key} className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">{item.term}</h3>
                  <div className="text-xs font-medium text-[#1D4ED8] mt-0.5">{item.simpleTitle}</div>
                </div>
                <span className="text-[11px] font-medium text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
                  {item.category}
                </span>
              </div>
              <p className="text-xs text-slate-700 leading-relaxed">{item.summary}</p>
              <div className="p-2.5 bg-slate-50 border border-slate-200/80 rounded-lg text-xs text-slate-600">
                <strong className="text-slate-800">Na prática:</strong> {item.analogy}
              </div>
              <div className="text-[11px] text-slate-500">
                <strong>Onde encontra no sistema:</strong> {item.whereUsed}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
