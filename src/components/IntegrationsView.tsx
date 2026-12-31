import React, { useCallback, useEffect, useState } from 'react';
import { Activity, ArrowRightLeft, Check, Copy, KeyRound, Plus, RefreshCw, ShieldCheck, Trash2, X } from 'lucide-react';
import { apiRequest, ApiError } from '../lib/apiClient';

type Integration = {
  id: string; name: string; identifier: string; category: string; customCategory?: string | null;
  accentColor: string; description: string; environment: string; baseUrl?: string | null;
  apiKeyPrefix: string; status: string; createdAt: string;
};
type Route = {
  id: string; name: string; targetUrl?: string | null; destinationIntegrationId?: string | null;
  eventTypes: string[]; method: string; status: string;
};
type EventItem = { id: string; externalEventId: string; eventType: string; status: string; receivedAt: string };
type DeliveryItem = { id: string; status: string; attempts: number; maxAttempts: number; httpStatus: number; latencyMs: number; errorMessage?: string | null; eventType: string; eventId: string; routeName: string; targetUrl?: string | null; createdAt: string };
type CredentialItem = { id: string; name: string; type: string; origin: string; direction: string; environment: string; valueHint: string; status: string; createdAt: string };
type LinkedResource = { id: string; resourceType: string; resourceId: string; resourceName: string; createdAt: string };
type AvailableResource = { id: string; name: string; resourceType: string; status: string; detail?: string | null };

const categories = [
  ['ecommerce', 'Comércio electrónico'], ['payments', 'Pagamentos e Finanças'],
  ['crm', 'CRM e Vendas'], ['erp', 'ERP e Gestão'], ['web', 'Aplicação Web'],
  ['mobile', 'Aplicação Mobile'], ['ai', 'Inteligência Artificial'],
  ['marketing', 'Marketing'], ['communications', 'Comunicação'],
  ['automation', 'Automação'], ['internal', 'Sistemas internos'], ['other', 'Outros'], ['custom', 'Categoria personalizada'],
];

export const IntegrationsView: React.FC = () => {
  const [items, setItems] = useState<Integration[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('web');
  const [environment, setEnvironment] = useState('development');
  const [baseUrl, setBaseUrl] = useState('');
  const [description, setDescription] = useState('');
  const [customCategory, setCustomCategory] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [tagsInput, setTagsInput] = useState('');
  const [issued, setIssued] = useState<{apiKey:string;webhookSigningSecret:string;receiveUrl:string}|null>(null);
  const [pairingIssued, setPairingIssued] = useState<{code:string;expiresAt:string;exchangeEndpoint:string;integration:{id:string;identifier:string;name:string}}|null>(null);
  const [expanded, setExpanded] = useState<string|null>(null);
  const [routes, setRoutes] = useState<Record<string, Route[]>>({});
  const [events, setEvents] = useState<Record<string, EventItem[]>>({});
  const [deliveries, setDeliveries] = useState<Record<string, DeliveryItem[]>>({});
  const [credentials, setCredentials] = useState<Record<string, CredentialItem[]>>({});
  const [resourceLinks, setResourceLinks] = useState<Record<string, LinkedResource[]>>({});
  const [availableResources, setAvailableResources] = useState<Record<string, AvailableResource[]>>({});
  const [credentialName, setCredentialName] = useState('');
  const [credentialType, setCredentialType] = useState('api_key');
  const [credentialValue, setCredentialValue] = useState('');
  const [routeName, setRouteName] = useState('');
  const [routeTarget, setRouteTarget] = useState('');
  const [routeDestinationId, setRouteDestinationId] = useState('');
  const [routeAuthHeaderName, setRouteAuthHeaderName] = useState('X-API-Key');
  const [routeEvent, setRouteEvent] = useState('*');
  const [routeAuthType, setRouteAuthType] = useState('none');
  const [routeAuthValue, setRouteAuthValue] = useState('');
  const [routeFiltersJson, setRouteFiltersJson] = useState('{}');
  const [routeTransformJson, setRouteTransformJson] = useState('{}');
  const [copied, setCopied] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const result = await apiRequest<{integrations:Integration[]}>('/api/integrations');
      setItems(result.integrations || []);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Não foi possível carregar as integrações.');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const openDetails = async (id: string) => {
    if (expanded === id) { setExpanded(null); return; }
    setExpanded(id);
    try {
      const [r,e,d,k,a] = await Promise.all([
        apiRequest<{routes:Route[]}>(`/api/integrations/${id}/routes`),
        apiRequest<{events:EventItem[]}>(`/api/integrations/${id}/events`),
        apiRequest<{deliveries:DeliveryItem[]}>(`/api/integrations/${id}/deliveries`),
        apiRequest<{credentials:CredentialItem[]}>(`/api/integrations/${id}/credentials`),
        apiRequest<{resources:AvailableResource[];links:LinkedResource[]}>(`/api/integrations/${id}/resources`),
      ]);
      setRoutes(v => ({...v,[id]:r.routes||[]}));
      setEvents(v => ({...v,[id]:e.events||[]}));
      setDeliveries(v => ({...v,[id]:d.deliveries||[]}));
      setCredentials(v => ({...v,[id]:k.credentials||[]}));
      setAvailableResources(v => ({...v,[id]:a.resources||[]}));
      setResourceLinks(v => ({...v,[id]:a.links||[]}));
    } catch (err) { setError(err instanceof ApiError ? err.message : 'Falha ao carregar os detalhes.'); }
  };

  const create = async (event: React.FormEvent) => {
    event.preventDefault(); setSaving(true); setError('');
    try {
      const result = await apiRequest<{integration:Integration;credentials:{apiKey:string;webhookSigningSecret:string;receiveUrl:string}}>('/api/integrations', {
        method:'POST', body:{name,category,customCategory,logoUrl,tags:tagsInput.split(',').map(x=>x.trim()).filter(Boolean),environment,baseUrl,description},
      });
      setItems(v => [result.integration,...v]);
      setIssued(result.credentials);
      setShowCreate(false); setName(''); setBaseUrl(''); setDescription(''); setCustomCategory(''); setLogoUrl(''); setTagsInput('');
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Não foi possível criar a integração.'); }
    finally { setSaving(false); }
  };

  const toggle = async (item: Integration) => {
    try {
      await apiRequest(`/api/integrations/${item.id}`, {method:'PATCH',body:{status:item.status==='active'?'suspended':'active'}});
      await load();
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Não foi possível alterar o estado.'); }
  };

  const createPairingCode = async (id: string) => {
    setError('');
    try {
      const result = await apiRequest<{code:string;expiresAt:string;exchangeEndpoint:string;integration:{id:string;identifier:string;name:string}}>(`/api/integrations/${id}/pairing-codes`, {method:'POST',body:{}});
      setPairingIssued(result);
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Não foi possível gerar o código de emparelhamento.'); }
  };

  const rotate = async (id: string) => {
    if (!window.confirm('A rotação revoga imediatamente as credenciais anteriores. Continuar?')) return;
    try {
      const result = await apiRequest<{apiKey:string;webhookSigningSecret:string}>(`/api/integrations/${id}/rotate-credentials`,{method:'POST',body:{}});
      setIssued({...result,receiveUrl:window.location.origin+`/api/integrations/${id}/events`});
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Não foi possível renovar as credenciais.'); }
  };

  const remove = async (item: Integration) => {
    if (!window.confirm(`Suspender e arquivar a integração "${item.name}"? Os dados não serão apagados.`)) return;
    try { await apiRequest(`/api/integrations/${item.id}`,{method:'DELETE'}); await load(); }
    catch (e) { setError(e instanceof ApiError ? e.message : 'Não foi possível arquivar a integração.'); }
  };

  const addCredential = async (integrationId: string, event: React.FormEvent) => {
    event.preventDefault();
    try {
      await apiRequest(`/api/integrations/${integrationId}/credentials`, {
        method:'POST', body:{name:credentialName,type:credentialType,value:credentialValue,origin:'external',direction:'both'},
      });
      setCredentialName(''); setCredentialValue('');
      const result=await apiRequest<{credentials:CredentialItem[]}>(`/api/integrations/${integrationId}/credentials`);
      setCredentials(v=>({...v,[integrationId]:result.credentials||[]}));
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Não foi possível guardar a credencial.'); }
  };

  const revokeCredential = async (integrationId: string, credentialId: string) => {
    if (!window.confirm('Revogar esta credencial?')) return;
    try {
      await apiRequest(`/api/integrations/${integrationId}/credentials/${credentialId}`,{method:'DELETE',body:{}});
      const result=await apiRequest<{credentials:CredentialItem[]}>(`/api/integrations/${integrationId}/credentials`);
      setCredentials(v=>({...v,[integrationId]:result.credentials||[]}));
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Não foi possível revogar a credencial.'); }
  };

  const retryDelivery = async (integrationId: string, deliveryId: string) => {
    try {
      await apiRequest(`/api/integrations/${integrationId}/deliveries/${deliveryId}/retry`, {method:'POST',body:{}});
      const d=await apiRequest<{deliveries:DeliveryItem[]}>(`/api/integrations/${integrationId}/deliveries`);
      setDeliveries(v=>({...v,[integrationId]:d.deliveries||[]}));
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Não foi possível repetir a entrega.'); }
  };

  const addRoute = async (id: string, event: React.FormEvent) => {
    event.preventDefault(); setError('');
    try {
      const filters = JSON.parse(routeFiltersJson || '{}');
      const transform = JSON.parse(routeTransformJson || '{}');
      await apiRequest(`/api/integrations/${id}/routes`,{method:'POST',body:{name:routeName,targetUrl:routeDestinationId?'':routeTarget,destinationIntegrationId:routeDestinationId||undefined,eventTypes:[routeEvent],method:'POST',authType:routeAuthType,authValue:routeAuthValue,authHeaderName:routeAuthHeaderName,filters,transform}});
      setRouteName(''); setRouteTarget(''); setRouteDestinationId(''); setRouteAuthValue(''); setRouteFiltersJson('{}'); setRouteTransformJson('{}');
      const r=await apiRequest<{routes:Route[]}>(`/api/integrations/${id}/routes`);
      setRoutes(v=>({...v,[id]:r.routes||[]}));
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Não foi possível criar a ligação.'); }
  };

  const copy = async (label:string,value:string) => {
    try { await navigator.clipboard.writeText(value); setCopied(label); window.setTimeout(()=>setCopied(''),1800); }
    catch { setError('Não foi possível copiar automaticamente. Seleccione e copie o valor.'); }
  };

  return <div className="space-y-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-2xl font-bold text-slate-900">Integrações</h2><p className="mt-1 text-sm text-slate-500">Organize aplicações, credenciais, eventos e ligações num único lugar.</p></div>
      <button onClick={()=>setShowCreate(v=>!v)} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700"><Plus size={16}/> Criar integração</button>
    </div>
    {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}<button className="float-right" onClick={()=>setError('')} aria-label="Fechar"><X size={16}/></button></div>}
    {showCreate && <form onSubmit={create} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
      <div className="flex items-center justify-between"><h3 className="font-semibold text-slate-900">Nova aplicação</h3><button type="button" onClick={()=>setShowCreate(false)}><X size={18}/></button></div>
      <div className="grid gap-4 md:grid-cols-2">
        <label className="text-sm font-medium text-slate-700">Nome da aplicação *<input required minLength={2} maxLength={100} value={name} onChange={e=>setName(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" placeholder="Ex.: Loja Online"/></label>
        <label className="text-sm font-medium text-slate-700">Categoria<select value={category} onChange={e=>setCategory(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">{categories.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
        <label className="text-sm font-medium text-slate-700">Ambiente<select value={environment} onChange={e=>setEnvironment(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"><option value="development">Desenvolvimento</option><option value="testing">Testes</option><option value="production">Produção</option></select></label>
        <label className="text-sm font-medium text-slate-700">URL principal<input type="url" value={baseUrl} onChange={e=>setBaseUrl(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" placeholder="https://app.exemplo.com"/></label>
      </div>
      {category==='custom' && <label className="block text-sm font-medium text-slate-700">Nome da categoria personalizada<input required value={customCategory} onChange={e=>setCustomCategory(e.target.value)} maxLength={60} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" placeholder="Ex.: Educação, Saúde, Logística"/></label>}
      <div className="grid gap-4 md:grid-cols-2">
        <label className="text-sm font-medium text-slate-700">URL do logótipo (opcional)<input type="url" value={logoUrl} onChange={e=>setLogoUrl(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" placeholder="https://..."/></label>
        <label className="text-sm font-medium text-slate-700">Etiquetas (separadas por vírgulas)<input value={tagsInput} onChange={e=>setTagsInput(e.target.value)} maxLength={500} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" placeholder="interno, pagamentos, produção"/></label>
      </div>
      <label className="block text-sm font-medium text-slate-700">Descrição<textarea value={description} onChange={e=>setDescription(e.target.value)} maxLength={1000} rows={2} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" placeholder="Para que serve esta aplicação?"/></label>
      <div className="flex justify-end"><button disabled={saving} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{saving?'A criar…':'Criar aplicação e gerar credenciais'}</button></div>
    </form>}
    {issued && <div className="rounded-xl border border-amber-300 bg-amber-50 p-5 space-y-3">
      <div className="flex items-center gap-2 font-semibold text-amber-900"><ShieldCheck size={18}/> Credenciais geradas — guarde-as agora</div>
      <p className="text-sm text-amber-800">Por segurança, os valores completos só são apresentados nesta janela. A chave anterior é revogada quando faz a rotação.</p>
      {[['API Key',issued.apiKey],['Webhook Signing Secret',issued.webhookSigningSecret],['URL para receber eventos',issued.receiveUrl]].map(([label,value])=><div key={label} className="rounded-lg border border-amber-200 bg-white p-3"><div className="mb-1 flex justify-between gap-2 text-xs font-semibold text-slate-500"><span>{label}</span><button type="button" onClick={()=>copy(label,value)} className="inline-flex items-center gap-1 text-blue-700">{copied===label?<Check size={13}/>:<Copy size={13}/>} {copied===label?'Copiado':'Copiar'}</button></div><code className="block break-all text-xs text-slate-800">{value}</code></div>)}
      <button onClick={()=>setIssued(null)} className="rounded-lg bg-amber-800 px-4 py-2 text-sm font-semibold text-white">Já guardei as credenciais</button>
    </div>}
    {pairingIssued && <div className="rounded-xl border border-blue-300 bg-blue-50 p-5 space-y-3">
      <div className="flex items-center gap-2 font-semibold text-blue-900"><ShieldCheck size={18}/> Código de emparelhamento — utilização única</div>
      <p className="text-sm text-blue-800">Introduza este código no painel seguro da aplicação que pretende ligar. Expira em 10 minutos; depois da troca, deixa de funcionar.</p>
      <div className="rounded-lg border border-blue-200 bg-white p-3"><div className="mb-1 flex justify-between gap-2 text-xs font-semibold text-slate-500"><span>Código temporário</span><button type="button" onClick={()=>copy('Código de emparelhamento',pairingIssued.code)} className="inline-flex items-center gap-1 text-blue-700">{copied==='Código de emparelhamento'?<Check size={13}/>:<Copy size={13}/>} {copied==='Código de emparelhamento'?'Copiado':'Copiar'}</button></div><code className="block break-all text-sm font-semibold text-slate-900">{pairingIssued.code}</code></div>
      <p className="text-xs text-blue-800">Aplicação: <strong>{pairingIssued.integration.name}</strong> · Expira: {new Date(pairingIssued.expiresAt).toLocaleString()}</p>
      <p className="break-all text-xs text-slate-600">Endpoint de troca: {pairingIssued.exchangeEndpoint}</p>
      <p className="text-xs text-blue-800">A aplicação cliente troca este código no seu backend e guarda a API Key e o segredo HMAC no servidor. Não coloque credenciais permanentes no browser.</p>
      <button onClick={()=>setPairingIssued(null)} className="rounded-lg bg-blue-800 px-4 py-2 text-sm font-semibold text-white">Fechar</button>
    </div>}
    {loading ? <div className="py-12 text-center text-sm text-slate-500">A carregar integrações…</div> : items.length===0 ? <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center"><ArrowRightLeft className="mx-auto mb-3 text-slate-400" size={30}/><h3 className="font-semibold text-slate-800">Ainda não existem integrações</h3><p className="mt-1 text-sm text-slate-500">Crie a primeira aplicação para começar a receber e organizar eventos.</p></div> :
      <div className="grid gap-4">{items.map(item=><article key={item.id} className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="flex min-w-0 items-center gap-3"><span className="h-11 w-2 rounded-full" style={{backgroundColor:item.accentColor}}/><div className="min-w-0"><h3 className="truncate font-semibold text-slate-900">{item.name}</h3><p className="text-xs text-slate-500">{item.category} · {item.environment} · <code>{item.identifier}</code></p></div></div>
          <div className="flex flex-wrap items-center gap-2"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${item.status==='active'?'bg-emerald-50 text-emerald-700':'bg-slate-100 text-slate-600'}`}>{item.status==='active'?'Activa':'Suspensa'}</span><button onClick={()=>void openDetails(item.id)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700">Detalhes</button><button onClick={()=>void toggle(item)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700">{item.status==='active'?'Suspender':'Activar'}</button><button onClick={()=>void createPairingCode(item.id)} title="Gerar código de emparelhamento de utilização única" className="inline-flex items-center gap-1 rounded-lg border border-blue-300 px-3 py-2 text-xs font-semibold text-blue-700"><KeyRound size={14}/> Ligar app</button><button onClick={()=>void rotate(item.id)} title="Renovar credenciais" className="rounded-lg border border-slate-300 p-2 text-slate-600"><RefreshCw size={15}/></button><button onClick={()=>void remove(item)} title="Arquivar" className="rounded-lg border border-slate-300 p-2 text-slate-600"><Trash2 size={15}/></button></div>
        </div>
        {expanded===item.id && <div className="border-t border-slate-100 bg-slate-50 p-4 space-y-4">

          <section className="rounded-lg border border-blue-200 bg-white p-4 space-y-3">
            <div><h4 className="text-sm font-semibold text-slate-800">Recursos existentes associados</h4><p className="text-xs text-slate-500">Associe APIs e webhooks já criados. Os recursos originais não são duplicados nem alterados.</p></div>
            <div className="grid gap-2 md:grid-cols-2">
              {(availableResources[item.id]||[]).filter(r=>!(resourceLinks[item.id]||[]).some(l=>l.resourceType===r.resourceType&&l.resourceId===r.id)).map(r=><div key={r.resourceType+':'+r.id} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 p-2 text-xs"><span className="min-w-0"><strong>{r.name}</strong><span className="ml-2 text-slate-500">{r.resourceType.replace('_',' ')} · {r.status}</span></span><button type="button" onClick={async()=>{try{await apiRequest(`/api/integrations/${item.id}/resources`,{method:'POST',body:{resourceType:r.resourceType,resourceId:r.id}});const a=await apiRequest<{resources:AvailableResource[];links:LinkedResource[]}>(`/api/integrations/${item.id}/resources`);setAvailableResources(v=>({...v,[item.id]:a.resources||[]}));setResourceLinks(v=>({...v,[item.id]:a.links||[]}));}catch(e){setError(e instanceof ApiError?e.message:'Não foi possível associar o recurso.');}}} className="shrink-0 rounded border border-blue-300 px-2 py-1 font-semibold text-blue-700">Associar</button></div>)}
              {(availableResources[item.id]||[]).length===0&&<p className="text-xs text-slate-500">Não foram encontrados recursos existentes sincronizados no Neon.</p>}
            </div>
            <div className="space-y-1">{(resourceLinks[item.id]||[]).map(link=><div key={link.id} className="flex items-center justify-between gap-2 rounded bg-blue-50 px-3 py-2 text-xs"><span><strong>{link.resourceName}</strong> · {link.resourceType.replace('_',' ')}</span><button type="button" onClick={async()=>{try{await apiRequest(`/api/integrations/${item.id}/resources/${link.id}`,{method:'DELETE',body:{}});setResourceLinks(v=>({...v,[item.id]:(v[item.id]||[]).filter(x=>x.id!==link.id)}));}catch(e){setError(e instanceof ApiError?e.message:'Não foi possível remover a associação.');}}} className="text-red-600">Desassociar</button></div>)}</div>
          </section>

          <div className="grid gap-3 md:grid-cols-3"><div className="rounded-lg bg-white p-3"><p className="text-xs text-slate-500">API Key</p><code className="text-sm">{item.apiKeyPrefix}</code></div><div className="rounded-lg bg-white p-3"><p className="text-xs text-slate-500">URL principal</p><p className="break-all text-sm">{item.baseUrl||'Não configurada'}</p></div><div className="rounded-lg bg-white p-3"><p className="text-xs text-slate-500">Actividade registada</p><p className="text-sm">{events[item.id]?.length||0} eventos recentes</p></div></div>
          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3"><h4 className="text-sm font-semibold text-slate-800">Credenciais externas</h4><form onSubmit={e=>void addCredential(item.id,e)} className="grid gap-2 md:grid-cols-3"><input required value={credentialName} onChange={e=>setCredentialName(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder="Nome da credencial"/><select value={credentialType} onChange={e=>setCredentialType(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm"><option value="api_key">API Key</option><option value="api_secret">API Secret</option><option value="bearer_token">Bearer Token</option><option value="oauth_client_id">OAuth Client ID</option><option value="oauth_client_secret">OAuth Client Secret</option><option value="webhook_secret">Webhook Secret</option><option value="hmac_secret">HMAC Secret</option><option value="basic_auth">Basic Auth</option><option value="custom_header">Custom Header</option><option value="custom_token">Token personalizado</option></select><input required type="password" minLength={8} value={credentialValue} onChange={e=>setCredentialValue(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder="Valor secreto"/><div className="md:col-span-3"><button className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white">Guardar credencial en segurança</button></div></form><div className="space-y-1">{(credentials[item.id]||[]).map(credential=><div key={credential.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-2 text-xs"><span><strong>{credential.name}</strong> · {credential.type} · {credential.valueHint} · {credential.status}</span>{credential.status==='active'&&<button onClick={()=>void revokeCredential(item.id,credential.id)} className="text-red-600">Revogar</button>}</div>)}</div></div>
          <form onSubmit={e=>void addRoute(item.id,e)} className="rounded-lg border border-slate-200 bg-white p-4 space-y-3"><h4 className="text-sm font-semibold text-slate-800">Criar ligação de saída</h4><div className="grid gap-3 md:grid-cols-2"><input required value={routeName} onChange={e=>setRouteName(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder="Nome da ligação"/><select value={routeDestinationId} onChange={e=>setRouteDestinationId(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm"><option value="">Destino externo (URL)</option>{items.filter(x=>x.id!==item.id).map(x=><option key={x.id} value={x.id}>Integração interna: {x.name}</option>)}</select>{!routeDestinationId&&<input required type="url" value={routeTarget} onChange={e=>setRouteTarget(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder="https://destino.exemplo/webhook"/>}<input value={routeEvent} onChange={e=>setRouteEvent(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder="Evento (ou *)"/><select value={routeAuthType} onChange={e=>setRouteAuthType(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm"><option value="none">Sem autenticação</option><option value="hmac">HMAC-SHA256</option><option value="bearer">Bearer Token</option><option value="api_key">API Key</option><option value="basic">Basic Auth</option><option value="custom_header">Cabeçalho personalizado</option></select>{routeAuthType==='custom_header'&&<input value={routeAuthHeaderName} onChange={e=>setRouteAuthHeaderName(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder="Nome do cabeçalho"/>}{routeAuthType!=='none'&&<input required type="password" value={routeAuthValue} onChange={e=>setRouteAuthValue(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder="Segredo / token de destino"/>}</div><details className="rounded-lg border border-slate-200 p-3"><summary className="cursor-pointer text-xs font-semibold text-slate-600">Filtros e transformação (opcional, JSON)</summary><div className="mt-3 grid gap-3 md:grid-cols-2"><label className="text-xs text-slate-600">Filtros — os campos indicados têm de corresponder<textarea rows={3} value={routeFiltersJson} onChange={e=>setRouteFiltersJson(e.target.value)} className="mt-1 w-full rounded border border-slate-300 p-2 font-mono" placeholder='{"data.status":"paid"}'/></label><label className="text-xs text-slate-600">Transformação — rename, add e remove<textarea rows={3} value={routeTransformJson} onChange={e=>setRouteTransformJson(e.target.value)} className="mt-1 w-full rounded border border-slate-300 p-2 font-mono" placeholder='{"rename":{"data.paymentId":"payment_id"},"add":{"source":"ApiGrade"},"remove":["data.internal"]}'/></label></div></details><button className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white">Guardar ligação</button></form>
          <div><h4 className="mb-2 text-sm font-semibold text-slate-800">Ligações configuradas ({routes[item.id]?.length||0})</h4>{(routes[item.id]||[]).map(r=><div key={r.id} className="mb-2 rounded-lg bg-white p-3 text-sm"><strong>{r.name}</strong><p className="break-all text-xs text-slate-500">{r.targetUrl} · {r.eventTypes.join(', ')}</p></div>)}</div>
          <div><h4 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-800"><Activity size={15}/> Eventos recentes ({events[item.id]?.length||0})</h4>{(events[item.id]||[]).slice(0,10).map(ev=><div key={ev.id} className="mb-1 flex flex-wrap justify-between gap-2 rounded-lg bg-white p-2 text-xs"><span>{ev.eventType} · {ev.externalEventId}</span><span className="text-slate-500">{ev.status} · {new Date(ev.receivedAt).toLocaleString()}</span></div>)}</div>
          <div><h4 className="mb-2 text-sm font-semibold text-slate-800">Entregas e tentativas ({deliveries[item.id]?.length||0})</h4>{(deliveries[item.id]||[]).slice(0,20).map(delivery=><div key={delivery.id} className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white p-3 text-xs"><div><strong>{delivery.eventType}</strong><p className="break-all text-slate-500">{delivery.routeName} · HTTP {delivery.httpStatus||'—'} · {delivery.attempts}/{delivery.maxAttempts} tentativas</p>{delivery.errorMessage&&<p className="text-red-600">{delivery.errorMessage}</p>}</div><div className="flex items-center gap-2"><span className="font-semibold">{delivery.status}</span>{['dead_letter','pending'].includes(delivery.status)&&<button onClick={()=>void retryDelivery(item.id,delivery.id)} className="rounded-md border border-slate-300 px-2 py-1 font-semibold">Repetir</button>}</div></div>)}</div>
        </div>}
      </article>)}</div>}
    <p className="text-xs text-slate-400">As integrações, credenciais encriptadas, regras de encaminhamento, eventos e entregas são guardados no Neon PostgreSQL. O processamento automático depende de um runtime persistente ou de um scheduler configurado.</p>
  </div>;
};
