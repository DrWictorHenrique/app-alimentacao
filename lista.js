// Aba Lista: lista de compras da casa, com as ofertas válidas de cada item.

import { ofertasAtuais, logoDaRede, recortar, pesquisarOfertas } from './ofertas.js?v=8';

let ctx;
export function configurarLista(c) { ctx = c; }

const $ = (sel) => document.querySelector(sel);
let itens = [];
let ofertas = [];
let abertos = new Set(); // itens com as ofertas expandidas (começam recolhidas)
let modo = (() => { try { return localStorage.getItem('lista-modo') ?? 'planejar'; } catch { return 'planejar'; } })();
const guardarModo = () => { try { localStorage.setItem('lista-modo', modo); } catch { /* sem armazenamento */ } };

// Palavras amplas: "carne" pega toda a categoria (boi, frango, porco, peixe…)
const AMPLAS = {
  carne: { categoria: 'carnes' }, carnes: { categoria: 'carnes' }, acougue: { categoria: 'carnes' },
  fruta: { categoria: 'hortifruti' }, verdura: { categoria: 'hortifruti' }, legume: { categoria: 'hortifruti' }, hortifruti: { categoria: 'hortifruti' },
  bebida: { categoria: 'bebidas' }, frios: { categoria: 'frios e laticínios' }, laticinio: { categoria: 'frios e laticínios' },
  limpeza: { categoria: 'limpeza' }, higiene: { categoria: 'higiene' }, congelado: { categoria: 'congelados' },
  boi: { termos: ['bovin', 'picanha', 'alcatra', 'patinho', 'acem', 'costela', 'contra file', 'file mignon', 'maminha', 'fraldinha', 'cupim', 'musculo', 'coxao', 'carne moida', 'ancho', 'chorizo', 'peixinho'] },
  bovina: { termos: ['bovin', 'picanha', 'alcatra', 'patinho', 'acem', 'costela', 'contra file', 'file mignon', 'maminha', 'fraldinha', 'cupim', 'musculo', 'coxao', 'carne moida', 'ancho', 'chorizo', 'peixinho'] },
  frango: { termos: ['frango', 'peito', 'coxa', 'sobrecoxa', 'asa', 'coracao de frango', 'filezinho'] },
  porco: { termos: ['suin', 'porco', 'lombo', 'pernil', 'bisteca', 'costelinha', 'panceta', 'barriga'] },
  suino: { termos: ['suin', 'porco', 'lombo', 'pernil', 'bisteca', 'costelinha', 'panceta', 'barriga'] },
  peixe: { termos: ['peixe', 'tilapia', 'salmao', 'merluza', 'pescada', 'sardinha', 'atum', 'bacalhau', 'cacao', 'file de'] },
  refri: { termos: ['refrigerante'] }, refrigerante: { termos: ['refrigerante'] },
};

const singular = (w) => (w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w);

// Ofertas que combinam com o texto do item, as melhores primeiro
function ofertasDoItem(texto) {
  const palavras = ctx.normalizar(texto).split(' ').filter((w) => w.length > 1 && !['de', 'da', 'do', 'kg', 'un', 'pct'].includes(w) && !/^\d/.test(w));
  if (!palavras.length) return [];
  const ampla = palavras.map((w) => AMPLAS[w] ?? AMPLAS[singular(w)]).find(Boolean);
  const achadas = ofertas.filter((o) => {
    const alvo = ctx.normalizar(`${o.texto_original} ${o.marca ?? ''}`);
    if (ampla && palavras.length === 1) {
      if (ampla.categoria) return o.categoria === ampla.categoria;
      return ampla.termos.some((t) => alvo.includes(t));
    }
    // O item tem de ser o próprio produto (começo do nome) ou a marca: "cebola" não pega "pão de alho com cebola"
    const nome = ctx.normalizar(o.texto_original);
    const marca = ctx.normalizar(o.marca);
    const [primeira, ...resto] = palavras.map(singular);
    const principal = nome.startsWith(primeira) || (marca && marca.includes(primeira));
    return principal && resto.every((w) => alvo.includes(w));
  });
  const nota = (o) => (o.pago && o.pb ? (o.pago.valor - o.pb.valor) / o.pago.valor : 0) * 3
    + (o.comparado?.maisBarato ? 0.3 : 0)
    + (o.preco_normal > o.preco ? (o.preco_normal - o.preco) / o.preco_normal : 0);
  return achadas.sort((a, b) => nota(b) - nota(a) || (a.pb?.valor ?? a.preco) - (b.pb?.valor ?? b.preco));
}

// ---------- dados ----------

async function carregarItens() {
  const r = await ctx.sb.from('lista_item').select('id, texto, comprado, criado_em').order('criado_em', { ascending: true });
  if (r.error) throw r.error;
  itens = r.data;
}

async function adicionar(texto) {
  const t = texto.trim().replace(/\s+/g, ' ').slice(0, 120);
  if (!t) return;
  const novo = { id: crypto.randomUUID(), texto: ctx.titulo(t), comprado: false, criado_em: new Date().toISOString() };
  itens.push(novo);
  desenhar();
  const r = await ctx.sb.from('lista_item').insert({ ...novo, casa_id: ctx.estado.casaId });
  if (r.error) { itens = itens.filter((i) => i.id !== novo.id); desenhar(); avisar('Não foi possível salvar o item.'); }
}

async function marcar(id) {
  const item = itens.find((i) => i.id === id);
  item.comprado = !item.comprado;
  if (item.comprado) abertos.delete(id);
  desenhar();
  const r = await ctx.sb.from('lista_item').update({ comprado: item.comprado, comprado_em: item.comprado ? new Date().toISOString() : null }).eq('id', id);
  if (r.error) { item.comprado = !item.comprado; desenhar(); avisar('Sem conexão: tente de novo.'); }
}

async function remover(id) {
  const antes = itens;
  itens = itens.filter((i) => i.id !== id);
  desenhar();
  const r = await ctx.sb.from('lista_item').delete().eq('id', id);
  if (r.error) { itens = antes; desenhar(); avisar('Não foi possível remover.'); }
}

async function limparComprados() {
  const ids = itens.filter((i) => i.comprado).map((i) => i.id);
  if (!ids.length) return;
  const antes = itens;
  itens = itens.filter((i) => !i.comprado);
  desenhar();
  const r = await ctx.sb.from('lista_item').delete().in('id', ids);
  if (r.error) { itens = antes; desenhar(); avisar('Não foi possível limpar.'); }
}

function avisar(msg) {
  const e = $('#aviso-lista');
  if (!e) return;
  e.textContent = msg;
  e.hidden = false;
  setTimeout(() => { e.hidden = true; }, 4000);
}

// ---------- tela ----------

export async function telaLista() {
  const { topo, ligarSair } = ctx;
  $('#conteudo').innerHTML = `${topo('Lista da casa', 'Lista de compras')}
    <form class="adicionar" id="form-lista" autocomplete="off">
      <input name="item" id="novo-item" placeholder="Adicionar: carne, cerveja, café…" aria-label="Novo item" enterkeyhint="done" maxlength="120">
      <button class="botao" type="submit" aria-label="Adicionar">+</button>
    </form>
    <div class="segmentos" role="tablist">
      <button role="tab" data-modo="planejar">Planejar</button>
      <button role="tab" data-modo="mercado">No mercado</button>
    </div>
    <p class="erro" id="aviso-lista" hidden></p>
    <div id="corpo-lista"><div class="cartao"><p class="aviso">Carregando…</p></div></div>`;
  ligarSair();
  document.querySelectorAll('.segmentos button').forEach((b) => {
    b.onclick = () => { modo = b.dataset.modo; guardarModo(); desenhar(); };
  });
  $('#form-lista').onsubmit = (ev) => {
    ev.preventDefault();
    const campo = $('#novo-item');
    adicionar(campo.value);
    campo.value = '';
    campo.focus();
  };
  try {
    await Promise.all([carregarItens(), ofertasAtuais().then((o) => { ofertas = o; }).catch(() => { ofertas = []; })]);
    desenhar();
  } catch (e) {
    $('#corpo-lista').innerHTML = `<div class="cartao"><p class="erro">${ctx.esc(e.message)}</p></div>`;
  }
}

function desenhar() {
  const { esc, brl } = ctx;
  const corpo = $('#corpo-lista');
  if (!corpo) return;
  document.querySelectorAll('.segmentos button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.modo === modo)));
  const pendentes = itens.filter((i) => !i.comprado);
  const comprados = itens.filter((i) => i.comprado);
  const porItem = new Map(pendentes.map((i) => [i.id, ofertasDoItem(i.texto)]));

  // Onde vale ir: para cada rede, quantos itens da lista têm oferta lá e em quantos ela tem a melhor oferta
  const redes = new Map();
  for (const [id, lista] of porItem) {
    if (!lista.length) continue;
    const melhorRede = lista[0].rede;
    for (const rede of new Set(lista.map((o) => o.rede))) {
      const r = redes.get(rede) ?? { rede, itens: [], melhores: [] };
      r.itens.push(id);
      if (rede === melhorRede) r.melhores.push(id);
      redes.set(rede, r);
    }
  }
  const ranking = [...redes.values()].sort((a, b) =>
    (b.itens.length * 2 + b.melhores.length) - (a.itens.length * 2 + a.melhores.length));
  const marcaRede = (rede, cls = 'logo-mini') => {
    const logo = logoDaRede(rede);
    return logo ? `<img class="${cls}" referrerpolicy="no-referrer" src="${esc(logo)}" alt="${esc(rede)}" data-nome="${esc(rede)}">` : `<span class="nome-rede">${esc(rede)}</span>`;
  };
  const nomeItem = (id) => itens.find((i) => i.id === id)?.texto ?? '';
  const juntar = (lista) => (lista.length > 1 ? `${lista.slice(0, -1).join(', ')} e ${lista.at(-1)}` : lista[0] ?? '');

  let recomendacao = '';
  if (ranking.length) {
    const top = ranking[0];
    const semOferta = pendentes.filter((i) => !porItem.get(i.id).length).length;
    // Itens em que outra rede tem a melhor oferta e que o mercado escolhido não cobre
    const segundo = ranking.slice(1).map((r) => ({ ...r, extras: r.itens.filter((id) => !top.itens.includes(id)) }))
      .sort((a, b) => b.extras.length - a.extras.length)[0];
    const lojas = ctx.estado.mercados.filter((m) => m.rede === top.rede).map((m) => m.unidade).filter((u) => u && u !== '—');
    recomendacao = `<section class="cartao recomendacao">
      <p class="rotulo">Melhor mercado para hoje</p>
      <div class="vencedor">${marcaRede(top.rede, 'logo-grande')}<span class="nome-vencedor">${esc(top.rede)}</span></div>
      <p class="motivo">Tem oferta de <b>${top.itens.length} de ${pendentes.length}</b> ${pendentes.length === 1 ? 'item' : 'itens'} da lista${top.melhores.length ? ` e a melhor oferta em ${top.melhores.length}` : ''}: ${esc(juntar(top.itens.map(nomeItem)))}.</p>
      ${lojas.length ? `<p class="aviso">Lojas cadastradas: ${esc(lojas.join(', '))}</p>` : ''}
      ${segundo?.extras.length >= 2 ? `<p class="aviso">Se der para passar em outro: ${esc(segundo.rede)} tem oferta de mais ${segundo.extras.length} itens (${esc(juntar(segundo.extras.map(nomeItem)))}).</p>` : ''}
      ${semOferta ? `<p class="aviso">${semOferta} ${semOferta === 1 ? 'item não tem' : 'itens não têm'} oferta hoje: compre onde for mais prático.</p>` : ''}
      ${ranking.length > 1 ? `<div class="ranking">${ranking.map((r, n) => `<div class="rede-rank${n === 0 ? ' primeiro' : ''}">${marcaRede(r.rede)}<span>${r.itens.length} ${r.itens.length === 1 ? 'item' : 'itens'}</span></div>`).join('')}</div>` : ''}
    </section>`;
  } else if (pendentes.length && ofertas.length) {
    recomendacao = '<section class="cartao"><p class="aviso">Nenhum item da lista está em oferta hoje: vá ao mercado mais prático.</p></section>';
  }

  if (!itens.length) {
    corpo.innerHTML = `<div class="cartao em-breve"><p class="aviso">Lista vazia. Digite um item acima; se houver oferta dele nos encartes, ela aparece logo abaixo.${ofertas.length ? '' : ' Para ver ofertas, toque em "Buscar ofertas" na aba Ofertas.'}</p></div>`;
    return;
  }

  if (modo === 'mercado') {
    // Só o checklist: itens grandes, a melhor oferta numa linha
    corpo.innerHTML = `<section class="cartao checklist">
      ${[...pendentes, ...comprados].map((i) => {
        const melhor = !i.comprado && porItem.get(i.id)?.[0];
        return `<div class="item-check${i.comprado ? ' feito' : ''}" data-id="${i.id}">
          <button class="check${i.comprado ? ' marcado' : ''}" data-acao="marcar" aria-label="${i.comprado ? 'Desmarcar' : 'Marcar'} ${esc(i.texto)}">${i.comprado ? '✓' : ''}</button>
          <button class="texto-item" data-acao="marcar">
            <span class="nome">${esc(i.texto)}</span>
            ${melhor ? `<span class="resumo">Oferta: ${esc(melhor.rede)} · ${brl(melhor.preco)}${melhor.preco_por === 'embalagem' ? '' : '/' + esc(melhor.preco_por)}</span>` : ''}
          </button>
        </div>`;
      }).join('')}
      ${comprados.length ? `<p class="aviso progresso-lista">${comprados.length} de ${itens.length} no carrinho</p>` : ''}
    </section>
    ${comprados.length ? '<button class="link discreto" id="limpar">Limpar itens comprados</button>' : ''}`;
    ligarBotoes(corpo);
    return;
  }

  const algumAberto = pendentes.some((i) => abertos.has(i.id));
  corpo.innerHTML = `
    ${recomendacao}
    ${pendentes.some((i) => porItem.get(i.id).length) ? `<button class="link alternar" id="alternar">${algumAberto ? 'Recolher todas as ofertas' : 'Mostrar todas as ofertas'}</button>` : ''}
    <section class="cartao itens-lista">
      ${pendentes.length ? pendentes.map((i) => {
        const lista = porItem.get(i.id);
        const redesItem = [...new Set(lista.map((o) => o.rede))];
        const melhor = lista[0];
        const resumo = lista.length
          ? `${lista.length} oferta${lista.length > 1 ? 's' : ''} · a partir de ${brl(Math.min(...lista.map((o) => o.preco)))}`
          : 'Sem oferta nos encartes de hoje';
        const aberto = abertos.has(i.id) && lista.length;
        return `<div class="item-lista${lista.length ? ' com-oferta' : ''}" data-id="${i.id}">
          <div class="linha-item">
            <button class="check" data-acao="marcar" aria-label="Marcar ${esc(i.texto)} como comprado"></button>
            <button class="texto-item" data-acao="abrir" ${lista.length ? `aria-expanded="${!!aberto}"` : 'disabled'}>
              <span class="nome">${esc(i.texto)}</span>
              <span class="resumo">${resumo}${lista.length ? (aberto ? ' ▴' : ' ▾') : ''}</span>
              ${redesItem.length ? `<span class="redes-item">${redesItem.slice(0, 4).map((r) => marcaRede(r, 'logo-micro')).join('')}</span>` : ''}
            </button>
            <button class="remover" data-acao="remover" aria-label="Remover ${esc(i.texto)}">×</button>
          </div>
          ${aberto ? `<div class="carrossel">${lista.slice(0, 12).map((o) => miniCartao(o, marcaRede)).join('')}
            ${lista.length > 12 || melhor ? `<button class="mini ver-mais" data-acao="ver" data-texto="${esc(i.texto)}">Ver ${lista.length > 12 ? `as ${lista.length}` : 'na aba'} Ofertas →</button>` : ''}</div>` : ''}
        </div>`;
      }).join('') : '<p class="aviso">Tudo comprado! 🎉</p>'}
    </section>
    ${comprados.length ? `<section class="cartao comprados">
      <div class="titulo-comprados"><h2>No carrinho (${comprados.length})</h2><button class="link" id="limpar">Limpar</button></div>
      ${comprados.map((i) => `<div class="item-lista feito" data-id="${i.id}"><div class="linha-item">
        <button class="check marcado" data-acao="marcar" aria-label="Desmarcar ${esc(i.texto)}">✓</button>
        <span class="texto-item"><span class="nome">${esc(i.texto)}</span></span>
        <button class="remover" data-acao="remover" aria-label="Remover ${esc(i.texto)}">×</button></div></div>`).join('')}
    </section>` : ''}`;

  ligarBotoes(corpo);
  $('#alternar')?.addEventListener('click', () => {
    if (algumAberto) abertos.clear();
    else pendentes.forEach((i) => { if (porItem.get(i.id).length) abertos.add(i.id); });
    desenhar();
  });
  corpo.querySelectorAll('img.recorte').forEach((img) => {
    if (img.complete && img.naturalWidth) recortar(img);
    else {
      img.onload = () => recortar(img);
      img.onerror = () => { img.closest('.foto').classList.add('sem-foto'); img.remove(); };
    }
  });
}

function ligarBotoes(corpo) {
  corpo.querySelectorAll('[data-acao]').forEach((b) => {
    const id = b.closest('[data-id]')?.dataset.id;
    b.onclick = () => {
      const acao = b.dataset.acao;
      if (acao === 'marcar') marcar(id);
      else if (acao === 'remover') remover(id);
      else if (acao === 'abrir') { abertos.has(id) ? abertos.delete(id) : abertos.add(id); desenhar(); }
      else if (acao === 'ver') { pesquisarOfertas(b.dataset.texto); ctx.irParaOfertas(); }
    };
  });
  $('#limpar')?.addEventListener('click', limparComprados);
  corpo.querySelectorAll('img.logo-mini, img.logo-micro, img.logo-grande').forEach((img) => {
    img.onerror = () => { const s = document.createElement('span'); s.className = 'nome-rede'; s.textContent = img.dataset.nome; img.replaceWith(s); };
  });
}

function miniCartao(o, marcaRede) {
  const { esc, brl } = ctx;
  const temFoto = o.imagem_url && Array.isArray(o.caixa) && o.caixa.length === 4;
  const sufixo = o.preco_por === 'embalagem' ? '' : `/${o.preco_por}`;
  const tamanho = o.conteudo_valor ? `${String(Number(o.conteudo_valor)).replace('.', ',')} ${o.conteudo_unidade}` : '';
  const economia = o.pago && o.pb && o.pago.valor > o.pb.valor ? Math.round((o.pago.valor - o.pb.valor) / o.pago.valor * 100) : 0;
  return `<article class="mini">
    <div class="foto${temFoto ? '' : ' sem-foto'}" data-icone="${o.icone}">
      ${temFoto ? `<img class="recorte" src="${esc(o.imagem_url)}" data-caixa="${o.caixa.join(',')}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
      ${economia >= 1 ? `<span class="etiqueta">-${economia}%</span>` : o.comparado?.maisBarato ? '<span class="etiqueta">Mais barato</span>' : ''}
    </div>
    <div class="info">
      ${marcaRede(o.rede)}
      <p class="nome">${esc(ctx.titulo(o.texto_original))}</p>
      <p class="detalhe">${[o.marca && esc(o.marca), tamanho && esc(tamanho)].filter(Boolean).join(' · ')}</p>
      <p class="preco">${brl(o.preco)}<span>${esc(sufixo)}</span></p>
      ${o.condicao_tipo && o.condicao_tipo !== 'nenhuma' ? '<p class="condicao">Com condição</p>' : ''}
      ${o.validade_fim ? `<p class="detalhe">até ${ctx.dataBR(o.validade_fim)}</p>` : ''}
    </div>
  </article>`;
}
