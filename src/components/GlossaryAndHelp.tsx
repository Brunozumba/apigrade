import React, { useState } from 'react';
import { BookOpen, ChevronDown, ChevronUp, HelpCircle, Search, X } from 'lucide-react';

export interface GlossaryItem {
  key: string;
  term: string;
  simpleTitle: string;
  category: 'Apps e APIs' | 'Avisos' | 'Eventos' | 'Segurança';
  summary: string;
  analogy: string;
  whereUsed: string;
}

export const GLOSSARY_ITEMS: GlossaryItem[] = [
  {
    key: 'api',
    term: 'API',
    simpleTitle: 'Ponte entre duas apps',
    category: 'Apps e APIs',
    summary: 'É como duas apps ou sites falam sozinhos para pedir ou mandar informações (por exemplo, ver se alguém pagou).',
    analogy: 'É como um empregado de mesa: leva o pedido até à cozinha e traz o prato de volta.',
    whereUsed: 'Minhas Apps e APIs',
  },
  {
    key: 'base-url',
    term: 'Link principal',
    simpleTitle: 'Morada onde a app responde',
    category: 'Apps e APIs',
    summary: 'É o endereço web inicial (ex: https://api.meusite.com/v1) usado para chegar à sua app.',
    analogy: 'É como a rua e o número do prédio onde a sua app mora.',
    whereUsed: 'Início e APIs',
  },
  {
    key: 'api-key',
    term: 'Chave',
    simpleTitle: 'Senha que deixa entrar',
    category: 'Segurança',
    summary: 'Um código secreto que mostra quem está a pedir informação. Se a app for aberta ao público, nem precisa.',
    analogy: 'É como a chave de casa: só entra quem tem.',
    whereUsed: 'APIs e Chaves',
  },
  {
    key: 'primary-api',
    term: 'App / API principal',
    simpleTitle: 'A sua ligação original',
    category: 'Apps e APIs',
    summary: 'É o sistema que já tem (loja, pagamentos, CRM). Guardamos a senha dele bem fechada para nunca a espalhar.',
    analogy: 'É o cofre principal. Em vez de dar a chave a todos, cria cópias seguras.',
    whereUsed: 'Minhas Apps e APIs',
  },
  {
    key: 'secondary-api',
    term: 'Cópia segura',
    simpleTitle: 'Até 10 cópias com chave própria',
    category: 'Apps e APIs',
    summary: 'Crie até 10 endereços separados a partir de uma API. Se desligar uma cópia, as outras continuam a funcionar.',
    analogy: 'São cópias da chave da porta: dá para cancelar só uma se precisar.',
    whereUsed: 'Cópias Seguras',
  },
  {
    key: 'webhook',
    term: 'Aviso (Webhook)',
    simpleTitle: 'Notificação automática na hora',
    category: 'Avisos',
    summary: 'Um endereço que recebe um aviso assim que acontece algo importante, como uma venda ou pagamento.',
    analogy: 'É como receber uma SMS do banco logo quando entra dinheiro.',
    whereUsed: 'Avisos (Webhooks)',
  },
  {
    key: 'webhook-inbound',
    term: 'Receber avisos',
    simpleTitle: 'O seu link para receber notícias de fora',
    category: 'Avisos',
    summary: 'Criamos um link fácil só para si. Basta colá-lo no outro site para ele nos avisar automaticamente.',
    analogy: 'É a sua caixa de correio pronta a receber cartas.',
    whereUsed: 'Avisos (Webhooks)',
  },
  {
    key: 'webhook-outbound',
    term: 'Enviar avisos',
    simpleTitle: 'Para onde mandamos as notícias',
    category: 'Avisos',
    summary: 'Cole o link de outra app sua para que o ApiGrade lhe mande os avisos assim que chegarem.',
    analogy: 'É o endereço para onde reencaminhamos cada carta.',
    whereUsed: 'Regras de Envio',
  },
  {
    key: 'forwarding',
    term: 'Regras de envio',
    simpleTitle: 'Decidir quem manda e quem recebe',
    category: 'Avisos',
    summary: 'Quando um aviso chega de uma app, mandamo-lo sozinho para todas as outras apps que escolher.',
    analogy: 'É como mandar uma mensagem num grupo: todos recebem ao mesmo tempo.',
    whereUsed: 'Regras de Envio',
  },
  {
    key: 'event',
    term: 'Evento',
    simpleTitle: 'O que aconteceu',
    category: 'Eventos',
    summary: 'O nome curto do acontecimento, por exemplo "pagamento feito" ou "nova venda".',
    analogy: 'É o título de um aviso para saber do que se trata.',
    whereUsed: 'Eventos',
  },
  {
    key: 'polling',
    term: 'Verificar sozinho',
    simpleTitle: 'Perguntar de tempos a tempos se há novidades',
    category: 'Apps e APIs',
    summary: 'Se uma app não envia avisos sozinha, o ApiGrade vai espreitar lá de tempos a tempos para ver se há algo novo.',
    analogy: 'É como passar na caixa de correio para ver se já chegou carta.',
    whereUsed: 'Opções da API',
  },
  {
    key: 'hmac',
    term: 'Senha dos avisos',
    simpleTitle: 'Selo que prova que o aviso é verdadeiro',
    category: 'Segurança',
    summary: 'Um código secreto enviado junto com o aviso para garantir que veio mesmo da app certa.',
    analogy: 'É como um carimbo oficial numa carta.',
    whereUsed: 'Avisos e Segurança',
  },
  {
    key: 'idempotency',
    term: 'Evitar repetidos',
    simpleTitle: 'Não contar o mesmo aviso duas vezes',
    category: 'Eventos',
    summary: 'Se o mesmo aviso chegar repetido por engano, nós ignoramos a cópia extra.',
    analogy: 'Impede que o mesmo pagamento seja contado duas vezes.',
    whereUsed: 'Eventos',
  },
  {
    key: 'dlq',
    term: 'Com erro',
    simpleTitle: 'Avisos que não chegaram ainda',
    category: 'Eventos',
    summary: 'Se a outra app estava desligada, guardamos o aviso aqui para poder reenviar com 1 clique depois.',
    analogy: 'É uma encomenda guardada nos correios até voltar a haver alguém em casa.',
    whereUsed: 'Histórico',
  },
  {
    key: 'rate-limit',
    term: 'Limite por minuto',
    simpleTitle: 'Quantos pedidos podem entrar por minuto',
    category: 'Segurança',
    summary: 'Controla a velocidade dos pedidos para não cansar nem travar a sua app.',
    analogy: 'É como um semáforo para os carros passarem com calma.',
    whereUsed: 'Cópias Seguras',
  },
];

export const MENU_EXPLANATIONS: Array<{ title: string; tabId: string; description: string }> = [
  { title: 'Início', tabId: 'dashboard', description: 'Resumo simples com 3 passos grandes e os números principais.' },
  { title: 'Minhas Apps', tabId: 'integrations-hub', description: 'Crie ou veja cada app com cor, links e senhas no mesmo sítio.' },
  { title: 'Regras de Envio', tabId: 'connections', description: 'Escolha quem manda avisos e para que apps vão seguir.' },
  { title: 'Histórico', tabId: 'logs', description: 'Veja tudo o que chegou, o que falhou e reenvie com 1 clique.' },
  { title: 'APIs', tabId: 'primary-apis', description: 'Adicione ou teste as suas ligações originais.' },
  { title: 'Cópias Seguras', tabId: 'secondary-apis', description: 'Crie até 10 cópias com chaves separadas.' },
  { title: 'Avisos (Webhooks)', tabId: 'webhooks', description: 'Gere links para receber ou mandar avisos automáticos.' },
  { title: 'Eventos', tabId: 'events', description: 'Veja os tipos de aviso e mande testes rápidos.' },
  { title: 'Ajuda', tabId: 'support', description: 'Fale connosco sempre que precisar.' },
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
        className="inline-flex items-center justify-center w-4 h-4 ml-1 text-slate-400 hover:text-[#1D4ED8] rounded-full transition-colors cursor-pointer"
      >
        <HelpCircle className="w-3.5 h-3.5" />
      </button>
      {open && (
        <span
          role="dialog"
          aria-label={`Explicação de ${item.term}`}
          className="fixed sm:absolute z-50 left-4 right-4 sm:left-0 sm:right-auto sm:w-72 top-auto mt-2 sm:top-6 bg-white border border-slate-200 shadow-xl rounded-2xl p-4 text-left text-xs text-slate-700 space-y-2 font-normal whitespace-normal"
        >
          <span className="flex items-start justify-between gap-2">
            <span className="font-bold text-slate-900">
              {item.term} · <span className="text-[#1D4ED8]">{item.simpleTitle}</span>
            </span>
            <button type="button" onClick={() => setOpen(false)} aria-label="Fechar" className="text-slate-400 hover:text-slate-700 shrink-0 cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          </span>
          <span className="block leading-relaxed text-slate-600">{item.summary}</span>
          <span className="block pt-2 border-t border-slate-100 text-[11px] text-slate-500">
            {item.analogy}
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
    <div className="bg-blue-50/70 border border-blue-100 rounded-2xl p-4 text-xs text-slate-700">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <BookOpen className="w-4 h-4 text-[#1D4ED8] shrink-0" />
          <span className="font-bold text-slate-900">{title}</span>
          <span className="hidden md:inline text-slate-600 truncate">· {description}</span>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          {onOpenGlossary && (
            <button type="button" onClick={onOpenGlossary} className="text-[#1D4ED8] hover:underline font-semibold cursor-pointer">
              Ver dicionário
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            className="inline-flex items-center gap-1 px-3 py-1.5 bg-white border border-blue-200 rounded-xl text-slate-700 hover:bg-blue-50 font-semibold cursor-pointer"
          >
            <span>{expanded ? 'Esconder' : 'Como funciona?'}</span>
            {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="mt-3 pt-3 border-t border-blue-200/60 space-y-2">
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
  const [category, setCategory] = useState<'Todas' | 'Apps e APIs' | 'Avisos' | 'Eventos' | 'Segurança'>('Todas');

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
        <h2 className="font-display text-2xl font-bold text-slate-900">Dicionário fácil</h2>
        <p className="text-sm text-slate-600 mt-1">Explicamos cada palavra sem complicações.</p>
      </div>

      <div className="bg-white border border-slate-200 rounded-3xl p-6 space-y-4">
        <h3 className="text-base font-bold text-slate-900">Para que serve cada botão do menu</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {MENU_EXPLANATIONS.map((m) => (
            <button
              key={m.tabId}
              type="button"
              onClick={() => onNavigate?.(m.tabId)}
              className="p-4 text-left bg-slate-50 hover:bg-blue-50/70 rounded-2xl transition-colors space-y-1 cursor-pointer"
            >
              <div className="text-sm font-bold text-slate-900">{m.title}</div>
              <p className="text-xs text-slate-600 leading-relaxed">{m.description}</p>
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Procurar palavra..."
              aria-label="Procurar palavra"
              className="w-full pl-10 pr-4 py-2.5 text-sm bg-white border border-slate-300 rounded-xl"
            />
          </div>
          <div className="flex flex-wrap gap-1 p-1 bg-slate-100 rounded-xl">
            {(['Todas', 'Apps e APIs', 'Avisos', 'Eventos', 'Segurança'] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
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
            <div key={item.key} className="bg-white border border-slate-200 rounded-3xl p-5 space-y-2.5">
              <div>
                <h3 className="text-base font-bold text-slate-900">{item.term}</h3>
                <div className="text-xs font-semibold text-[#1D4ED8] mt-0.5">
                  {item.simpleTitle} · <span className="text-slate-400 font-normal">{item.category}</span>
                </div>
              </div>
              <p className="text-sm text-slate-700 leading-relaxed">{item.summary}</p>
              <div className="p-3 bg-slate-50 rounded-2xl text-xs text-slate-600">
                <strong className="text-slate-900">Exemplo:</strong> {item.analogy}
              </div>
              <div className="text-xs text-slate-500">
                {item.whereUsed}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
