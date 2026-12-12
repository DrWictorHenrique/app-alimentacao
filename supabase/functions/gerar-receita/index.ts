// Função "gerar-receita": cria uma receita de marmita com IA, a partir de um pedido curto
// ("frango com legumes") ou organiza uma receita colada de qualquer lugar. Não grava nada.
//
// Entrada (JSON): { "pedido": "…" } ou { "texto": "receita colada" }; opcionais: "marmitas", "ofertas": ["peito de frango", …]

const MODELOS = [Deno.env.get('GEMINI_MODEL') ?? 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.5-flash'];
const CHAVE_IA = Deno.env.get('GEMINI_API_KEY');
const SUPABASE_URL = Deno.env.get('SUPABASE_URL');
const SUPABASE_ANON = Deno.env.get('SUPABASE_ANON_KEY') ?? 'sb_publishable_1qcWnHQv_e2Qg3vvXa-GfQ_AiwTlOov';
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
const ORIGENS = ['https://drwictorhenrique.github.io', 'http://localhost:8000', 'http://127.0.0.1:8000'];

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
const resposta = (req, status, corpo) => new Response(JSON.stringify(corpo), { status, headers: cabecalhos(req) });

async function ehMembro(auth) {
  if (!auth.startsWith('Bearer ')) return false;
  if (SERVICE_ROLE && auth === 'Bearer ' + SERVICE_ROLE) return true;
  const r = await fetch(`${SUPABASE_URL}/rest/v1/membro?select=casa_id&limit=1`, { headers: { apikey: SUPABASE_ANON, Authorization: auth } });
  if (!r.ok) return false;
  const l = await r.json();
  return Array.isArray(l) && l.length > 0;
}

const ESQUEMA = {
  type: 'OBJECT',
  properties: {
    nome: { type: 'STRING', description: 'nome curto da marmita, ex.: Frango ao molho com arroz e legumes' },
    marmitas: { type: 'INTEGER', description: 'quantas marmitas de cerca de 400 g a receita rende' },
    ingredientes: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          texto: { type: 'STRING', description: 'ingrediente como se compra no mercado, em minúsculas: peito de frango, arroz, cebola' },
          quantidade: { type: 'NUMBER', description: 'para a receita inteira' },
          unidade: { type: 'STRING', enum: ['g', 'kg', 'ml', 'L', 'un'] },
        },
        required: ['texto', 'quantidade', 'unidade'],
      },
    },
    modo_preparo: { type: 'STRING', description: 'passos curtos e práticos, em um parágrafo ou poucas linhas, com dica de congelamento' },
    tags: { type: 'ARRAY', items: { type: 'STRING', enum: ['frango', 'carne', 'porco', 'peixe', 'vegetariano'] } },
  },
  required: ['nome', 'marmitas', 'ingredientes', 'modo_preparo', 'tags'],
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cabecalhos(req) });
  if (req.method !== 'POST') return resposta(req, 405, { erro: 'Use POST.' });
  if (!CHAVE_IA) return resposta(req, 500, { erro: 'GEMINI_API_KEY não configurada.' });
  try {
    if (!(await ehMembro(req.headers.get('authorization') ?? ''))) return resposta(req, 403, { erro: 'Acesso negado.' });
    const corpo = await req.json();
    const pedido = String(corpo.pedido ?? '').slice(0, 500);
    const colado = String(corpo.texto ?? '').slice(0, 8000);
    if (!pedido && !colado) return resposta(req, 400, { erro: 'Diga o que quer ou cole uma receita.' });
    const marmitas = Number.isInteger(corpo.marmitas) && corpo.marmitas > 0 && corpo.marmitas <= 30 ? corpo.marmitas : 8;
    const ofertas = Array.isArray(corpo.ofertas) ? corpo.ofertas.slice(0, 30).map(String) : [];
    const emCasa = Array.isArray(corpo.em_casa) ? corpo.em_casa.slice(0, 60).map((v) => String(v).slice(0, 60)) : [];

    const instrucao = [
      'Você monta receitas de marmitas caseiras para um casal de Curitiba que cozinha uma vez por semana e congela.',
      'A receita precisa congelar bem, ser prática (até 1 h 30 de preparo) e usar ingredientes comuns de supermercado brasileiro.',
      'Quantidades para a receita inteira, em unidades de compra: carnes, arroz, feijão e legumes em kg; líquidos em L; cebola, alho (cabeça), latas, caixas e pacotes em un.',
      'Não liste sal, água, óleo nem temperos secos comuns como ingrediente.',
      colado
        ? `Organize esta receita no formato pedido, ajustando para render cerca de ${marmitas} marmitas se ela não disser o rendimento:\n${colado}`
        : `Crie uma receita para cerca de ${marmitas} marmitas a partir deste pedido: ${pedido}.`,
      emCasa.length && !colado ? `PRIORIDADE: use ao máximo o que o casal já tem em casa, para comprar o mínimo possível: ${emCasa.join(', ')}.` : '',
      ofertas.length && !colado ? `Se precisar comprar carne, prefira estas que estão em oferta nesta semana: ${ofertas.join(', ')}.` : '',
    ].filter(Boolean).join('\n');

    let ultimoErro = '';
    for (const modelo of [...new Set(MODELOS)]) {
      for (let t = 0; t < 2; t++) {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': CHAVE_IA },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: instrucao }] }],
            generationConfig: { temperature: colado ? 0 : 0.7, responseMimeType: 'application/json', responseSchema: ESQUEMA },
          }),
        });
        const dados = await r.json().catch(() => ({}));
        if (r.ok) {
          const bruto = dados?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
          const rec = JSON.parse(bruto);
          rec.marmitas = Math.min(60, Math.max(1, Math.round(rec.marmitas || marmitas)));
          rec.ingredientes = (rec.ingredientes ?? []).filter((i) => i.texto && i.quantidade > 0).slice(0, 40);
          return resposta(req, 200, rec);
        }
        ultimoErro = `${modelo}: ${dados?.error?.message ?? r.status}`;
        if ([401, 403].includes(r.status)) throw new Error(ultimoErro);
        if (![429, 500, 503].includes(r.status)) break;
        await new Promise((ok) => setTimeout(ok, 3000 * (t + 1)));
      }
    }
    throw new Error('IA indisponível. ' + ultimoErro);
  } catch (e) {
    return resposta(req, 400, { erro: e.message });
  }
});
