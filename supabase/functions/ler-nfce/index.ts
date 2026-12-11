// Função "ler-nfce" — lê a nota fiscal (NFC-e do Paraná) a partir do link do QR Code.
// Não grava nada: devolve a nota, o mercado reconhecido e uma sugestão de produto para cada item,
// para o app mostrar e vocês confirmarem antes de salvar.
//
// Entrada (JSON): { "url": "http://www.fazenda.pr.gov.br/nfce/qrcode?p=...." }

import { lerHtmlNfce, chaveDoQr } from './parser.js';

const MODELOS = [Deno.env.get('GEMINI_MODEL') ?? 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.5-flash'];
const CHAVE_IA = Deno.env.get('GEMINI_API_KEY');
const SUPABASE_URL = Deno.env.get('SUPABASE_URL');
const SUPABASE_ANON =
  Deno.env.get('SUPABASE_ANON_KEY') ?? 'sb_publishable_1qcWnHQv_e2Qg3vvXa-GfQ_AiwTlOov';
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

const ORIGENS = ['https://drwictorhenrique.github.io', 'http://localhost:8000', 'http://127.0.0.1:8000'];
const HOSTS_SEFAZ = ['www.fazenda.pr.gov.br', 'fazenda.pr.gov.br'];

function cabecalhos(req) {
  const origem = req.headers.get('origin') ?? '';
  return {
    'Access-Control-Allow-Origin': ORIGENS.includes(origem) ? origem : ORIGENS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
    'Content-Type': 'application/json',
  };
}

function resposta(req, status, corpo) {
  return new Response(JSON.stringify(corpo), { status, headers: cabecalhos(req) });
}

// Consulta o banco com o login de quem chamou: as regras de acesso valem normalmente
async function rest(auth, caminho) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${caminho}`, {
    headers: { apikey: SUPABASE_ANON, Authorization: auth },
  });
  if (!r.ok) throw new Error('Banco: ' + r.status);
  return r.json();
}

async function ehMembro(auth) {
  if (!auth.startsWith('Bearer ')) return false;
  if (SERVICE_ROLE && auth === 'Bearer ' + SERVICE_ROLE) return true;
  try {
    const linhas = await rest(auth, 'membro?select=casa_id&limit=1');
    return linhas.length > 0;
  } catch {
    return false;
  }
}

async function baixarNota(url) {
  const u = new URL(url);
  if (!HOSTS_SEFAZ.includes(u.hostname)) throw new Error('Este QR Code não é de uma nota do Paraná.');
  u.protocol = 'https:';
  u.hostname = 'www.fazenda.pr.gov.br';
  const r = await fetch(u, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
      'Accept': 'text/html,application/xhtml+xml',
      'Accept-Language': 'pt-BR,pt;q=0.9',
    },
  });
  if (!r.ok) throw new Error('A SEFAZ respondeu com erro ' + r.status + '. Tente de novo em instantes.');
  return { html: await r.text(), url: u.toString() };
}

const ESQUEMA = {
  type: 'ARRAY',
  items: {
    type: 'OBJECT',
    properties: {
      n: { type: 'INTEGER' },
      nome_canonico: { type: 'STRING', description: 'nome genérico curto, sem marca, ex.: cerveja, bacon, chá pronto' },
      marca: { type: 'STRING', nullable: true, description: 'marca por extenso, ex.: Heineken, Stella Artois, Lipton; nulo se não houver marca' },
      categoria: { type: 'STRING', enum: ['hortifruti', 'carnes', 'frios e laticínios', 'mercearia', 'padaria', 'congelados', 'bebidas', 'bebidas alcoólicas', 'higiene', 'limpeza', 'utilidades', 'outros'] },
      unidade_base: { type: 'STRING', enum: ['kg', 'L', 'un'] },
      conteudo_por_unidade: { type: 'NUMBER', description: 'conteúdo de UMA unidade vendida, na unidade_base' },
      alimento: { type: 'BOOLEAN', description: 'true para comida e bebida' },
    },
    required: ['n', 'nome_canonico', 'categoria', 'unidade_base', 'conteudo_por_unidade', 'alimento'],
  },
};

async function sugerirProdutos(itens, existentes) {
  if (!itens.length || !CHAVE_IA) return [];
  const texto = [
    'Itens de uma nota fiscal de supermercado em Curitiba, com a descrição abreviada do caixa.',
    'Para cada item, diga o produto genérico (sem marca), a marca, a categoria, a unidade de comparação e o conteúdo de UMA unidade vendida.',
    'A marca vem abreviada na descrição: escreva-a por extenso (ex.: "CERV STELL ART" = Stella Artois; "CHA LIPTON" = Lipton; "BACON PERDIGAO" = Perdigão). Hortifrúti e itens sem marca: marca nula.',
    'Regras: item vendido em KG tem unidade_base "kg" e conteudo_por_unidade 1. "350ML" = 0.35 L; "1 5L" ou "1,5L" = 1.5 L; "240G" = 0.24 kg.',
    'Sem peso ou volume na descrição (ex.: kit, utensílio, dúzia de ovos sem indicação), use unidade_base "un" e conteudo_por_unidade 1, ou a contagem se aparecer (ex.: "C/12" = 12).',
    'Produtos que a casa já usa (nome · marca); se o item for um deles, repita exatamente o mesmo nome e a mesma marca: ' + (existentes.join('; ') || 'nenhum ainda') + '.',
    'Itens: ' + JSON.stringify(itens.map((i) => ({ n: i.n, descricao: i.descricao, unidade_venda: i.unidade }))),
  ].join('\n');
  let ultimoErro = '';
  for (const modelo of [...new Set(MODELOS)]) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': CHAVE_IA },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: texto }] }],
        generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: ESQUEMA },
      }),
    });
    const dados = await r.json().catch(() => ({}));
    if (r.ok) {
      const bruto = dados?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '[]';
      try { return JSON.parse(bruto); } catch { return []; }
    }
    ultimoErro = dados?.error?.message ?? String(r.status);
    if ([401, 403].includes(r.status)) break;
  }
  console.error('Sugestão de produtos falhou:', ultimoErro);
  return []; // sem sugestão, o app pede para vocês preencherem
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cabecalhos(req) });
  if (req.method !== 'POST') return resposta(req, 405, { erro: 'Use POST.' });
  const auth = req.headers.get('authorization') ?? '';

  try {
    if (!(await ehMembro(auth))) return resposta(req, 403, { erro: 'Acesso negado.' });
    const corpo = await req.json();
    const chave = chaveDoQr(corpo.url ?? '');
    if (!chave) return resposta(req, 400, { erro: 'QR Code não reconhecido como nota fiscal.' });

    const { html, url } = await baixarNota(corpo.url);
    const nota = lerHtmlNfce(html);

    // Já foi importada?
    const repetida = await rest(auth, `nota_fiscal?select=id&chave_nfce=eq.${chave}&limit=1`);

    // Mercado pelo CNPJ
    const mercados = nota.cnpj ? await rest(auth, `mercado?select=id,rede,unidade&cnpj=eq.${nota.cnpj}&limit=1`) : [];
    const mercado = mercados[0] ?? null;

    // Produtos já conhecidos: pelo código daquele mercado, depois pelo texto
    const aliases = await rest(auth, 'produto_alias?select=produto_id,texto_original,codigo_mercado,mercado_id,conteudo_por_unidade');
    const produtos = await rest(auth, 'produto?select=id,nome_canonico,marca,unidade_base,categoria');
    const porId = new Map(produtos.map((p) => [p.id, p]));
    const itens = nota.itens.map((item) => {
      const alias =
        (mercado && aliases.find((a) => a.mercado_id === mercado.id && a.codigo_mercado && a.codigo_mercado === item.codigo)) ||
        aliases.find((a) => a.texto_original === item.descricao);
      const produto = alias ? porId.get(alias.produto_id) : null;
      return { ...item, produto: produto ?? null, conteudo_por_unidade: alias?.conteudo_por_unidade ?? null };
    });

    const desconhecidos = itens.filter((i) => !i.produto);
    const sugestoes = await sugerirProdutos(desconhecidos, produtos.map((p) => `${p.nome_canonico} · ${p.marca ?? 'sem marca'}`));
    for (const s of sugestoes) {
      const item = itens.find((i) => i.n === s.n);
      if (item && !item.produto) item.sugestao = s;
    }

    return resposta(req, 200, {
      ja_importada: repetida.length > 0,
      nota: { chave, url, ...nota, itens: undefined },
      mercado,
      itens,
    });
  } catch (e) {
    return resposta(req, 400, { erro: e.message });
  }
});
