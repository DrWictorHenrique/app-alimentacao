// Aba Ofertas: o que está em promoção agora, por rede, com a foto do produto recortada do encarte.
// Quando não há foto (encarte importado à mão), mostra um ícone da categoria.

let ctx;
export function configurarOfertas(c) { ctx = c; }

const $ = (sel) => document.querySelector(sel);
let dados = null; // { ofertas, ultimos }
const filtro = { rede: 'Todas', categoria: 'Todas', ordem: 'destaques', busca: '' };
// Guarda os filtros e a pesquisa: no iPhone o app pode ser recarregado ao voltar do segundo plano
try { Object.assign(filtro, JSON.parse(localStorage.getItem('ofertas-filtro') ?? '{}')); } catch { /* sem armazenamento */ }
// Ofertas escondidas pelo usuário (leitura errada ou sem interesse)
const lerOcultas = () => { try { return new Set(JSON.parse(localStorage.getItem('ofertas-ocultas') ?? '[]')); } catch { return new Set(); } };
function ocultar(id) {
  const o = lerOcultas(); o.add(id);
  try { localStorage.setItem('ofertas-ocultas', JSON.stringify([...o].slice(-2000))); } catch { /* sem armazenamento */ }
}
const guardarFiltro = () => { try { localStorage.setItem('ofertas-filtro', JSON.stringify(filtro)); } catch { /* sem armazenamento */ } };

// Logotipos das redes (os mesmos que o Tiendeo usa); se não carregar, aparece o nome
const LOGO = 'https://pt-br-media.shopfully.cloud/images/catene/';
const LOGOS = [
  ['muffato', LOGO + 'logo_super-muffato_transparent_webp.webp?modified=1719450248'],
  ['condor', LOGO + 'logo_supermercados-condor_transparent_webp.webp?modified=1719465349'],
  ['assai', LOGO + 'logo_assai-atacadista_transparent_webp.webp?modified=1743511412'],
  ['carrefour', LOGO + 'logo_carrefour_transparent_webp.webp?modified=1719447074'],
  ['festval', LOGO + 'logo_festval_transparent_webp.webp?modified=1719456564'],
];
export const logoDaRede = (rede) => LOGOS.find(([chave]) => ctx.normalizar(rede).includes(chave))?.[1] ?? null;

// ---------- ícones (sem custo, sem imagem para guardar) ----------

export const ICONE_CATEGORIA = {
  hortifruti: '🥦', carnes: '🥩', 'frios e laticínios': '🧀', mercearia: '🥫', padaria: '🥖',
  congelados: '🧊', bebidas: '🧃', 'bebidas alcoólicas': '🍺', higiene: '🧴', limpeza: '🧽',
  utilidades: '🍳', outros: '🛒',
};
// Palavra no nome do produto -> [ícone, categoria]
const PALAVRAS = [
  ['cerveja', '🍺', 'bebidas alcoólicas'], ['chopp', '🍺', 'bebidas alcoólicas'], ['vinho', '🍷', 'bebidas alcoólicas'],
  ['espumante', '🥂', 'bebidas alcoólicas'], ['whisky', '🥃', 'bebidas alcoólicas'], ['vodka', '🥃', 'bebidas alcoólicas'],
  ['refrigerante', '🥤', 'bebidas'], ['suco', '🧃', 'bebidas'], ['agua', '💧', 'bebidas'], ['cafe', '☕', 'mercearia'],
  ['cha', '🍵', 'bebidas'], ['leite', '🥛', 'frios e laticínios'], ['iogurte', '🥛', 'frios e laticínios'],
  ['queijo', '🧀', 'frios e laticínios'], ['manteiga', '🧈', 'frios e laticínios'], ['presunto', '🥓', 'frios e laticínios'],
  ['bacon', '🥓', 'carnes'], ['frango', '🍗', 'carnes'], ['peito', '🍗', 'carnes'], ['coxa', '🍗', 'carnes'],
  ['peixe', '🐟', 'carnes'], ['tilapia', '🐟', 'carnes'], ['salmao', '🐟', 'carnes'], ['camarao', '🦐', 'carnes'],
  ['linguica', '🌭', 'carnes'], ['salsicha', '🌭', 'carnes'], ['bovin', '🥩', 'carnes'], ['carne', '🥩', 'carnes'],
  ['picanha', '🥩', 'carnes'], ['alcatra', '🥩', 'carnes'], ['patinho', '🥩', 'carnes'], ['costela', '🥩', 'carnes'],
  ['suin', '🥩', 'carnes'], ['ovo', '🥚', 'mercearia'], ['arroz', '🍚', 'mercearia'], ['feijao', '🫘', 'mercearia'],
  ['macarrao', '🍝', 'mercearia'], ['massa', '🍝', 'mercearia'], ['azeite', '🫒', 'mercearia'], ['oleo', '🫗', 'mercearia'],
  ['acucar', '🍬', 'mercearia'], ['chocolate', '🍫', 'mercearia'], ['biscoito', '🍪', 'mercearia'], ['bolacha', '🍪', 'mercearia'],
  ['panetone', '🍞', 'padaria'], ['pao', '🍞', 'padaria'], ['bolo', '🍰', 'padaria'], ['pizza', '🍕', 'congelados'],
  ['lasanha', '🍝', 'congelados'], ['sorvete', '🍨', 'congelados'], ['batata', '🥔', 'hortifruti'], ['tomate', '🍅', 'hortifruti'],
  ['cebola', '🧅', 'hortifruti'], ['alho', '🧄', 'hortifruti'], ['banana', '🍌', 'hortifruti'], ['maca', '🍎', 'hortifruti'],
  ['laranja', '🍊', 'hortifruti'], ['uva', '🍇', 'hortifruti'], ['morango', '🍓', 'hortifruti'], ['abacaxi', '🍍', 'hortifruti'],
  ['melancia', '🍉', 'hortifruti'], ['limao', '🍋', 'hortifruti'], ['cenoura', '🥕', 'hortifruti'], ['alface', '🥬', 'hortifruti'],
  ['brocolis', '🥦', 'hortifruti'], ['sabao', '🧼', 'limpeza'], ['detergente', '🧽', 'limpeza'], ['amaciante', '🧺', 'limpeza'],
  ['desinfetante', '🧽', 'limpeza'], ['papel higienico', '🧻', 'higiene'], ['shampoo', '🧴', 'higiene'], ['sabonete', '🧼', 'higiene'],
  ['creme dental', '🪥', 'higiene'], ['desodorante', '🧴', 'higiene'], ['condicionador', '🧴', 'higiene'], ['absorvente', '🧴', 'higiene'],
  ['escova', '🪥', 'higiene'], ['fio dental', '🪥', 'higiene'], ['papel toalha', '🧻', 'limpeza'], ['agua sanitaria', '🧽', 'limpeza'],
  ['esponja', '🧽', 'limpeza'], ['saco de lixo', '🗑️', 'limpeza'], ['multiuso', '🧽', 'limpeza'], ['lava roupa', '🧺', 'limpeza'],
  ['farinha', '🌾', 'mercearia'], ['sal', '🧂', 'mercearia'], ['molho', '🥫', 'mercearia'], ['extrato', '🥫', 'mercearia'], ['atum', '🐟', 'mercearia'],
  ['milho', '🌽', 'mercearia'], ['aveia', '🌾', 'mercearia'], ['granola', '🌾', 'mercearia'], ['mel', '🍯', 'mercearia'], ['tempero', '🧂', 'mercearia'],
  ['requeijao', '🧀', 'frios e laticínios'], ['creme de leite', '🥛', 'frios e laticínios'], ['leite condensado', '🥫', 'mercearia'], ['mussarela', '🧀', 'frios e laticínios'],
  ['peito de peru', '🥓', 'frios e laticínios'], ['salame', '🥓', 'frios e laticínios'], ['margarina', '🧈', 'frios e laticínios'],
  ['batata palha', '🥔', 'mercearia'], ['pao de forma', '🍞', 'padaria'], ['torrada', '🍞', 'padaria'], ['hamburguer', '🍔', 'congelados'],
  ['nugget', '🍗', 'congelados'], ['gelo', '🧊', 'congelados'], ['abobrinha', '🥒', 'hortifruti'], ['pepino', '🥒', 'hortifruti'],
  ['pimentao', '🫑', 'hortifruti'], ['mamao', '🥭', 'hortifruti'], ['manga', '🥭', 'hortifruti'], ['abacate', '🥑', 'hortifruti'], ['kiwi', '🥝', 'hortifruti'],
  ['repolho', '🥬', 'hortifruti'], ['couve', '🥬', 'hortifruti'], ['rucula', '🥬', 'hortifruti'], ['mandioca', '🥔', 'hortifruti'], ['ovos', '🥚', 'mercearia'], ['fralda', '👶', 'higiene'], ['racao', '🐾', 'outros'],
];

// Categoria (seção do mercado) pelo nome digitado; null se não reconhecer
export function categoriaPorTexto(texto) {
  const n = ctx.normalizar(texto);
  return PALAVRAS.find(([p]) => new RegExp(`(^|\\s)${p}`).test(n))?.[2] ?? null;
}

function classificar(o) {
  const n = ctx.normalizar(o.texto_original);
  const achado = PALAVRAS.find(([p]) => new RegExp(`(^|\\s)${p}`).test(n));
  const categoria = o.categoria ?? achado?.[2] ?? 'outros';
  return { categoria, icone: achado?.[1] ?? ICONE_CATEGORIA[categoria] ?? '🛒' };
}

// ---------- preços ----------

// Preço por kg, L ou un
function precoBase(o) {
  if (['kg', 'L', 'un'].includes(o.preco_por)) return { valor: Number(o.preco), base: o.preco_por };
  const fator = { g: 0.001, ml: 0.001, kg: 1, L: 1, un: 1 }[o.conteudo_unidade];
  const base = { g: 'kg', kg: 'kg', ml: 'L', L: 'L', un: 'un' }[o.conteudo_unidade];
  if (!fator || !(Number(o.conteudo_valor) > 0)) return null;
  return { valor: Number(o.preco) / (Number(o.conteudo_valor) * fator), base };
}

// Produto já comprado por vocês que corresponde à oferta (mesmo nome; mesma marca, se o produto tiver marca)
function produtoDaOferta(o) {
  if (o.produto_id) return ctx.estado.produtos.find((p) => p.id === o.produto_id) ?? null;
  const nome = ctx.normalizar(o.texto_original);
  const marca = ctx.normalizar(o.marca);
  const candidatos = ctx.estado.produtos.filter((p) => {
    const pn = ctx.normalizar(p.nome_canonico);
    return (nome === pn || nome.startsWith(pn + ' ')) && (!p.marca || ctx.normalizar(p.marca) === marca);
  });
  return candidatos.sort((a, b) => b.nome_canonico.length - a.nome_canonico.length || (b.marca ? 1 : 0) - (a.marca ? 1 : 0))[0] ?? null;
}

// ---------- carregar ----------

async function carregar() {
  const [rOf, rUl] = await Promise.all([
    ctx.sb.from('oferta_vigente')
      .select('id, texto_original, marca, preco, preco_normal, preco_por, conteudo_valor, conteudo_unidade, unidades, condicao_tipo, condicao, pagina, categoria, imagem_url, caixa, produto_id, rede, mercado_id, validade_fim')
      .order('validade_fim', { ascending: true })
      .limit(1000),
    ctx.sb.from('ultimo_preco_por_mercado').select('produto_id, mercado_id, preco_normalizado, data_preco'),
  ]);
  if (rOf.error) throw rOf.error;
  const ultimos = rUl.data ?? [];

  const ocultas = lerOcultas();
  // O mesmo encarte pode ter entrado duas vezes (manual e pela busca): fica uma oferta só, a com foto
  const vistas = new Map();
  for (const o of rOf.data) {
    if (ocultas.has(o.id)) continue;
    const k = [o.rede, ctx.normalizar(o.texto_original), ctx.normalizar(o.marca), Number(o.preco), o.preco_por].join('|');
    const atual = vistas.get(k);
    if (!atual || (!atual.caixa && o.caixa)) vistas.set(k, o);
  }
  const ofertas = [...vistas.values()].map((o) => {
    const { categoria, icone } = classificar(o);
    const pb = precoBase(o);
    const produto = produtoDaOferta(o);
    // Menor preço que vocês já pagaram pelo produto (por kg, L ou un)
    let pago = null;
    if (produto && pb && produto.unidade_base === pb.base) {
      const linhas = ultimos.filter((u) => u.produto_id === produto.id);
      const menor = linhas.sort((a, b) => a.preco_normalizado - b.preco_normalizado)[0];
      if (menor) pago = { valor: Number(menor.preco_normalizado), data: menor.data_preco, rede: ctx.nomeMercado(menor.mercado_id) };
    }
    const chave = `${ctx.normalizar(o.texto_original)}|${ctx.normalizar(o.marca)}`;
    return { ...o, rede: o.rede ?? ctx.nomeMercado(o.mercado_id), categoria, icone, pb, produto, pago, chave };
  });

  // Mesmo produto em mais de uma rede: marca o mais barato
  const grupos = new Map();
  for (const o of ofertas) if (o.pb) grupos.set(o.chave, [...(grupos.get(o.chave) ?? []), o]);
  for (const lista of grupos.values()) {
    const redes = new Set(lista.map((o) => o.rede));
    if (redes.size < 2) continue;
    const menor = Math.min(...lista.map((o) => o.pb.valor));
    for (const o of lista) o.comparado = { maisBarato: o.pb.valor === menor, redes: redes.size };
  }
  dados = { ofertas };
}

// Para a lista de compras: as ofertas válidas (carrega uma vez por abertura)
export async function ofertasAtuais() {
  if (!dados) await carregar();
  return dados.ofertas;
}
export function pesquisarOfertas(texto) {
  filtro.busca = texto;
  filtro.rede = 'Todas';
  filtro.categoria = 'Todas';
  guardarFiltro();
}

// ---------- tela ----------

export async function telaOfertas() {
  const { topo, ligarSair } = ctx;
  $('#conteudo').innerHTML = `${topo('Encartes válidos hoje', 'Ofertas')}
    <div class="cartao"><p class="aviso">Carregando ofertas…</p></div>`;
  ligarSair();
  ligarSair();
  try {
    await carregar();
    montar();
  } catch (e) {
    $('#conteudo').innerHTML = `${topo('Encartes válidos hoje', 'Ofertas')}
      <div class="cartao"><p class="erro">${ctx.esc(e.message)}</p></div>`;
    ligarSair();
  }
}

// Topo e campo de pesquisa ficam fixos; só a lista é redesenhada (o teclado não fecha ao digitar)
function montar(aviso = '') {
  const { esc, topo, ligarSair } = ctx;
  const acoes = `<button class="botao" id="buscar-ofertas">Buscar ofertas</button>
    ${aviso ? `<p class="ok">${esc(aviso)}</p>` : ''}`;
  const rodape = '<button class="link discreto" id="importar-manual">Importar encarte manualmente</button>';
  if (!dados.ofertas.length) {
    $('#conteudo').innerHTML = `${topo('Encartes válidos hoje', 'Ofertas')}${acoes}
      <div class="cartao em-breve"><p class="aviso">Nenhuma oferta válida. Toque em "Buscar ofertas" no dia das compras.</p></div>${rodape}`;
    ligarSair();
    ligarAcoes();
    return;
  }
  $('#conteudo').innerHTML = `${topo('Encartes válidos hoje', 'Ofertas')}${acoes}
    <input type="search" id="busca-ofertas" class="busca" placeholder="Pesquisar: carne, cerveja, Heineken…" value="${esc(filtro.busca)}" autocomplete="off" enterkeyhint="search">
    <div id="corpo-ofertas"></div>${rodape}`;
  ligarSair();
  ligarAcoes();
  const campo = $('#busca-ofertas');
  campo.oninput = () => { filtro.busca = campo.value; guardarFiltro(); desenhar(); };
  campo.onkeydown = (ev) => { if (ev.key === 'Enter') campo.blur(); };
  desenhar();
}

function desenhar() {
  const { esc } = ctx;
  const todas = dados.ofertas;
  const palavras = ctx.normalizar(filtro.busca).split(' ').filter(Boolean);
  const buscadas = todas.filter((o) => {
    const alvo = ctx.normalizar(`${o.texto_original} ${o.marca ?? ''} ${o.rede} ${o.categoria}`);
    return palavras.every((w) => alvo.includes(w));
  });
  const redes = ['Todas', ...new Set(buscadas.map((o) => o.rede).sort((a, b) => a.localeCompare(b, 'pt-BR')))];
  if (!redes.includes(filtro.rede)) filtro.rede = 'Todas';
  const doFiltroRede = buscadas.filter((o) => filtro.rede === 'Todas' || o.rede === filtro.rede);
  const categorias = ['Todas', ...new Set(doFiltroRede.map((o) => o.categoria).sort((a, b) => a.localeCompare(b, 'pt-BR')))];
  if (!categorias.includes(filtro.categoria)) filtro.categoria = 'Todas';
  let lista = doFiltroRede.filter((o) => filtro.categoria === 'Todas' || o.categoria === filtro.categoria);

  const economia = (o) => (o.pago && o.pb ? (o.pago.valor - o.pb.valor) / o.pago.valor : null);
  const desconto = (o) => (o.preco_normal > o.preco ? (o.preco_normal - o.preco) / o.preco_normal : 0);
  if (filtro.ordem === 'destaques') {
    const peso = (o) => (economia(o) ?? -1) * 10 + (o.comparado?.maisBarato ? 1 : 0) + desconto(o);
    lista = [...lista].sort((a, b) => peso(b) - peso(a));
  } else if (filtro.ordem === 'vence') {
    lista = [...lista].sort((a, b) => (a.validade_fim ?? '9').localeCompare(b.validade_fim ?? '9'));
  } else {
    lista = [...lista].sort((a, b) => ctx.normalizar(a.texto_original).localeCompare(ctx.normalizar(b.texto_original)));
  }
  const compradas = lista.filter((o) => o.pago).length;

  const chips = (nome, valores, atual, rotulo = (v) => v) => `<div class="chips" role="group" aria-label="${nome}">
    ${valores.map((v) => `<button class="chip" data-filtro="${nome}" data-valor="${esc(v)}" aria-pressed="${v === atual}">${rotulo(v)}</button>`).join('')}</div>`;
  const chipRede = (r) => {
    const logo = r !== 'Todas' && logoDaRede(r);
    return logo ? `<img class="logo-chip" referrerpolicy="no-referrer" src="${esc(logo)}" alt="${esc(r)}" data-nome="${esc(r)}">` : esc(r);
  };

  $('#corpo-ofertas').innerHTML = `
    ${chips('rede', redes, filtro.rede, chipRede)}
    ${chips('categoria', categorias, filtro.categoria, (c) => esc(c === 'Todas' ? 'Todas' : `${ICONE_CATEGORIA[c] ?? ''} ${ctx.titulo(c)}`))}
    ${chips('ordem', ['destaques', 'vence', 'nome'], filtro.ordem, (v) => ({ destaques: 'Destaques', vence: 'Vence antes', nome: 'A–Z' }[v]))}
    <p class="aviso">${lista.length} oferta(s)${compradas ? ` · ${compradas} de produtos que vocês compram` : ''}</p>
    ${lista.length ? `<div class="grade-ofertas">${lista.map(cartaoOferta).join('')}</div>`
      : '<div class="cartao"><p class="aviso">Nenhuma oferta encontrada com esses filtros.</p></div>'}`;

  document.querySelectorAll('#corpo-ofertas .chip').forEach((b) => {
    b.onclick = () => { filtro[b.dataset.filtro] = b.dataset.valor; guardarFiltro(); desenhar(); };
  });
  // Logo que não carregar vira o nome da rede
  document.querySelectorAll('#corpo-ofertas img.logo-chip, #corpo-ofertas img.logo-rede').forEach((img) => {
    img.onerror = () => { img.replaceWith(document.createTextNode(img.dataset.nome)); };
  });
  document.querySelectorAll('#corpo-ofertas .ocultar').forEach((b) => {
    b.onclick = () => {
      const id = b.closest('[data-oferta]').dataset.oferta;
      ocultar(id);
      dados.ofertas = dados.ofertas.filter((o) => o.id !== id);
      desenhar();
    };
  });
  document.querySelectorAll('img.recorte').forEach((img) => {
    if (img.complete && img.naturalWidth) recortar(img);
    else {
      img.onload = () => recortar(img);
      img.onerror = () => { img.closest('.foto').classList.add('sem-foto'); img.remove(); };
    }
  });
}

function ligarAcoes() {
  $('#buscar-ofertas').onclick = executarBusca;
  $('#importar-manual').onclick = ctx.telaImportarEncarte;
}

// ---------- Buscar ofertas: tela de carregamento ----------

const FRASES = ['Procurando ofertas…', 'Abrindo os encartes…', 'Lendo os preços…', 'Comparando com o que vocês pagam…', 'Separando as melhores…', 'Quase lá…'];

async function executarBusca() {
  const tela = document.createElement('div');
  tela.className = 'carregamento';
  tela.setAttribute('role', 'status');
  tela.innerHTML = `<div class="carrinho" aria-hidden="true">🛒</div>
    <p class="frase">${FRASES[0]}</p>
    <div class="barra"><span></span></div>
    <p class="aviso">Pode levar alguns minutos. Mantenha o app aberto.</p>`;
  document.body.appendChild(tela);
  document.body.style.overflow = 'hidden';
  let i = 0;
  const giro = setInterval(() => { i = (i + 1) % FRASES.length; tela.querySelector('.frase').textContent = FRASES[i]; }, 3500);
  let trava = null; // mantém a tela acesa enquanto lê
  try { trava = await navigator.wakeLock?.request('screen'); } catch { /* sem suporte */ }
  const barra = tela.querySelector('.barra span');

  let aviso = '';
  try {
    const r = await ctx.buscarOfertas((f) => { barra.style.width = `${Math.round(f * 100)}%`; });
    await carregar();
    aviso = r.novas ? `${r.novas} ofertas novas.` : 'Nenhum encarte novo: as ofertas já estavam atualizadas.';
    if (r.falhas) aviso += ` ${r.falhas} encarte(s) não puderam ser lidos agora; toque de novo mais tarde.`;
  } catch (e) {
    aviso = 'Não foi possível concluir: ' + e.message + ' O que já foi lido ficou salvo; toque de novo para continuar.';
    try { await carregar(); } catch { /* mantém a lista anterior */ }
  } finally {
    clearInterval(giro);
    try { await trava?.release(); } catch { /* ok */ }
    tela.remove();
    document.body.style.overflow = '';
  }
  montar(aviso);
  window.scrollTo(0, 0);
}

const ROTULO_CONDICAO = { cliente_mercado: 'Só cliente cadastrado', ativar_app: 'Ativar no app', leve_pague: 'Leve/pague' };

function cartaoOferta(o) {
  const { esc, brl } = ctx;
  const nome = ctx.titulo(o.texto_original);
  const tamanho = o.conteudo_valor ? `${String(Number(o.conteudo_valor)).replace('.', ',')} ${o.conteudo_unidade}` : '';
  const porUnidade = o.unidades > 1 ? `${o.unidades} un. · ${brl(o.preco / o.unidades)} cada` : '';
  const porBase = o.pb && o.preco_por === 'embalagem' ? `${brl(o.pb.valor)}/${o.pb.base}` : '';
  const sufixo = o.preco_por === 'embalagem' ? '' : `/${o.preco_por}`;
  const logo = logoDaRede(o.rede);
  const temFoto = o.imagem_url && Array.isArray(o.caixa) && o.caixa.length === 4;

  let comparacao = '';
  if (o.pago) {
    const dif = (o.pago.valor - o.pb.valor) / o.pago.valor;
    comparacao = dif > 0.005
      ? `<p class="compara bom">${Math.round(dif * 100)}% abaixo do que vocês pagaram (${brl(o.pago.valor)}/${o.pb.base} em ${ctx.dataBR(o.pago.data)})</p>`
      : `<p class="compara">Vocês já pagaram ${brl(o.pago.valor)}/${o.pb.base} no ${esc(o.pago.rede)}</p>`;
  }

  return `<article class="oferta-card" data-oferta="${o.id}">
    <button class="ocultar" aria-label="Esconder esta oferta" title="Esconder">×</button>
    <div class="foto${temFoto ? '' : ' sem-foto'}" data-icone="${o.icone}">
      ${temFoto ? `<img class="recorte" src="${esc(o.imagem_url)}" data-caixa="${o.caixa.join(',')}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
      ${o.comparado?.maisBarato ? '<span class="etiqueta">Mais barato</span>' : ''}
    </div>
    <div class="info">
      <p class="rede">${logo ? `<img class="logo-rede" referrerpolicy="no-referrer" src="${esc(logo)}" alt="${esc(o.rede)}" data-nome="${esc(o.rede)}">` : esc(o.rede)}</p>
      <p class="nome">${esc(nome)}</p>
      <p class="detalhe">${[o.marca && esc(o.marca), tamanho && esc(tamanho)].filter(Boolean).join(' · ')}</p>
      <p class="preco">${brl(o.preco)}<span>${esc(sufixo)}</span></p>
      ${o.preco_normal > o.preco ? `<p class="detalhe"><s>${brl(o.preco_normal)}</s></p>` : ''}
      ${porUnidade || porBase ? `<p class="detalhe">${[porUnidade, porBase].filter(Boolean).map(esc).join(' · ')}</p>` : ''}
      ${o.condicao_tipo && o.condicao_tipo !== 'nenhuma' ? `<p class="condicao">${esc(o.condicao || ROTULO_CONDICAO[o.condicao_tipo])}</p>` : ''}
      ${comparacao}
      ${o.validade_fim ? `<p class="onde">Válido até ${ctx.dataBR(o.validade_fim)}</p>` : ''}
    </div>
  </article>`;
}

// Mostra só a parte da página do encarte em que está o produto
export function recortar(img) {
  const caixa = img.closest('.foto');
  const [y0, x0, y1, x1] = img.dataset.caixa.split(',').map(Number);
  const W = img.naturalWidth;
  const H = img.naturalHeight;
  const margem = 10; // um pouco de folga em volta (em milésimos)
  const bx = Math.max(0, x0 - margem) / 1000 * W;
  const by = Math.max(0, y0 - margem) / 1000 * H;
  const bw = (Math.min(1000, x1 + margem) / 1000 * W) - bx;
  const bh = (Math.min(1000, y1 + margem) / 1000 * H) - by;
  const cw = caixa.clientWidth;
  const ch = caixa.clientHeight;
  const s = Math.min(cw / bw, ch / bh);
  img.style.width = `${W * s}px`;
  img.style.height = `${H * s}px`;
  img.style.left = `${(cw - bw * s) / 2 - bx * s}px`;
  img.style.top = `${(ch - bh * s) / 2 - by * s}px`;
  img.style.clipPath = `inset(${by * s}px ${(W - bx - bw) * s}px ${(H - by - bh) * s}px ${bx * s}px)`;
  img.classList.add('pronta');
}
