// Função "buscar-encartes": lista os encartes válidos de cada rede em Curitiba, pelo Tiendeo.
// Não usa IA: só devolve título, validade e o endereço das páginas (imagens) de cada encarte.
// A leitura das ofertas continua na função "ler-encarte", só para os encartes escolhidos no app.
//
// Entrada (JSON): { "redes": ["Muffato", "Condor", "Assaí", "Carrefour"] }  (vazio = todas)

const SUPABASE_URL = Deno.env.get('SUPABASE_URL');
const SUPABASE_ANON =
  Deno.env.get('SUPABASE_ANON_KEY') ?? 'sb_publishable_1qcWnHQv_e2Qg3vvXa-GfQ_AiwTlOov';
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

const ORIGENS = ['https://drwictorhenrique.github.io', 'http://localhost:8000', 'http://127.0.0.1:8000'];
const CIDADE = 'curitiba';
const REDES = {
  Muffato: 'super-muffato',
  Condor: 'supermercados-condor',
  'Assaí': 'assai-atacadista',
  Carrefour: 'carrefour',
};
const NAVEGADOR = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
  'Accept-Language': 'pt-BR,pt;q=0.9',
};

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

// Data de hoje em Curitiba, AAAA-MM-DD
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

// Lê a lista de encartes da página da rede (dados que o próprio site manda junto com a página)
async function encartesDaRede(rede, slug) {
  const r = await fetch(`https://www.tiendeo.com.br/${CIDADE}/${slug}`, { headers: NAVEGADOR });
  if (!r.ok) throw new Error(`Tiendeo respondeu ${r.status}`);
  const html = await r.text();
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) throw new Error('formato da página mudou');
  const api = JSON.parse(m[1])?.props?.pageProps?.apiResources ?? {};
  const bruto = api.flyersByRetailer;
  const lista = Array.isArray(bruto) ? bruto : (bruto?.flyers ?? bruto?.data ?? []);
  const dia = hoje();
  return lista
    .map((f) => ({
      id: String(f.id),
      rede,
      titulo: f.title ?? 'Encarte',
      validade_inicio: (f.start_date ?? '').slice(0, 10) || null,
      validade_fim: (f.end_date ?? '').slice(0, 10) || null,
      publicacao: ((f.publication_url ?? '').match(/pt_br_(\d+)/) ?? [])[1] ?? null,
      url: `https://www.tiendeo.com.br/Catalogos/${f.id}`,
    }))
    .filter((f) => f.publicacao && (!f.validade_fim || f.validade_fim >= dia));
}

// Páginas do encarte: a maior imagem JPEG de cada página
async function paginasDaPublicacao(publicacao) {
  const r = await fetch(`https://shopfully-publication-api.global.ssl.fastly.net/publication_pages/pt_br/${publicacao}/1?format=all`, { headers: NAVEGADOR });
  if (!r.ok) throw new Error(`páginas indisponíveis (${r.status})`);
  const dados = await r.json();
  return Object.values(dados)
    .filter((p) => p && Array.isArray(p.pageRepresentationDescriptors))
    .sort((a, b) => a.pageNumber - b.pageNumber)
    .map((p) => {
      const img = p.pageRepresentationDescriptors
        .filter((d) => d.type === 'image' && /\.jpe?g$/i.test(d.pageRepresentation?.resourcePath ?? ''))
        .sort((a, b) => b.width - a.width)[0];
      return img ? 'https://' + img.pageRepresentation.resourcePath : null;
    })
    .filter(Boolean);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cabecalhos(req) });
  if (req.method !== 'POST') return resposta(req, 405, { erro: 'Use POST.' });

  try {
    if (!(await ehMembro(req))) return resposta(req, 403, { erro: 'Acesso negado.' });
    const corpo = await req.json().catch(() => ({}));
    const pedidas = Array.isArray(corpo.redes) && corpo.redes.length
      ? corpo.redes.filter((r) => REDES[r])
      : Object.keys(REDES);

    const encartes = [];
    const erros = [];
    await Promise.all(pedidas.map(async (rede) => {
      try {
        const lista = await encartesDaRede(rede, REDES[rede]);
        await Promise.all(lista.map(async (e) => {
          try {
            e.paginas = await paginasDaPublicacao(e.publicacao);
            if (e.paginas.length) encartes.push(e);
          } catch (x) {
            erros.push({ rede, encarte: e.titulo, erro: x.message });
          }
        }));
      } catch (x) {
        erros.push({ rede, erro: x.message });
      }
    }));

    encartes.sort((a, b) => a.rede.localeCompare(b.rede, 'pt-BR') || (a.validade_fim ?? '').localeCompare(b.validade_fim ?? ''));
    return resposta(req, 200, { redes_disponiveis: Object.keys(REDES), encartes, erros });
  } catch (e) {
    return resposta(req, 400, { erro: e.message });
  }
});
