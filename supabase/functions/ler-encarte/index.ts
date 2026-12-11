// Função "ler-encarte" — lê páginas de um encarte (imagem ou PDF) com o Gemini.
// Não grava nada no banco: devolve a lista para o app mostrar e vocês confirmarem.
//
// Entrada (JSON):
//   { "mercado": "Condor", "url": "https://institucional.condor.com.br/....pdf", "paginas": [1, 2, 3, 4] }
//   ou
//   { "mercado": "Muffato", "arquivo": { "mime": "image/jpeg", "base64": "..." } }
//   opcional: "apenas_vinhos": true  (para o Festval)
//
// Um PDF é lido em blocos de até 4 páginas ao mesmo tempo (o Supabase corta pedidos acima de 150 s).
// A resposta traz "total_paginas" para o app pedir os próximos blocos.

import { PDFDocument } from 'npm:pdf-lib@1.17.1';

const MODELO = Deno.env.get('GEMINI_MODEL') ?? 'gemini-3.5-flash-lite';
const RESERVAS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.5-flash'];
const CHAVE = Deno.env.get('GEMINI_API_KEY');
const SUPABASE_URL = Deno.env.get('SUPABASE_URL');
const SUPABASE_ANON =
  Deno.env.get('SUPABASE_ANON_KEY') ?? 'sb_publishable_1qcWnHQv_e2Qg3vvXa-GfQ_AiwTlOov';
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

const ORIGENS = ['https://drwictorhenrique.github.io', 'http://localhost:8000', 'http://127.0.0.1:8000'];
const HOSTS_PERMITIDOS = [
  'institucional.condor.com.br',
  'www.supermuffato.com.br',
  'www.assai.com.br',
  'www.carrefour.com.br',
  'superfestval.com.br',
  'www.festval.com',
];
const HOST_PAGINAS = 'pt-br-media-publications.shopfully.cloud'; // páginas dos encartes do Tiendeo
const TIPOS = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const LIMITE_BYTES = 15 * 1024 * 1024;
const PRAZO_MS = 120_000; // para de tentar antes do corte de 150 s
const MAX_PAGINAS = 4;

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

// Só membros de uma casa (ou a chave de administrador, no painel de teste) podem usar
async function ehMembro(req) {
  const auth = req.headers.get('authorization') ?? '';
  if (!auth.startsWith('Bearer ')) return false;
  if (SERVICE_ROLE && auth === 'Bearer ' + SERVICE_ROLE) return true;
  const r = await fetch(`${SUPABASE_URL}/rest/v1/membro?select=casa_id&limit=1`, {
    headers: { apikey: SUPABASE_ANON, Authorization: auth },
  });
  if (!r.ok) return false;
  const linhas = await r.json();
  return Array.isArray(linhas) && linhas.length > 0;
}

function paraBase64(bytes) {
  let binario = '';
  const passo = 0x8000;
  for (let i = 0; i < bytes.length; i += passo) {
    binario += String.fromCharCode(...bytes.subarray(i, i + passo));
  }
  return btoa(binario);
}

async function hashSha256(bytes) {
  const d = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function obterArquivo(corpo) {
  if (corpo.url) {
    const u = new URL(corpo.url);
    if (u.protocol !== 'https:' || !HOSTS_PERMITIDOS.includes(u.hostname)) {
      throw new Error('Endereço não permitido: ' + u.hostname);
    }
    const r = await fetch(u);
    if (!r.ok) throw new Error('Não foi possível baixar o encarte (' + r.status + ')');
    const mime = (r.headers.get('content-type') ?? '').split(';')[0].trim();
    const bytes = new Uint8Array(await r.arrayBuffer());
    return { mime: mime || 'application/pdf', bytes };
  }
  if (corpo.arquivo?.base64 && corpo.arquivo?.mime) {
    const bin = atob(corpo.arquivo.base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { mime: corpo.arquivo.mime, bytes };
  }
  throw new Error('Envie "url" ou "arquivo".');
}

// Abre o PDF uma vez e recorta as páginas pedidas
async function recortarPaginas(bytes, paginas) {
  const original = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const total = original.getPageCount();
  const recortes = [];
  for (const pagina of paginas) {
    if (pagina < 1 || pagina > total) throw new Error(`Página ${pagina} não existe (o PDF tem ${total}).`);
    const novo = await PDFDocument.create();
    const [copia] = await novo.copyPages(original, [pagina - 1]);
    novo.addPage(copia);
    recortes.push({ pagina, bytes: await novo.save() });
  }
  return { recortes, total };
}

const ESQUEMA = {
  type: 'OBJECT',
  properties: {
    rede: { type: 'STRING', nullable: true, description: 'rede de supermercados dona do encarte, pelo logotipo ou texto, ex.: Condor, Muffato, Assaí, Carrefour, Festval' },
    validade_inicio: { type: 'STRING', nullable: true, description: 'primeiro dia das ofertas, só a data: AAAA-MM-DD' },
    validade_fim: { type: 'STRING', nullable: true, description: 'último dia das ofertas, só a data: AAAA-MM-DD' },
    itens: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          produto: { type: 'STRING', description: 'nome genérico em minúsculas com as características que mudam o produto, ex.: arroz tipo 1, espumante sem álcool, leite integral' },
          marca: { type: 'STRING', nullable: true },
          preco: { type: 'NUMBER', description: 'preço da oferta em reais (o menor, se houver dois)' },
          preco_normal: { type: 'NUMBER', nullable: true, description: 'preço sem desconto, quando o encarte mostra (ex.: o valor menor riscado ou "de")' },
          preco_por: { type: 'STRING', enum: ['embalagem', 'kg', 'L', 'un'] },
          conteudo_valor: { type: 'NUMBER', nullable: true, description: 'conteúdo TOTAL da embalagem; em packs, unidades × volume (12 latas de 350 ml = 4200 ml)' },
          conteudo_unidade: { type: 'STRING', nullable: true, enum: ['g', 'kg', 'ml', 'L', 'un'] },
          unidades: { type: 'INTEGER', nullable: true, description: 'quantas unidades vêm na embalagem vendida: pack com 12 latas = 12; produto avulso = 1' },
          condicao_tipo: { type: 'STRING', enum: ['nenhuma', 'cliente_mercado', 'ativar_app', 'leve_pague'] },
          condicao: { type: 'STRING', nullable: true, description: 'a exigência em poucas palavras, ex.: leve 3 pague 2' },
          categoria: { type: 'STRING', enum: ['hortifruti', 'carnes', 'frios e laticínios', 'mercearia', 'padaria', 'congelados', 'bebidas', 'bebidas alcoólicas', 'higiene', 'limpeza', 'utilidades', 'outros'] },
          caixa: { type: 'ARRAY', nullable: true, items: { type: 'INTEGER' }, description: '[ymin, xmin, ymax, xmax] da foto do produto com o preço, de 0 a 1000 na página' },
        },
        required: ['produto', 'preco', 'preco_por', 'condicao_tipo'],
      },
    },
  },
  required: ['validade_inicio', 'validade_fim', 'itens'],
};

function instrucao(mercado, apenasVinhos) {
  return [
    mercado ? `Este é um encarte de ofertas do supermercado ${mercado} (Curitiba, Brasil).` : 'Este é um encarte de ofertas de um supermercado de Curitiba, Brasil.',
    'Identifique a rede de supermercados pelo logotipo ou pelo texto (ex.: Condor, Muffato, Assaí, Carrefour, Festval) e preencha "rede", só com o nome da rede; se não aparecer na página, deixe nulo.',
    'Extraia cada oferta de produto com o preço exatamente como impresso.',
    apenasVinhos ? 'Extraia SOMENTE vinhos e espumantes; ignore todo o resto.' : 'Inclua alimentos, bebidas, higiene e limpeza.',
    'Procure a validade das ofertas (ex.: "OFERTAS VÁLIDAS DE 09/12 A 24/12/2026") e preencha validade_inicio e validade_fim; se não houver na página, deixe nulo.',
    'Se houver "kg" ou "KG" junto do preço, mesmo em letra pequena, o preço é por quilo: use preco_por "kg". Isso vale também para padaria, confeitaria, frios e açougue (tortas, panetones artesanais, pudins, carnes).',
    'Se o preço for da embalagem, use "embalagem" e informe o conteúdo total impresso no produto (500 g, 1 L); leia o peso com atenção.',
    'Em packs e caixas, o conteúdo é o total e "unidades" é a quantidade de itens: pack com 12 latas de 350 ml = conteúdo 4200 ml e unidades 12; produto avulso = unidades 1.',
    'Mantenha no nome do produto o que o diferencia: sem álcool, zero álcool, zero açúcar, diet, light, integral, desnatado, sem lactose.',
    'Quando houver dois preços, use o menor em "preco" e o maior (riscado ou menor) em "preco_normal".',
    'condicao_tipo: "cliente_mercado" quando o preço exige cadastro, cartão ou selo de cliente do mercado (ex.: "Cliente Condor", "Pague só"); "ativar_app" quando exige ativar a oferta no aplicativo; "leve_pague" para leve X pague Y ou desconto na segunda unidade; "nenhuma" quando o preço vale para todos. Títulos e faixas da página (ex.: "Baixou Ativou Ganhou") não são condição.',
    'Em "caixa", marque o retângulo que envolve a foto do produto e o seu preço, em coordenadas de 0 a 1000 da página: [ymin, xmin, ymax, xmax].',
    'Não invente: se um dado não estiver legível, deixe nulo. Datas no formato AAAA-MM-DD; o ano atual é ' + new Date().getFullYear() + '.',
  ].join('\n');
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// Chama o Gemini; se estiver congestionado, espera e tenta de novo, depois troca de modelo
async function chamarGemini(mime, bytes, texto, inicio) {
  const modelos = [...new Set([MODELO, ...RESERVAS])];
  let ultimoErro = 'sem resposta';
  let altaResolucao = true; // letras pequenas ("kg", gramas) exigem resolução alta
  for (const modelo of modelos) {
    for (let tentativa = 0; tentativa < 2; tentativa++) {
      if (Date.now() - inicio > PRAZO_MS) throw new Error('Tempo esgotado. ' + ultimoErro);
      const config = { temperature: 0, responseMimeType: 'application/json', responseSchema: ESQUEMA };
      if (altaResolucao) config.mediaResolution = 'MEDIA_RESOLUTION_HIGH';
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': CHAVE },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ inline_data: { mime_type: mime, data: paraBase64(bytes) } }, { text: texto }] }],
          generationConfig: config,
        }),
      });
      const dados = await r.json().catch(() => ({}));
      if (r.ok) return { modelo, dados };
      ultimoErro = `${modelo}: ${dados?.error?.message ?? r.status}`;
      if ([401, 403].includes(r.status)) throw new Error(ultimoErro); // problema na chave
      if (r.status === 400 && altaResolucao && /resolution/i.test(ultimoErro)) { // modelo não aceita a opção
        altaResolucao = false;
        tentativa--;
        continue;
      }
      if (![429, 500, 503].includes(r.status)) break; // modelo indisponível: passa para o próximo
      await esperar(3000 * (tentativa + 1));
    }
  }
  throw new Error('Gemini indisponível. ' + ultimoErro);
}

async function lerPartes(req, corpo, partes, hash, total, texto, inicio) {
  const resultados = await Promise.all(partes.map(async (parte) => {
    try {
      const { modelo, dados } = await chamarGemini(parte.mime, parte.bytes, texto, inicio);
      const bruto = dados?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
      return { pagina: parte.pagina, modelo, uso: dados?.usageMetadata, leitura: JSON.parse(bruto) };
    } catch (e) {
      return { pagina: parte.pagina, erro: e instanceof SyntaxError ? 'A IA não devolveu uma lista válida.' : e.message };
    }
  }));

  const ok = resultados.filter((r) => !r.erro);
  if (ok.length === 0) {
    return resposta(req, 502, { erro: resultados[0].erro, erros: resultados.map(({ pagina, erro }) => ({ pagina, erro })) });
  }
  const data = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
  const primeira = (campo) => ok.map((r) => data(r.leitura?.[campo])).find((v) => v) ?? null;

  return resposta(req, 200, {
    mercado: corpo.mercado ?? null,
    hash,
    total_paginas: total,
    paginas_lidas: ok.map((r) => r.pagina),
    erros: resultados.filter((r) => r.erro).map(({ pagina, erro }) => ({ pagina, erro })),
    rede: ok.map((r) => r.leitura?.rede).find((v) => typeof v === 'string' && v.trim()) ?? corpo.mercado ?? null,
    validade_inicio: primeira('validade_inicio'),
    validade_fim: primeira('validade_fim'),
    modelos: [...new Set(ok.map((r) => r.modelo))],
    segundos: Math.round((Date.now() - inicio) / 1000),
    tokens: {
      entrada: ok.reduce((t, r) => t + (r.uso?.promptTokenCount ?? 0), 0),
      saida: ok.reduce((t, r) => t + (r.uso?.candidatesTokenCount ?? 0), 0),
    },
    itens: ok.flatMap((r) => (r.leitura?.itens ?? []).map((i) => ({ ...i, pagina: r.pagina }))),
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cabecalhos(req) });
  if (req.method !== 'POST') return resposta(req, 405, { erro: 'Use POST.' });
  if (!CHAVE) return resposta(req, 500, { erro: 'GEMINI_API_KEY não configurada.' });
  const inicio = Date.now();

  try {
    if (!(await ehMembro(req))) return resposta(req, 403, { erro: 'Acesso negado.' });

    const corpo = await req.json();
    const texto = instrucao(corpo.mercado, corpo.apenas_vinhos === true);

    // Páginas já em imagem (encarte achado pela busca): até 4 por chamada
    if (Array.isArray(corpo.imagens)) {
      if (corpo.imagens.length === 0 || corpo.imagens.length > MAX_PAGINAS) {
        return resposta(req, 400, { erro: `Envie de 1 a ${MAX_PAGINAS} imagens por vez.` });
      }
      const primeira = Number.isInteger(corpo.primeira_pagina) ? corpo.primeira_pagina : 1;
      const partes = await Promise.all(corpo.imagens.map(async (endereco, i) => {
        const u = new URL(endereco);
        if (u.protocol !== 'https:' || u.hostname !== HOST_PAGINAS) throw new Error('Endereço não permitido: ' + u.hostname);
        const r = await fetch(u);
        if (!r.ok) throw new Error(`Não foi possível baixar a página ${primeira + i} (${r.status})`);
        const mime = (r.headers.get('content-type') ?? 'image/jpeg').split(';')[0].trim();
        if (!TIPOS.includes(mime)) throw new Error('Tipo de arquivo não aceito: ' + mime);
        return { pagina: primeira + i, mime, bytes: new Uint8Array(await r.arrayBuffer()) };
      }));
      return await lerPartes(req, corpo, partes, null, corpo.total_paginas ?? null, texto, inicio);
    }

    const arquivo = await obterArquivo(corpo);
    if (!TIPOS.includes(arquivo.mime)) return resposta(req, 415, { erro: 'Tipo de arquivo não aceito: ' + arquivo.mime });
    if (arquivo.bytes.length > LIMITE_BYTES) return resposta(req, 413, { erro: 'Arquivo maior que 15 MB.' });

    const hash = await hashSha256(arquivo.bytes); // identifica o encarte inteiro

    // PDF: até 4 páginas por chamada, lidas ao mesmo tempo. Imagem: uma só.
    let partes = [{ pagina: null, bytes: arquivo.bytes }];
    let total = 1;
    if (arquivo.mime === 'application/pdf') {
      let paginas = Array.isArray(corpo.paginas) ? corpo.paginas : [corpo.pagina ?? 1];
      paginas = [...new Set(paginas.map(Number).filter((n) => Number.isInteger(n)))];
      if (paginas.length === 0 || paginas.length > MAX_PAGINAS) {
        return resposta(req, 400, { erro: `Peça de 1 a ${MAX_PAGINAS} páginas por vez.` });
      }
      const r = await recortarPaginas(arquivo.bytes, paginas);
      partes = r.recortes;
      total = r.total;
    }

    partes = partes.map((p) => ({ ...p, mime: arquivo.mime }));
    return await lerPartes(req, corpo, partes, hash, total, texto, inicio);
  } catch (e) {
    return resposta(req, 400, { erro: e.message });
  }
});
