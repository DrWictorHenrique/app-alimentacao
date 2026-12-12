// Aba Lista: lista de compras da casa, com as ofertas válidas de cada item.

import { ofertasAtuais, logoDaRede, recortar, pesquisarOfertas, categoriaPorTexto, ICONE_CATEGORIA } from './ofertas.js?v=11';

let ctx;
export function configurarLista(c) { ctx = c; }

const $ = (sel) => document.querySelector(sel);
let itens = [];
let ofertas = [];
let abertos = new Set(); // itens com as ofertas expandidas (começam recolhidas)
let modo = (() => { try { return localStorage.getItem('lista-modo') ?? 'planejar'; } catch { return 'planejar'; } })();
let canal = null; // atualização ao vivo entre os dois celulares
const guardarModo = () => { try { localStorage.setItem('lista-modo', modo); } catch { /* sem armazenamento */ } };

// Tipos de carne e palavras amplas. A chave é o que se digita (sem "de/da/do" e sem plural):
// "carne" = só bovina; "frango"; "porco" ou "carne de porco"; "peixe"; "linguiça".
const BOVINA = ['bovin', 'boi', 'picanha', 'alcatra', 'patinho', 'acem', 'contra file', 'contrafile', 'file mignon', 'maminha',
  'fraldinha', 'cupim', 'musculo', 'coxao', 'carne moida', 'ancho', 'chorizo', 'peixinho', 'paleta bovina', 'cupim', 'lagarto',
  'costela bovina', 'costela de boi', 'chuleta', 'entrecot', 'ponta de agulha', 'capa de file', 'carne de sol', 'carne seca', 'charque'];
const FRANGO = ['frango', 'galinha', 'sobrecoxa', 'coxa', 'coxinha da asa', 'asa', 'peito', 'file de peito', 'filezinho', 'coracao de frango', 'moela', 'meio da asa', 'drumet'];
const PORCO = ['suin', 'porco', 'lombo', 'pernil', 'bisteca', 'costelinha', 'panceta', 'barriga', 'copa lombo', 'paleta suina', 'pancetta', 'torresmo', 'joelho'];
const PEIXE = ['peixe', 'tilapia', 'salmao', 'merluza', 'pescada', 'sardinha', 'atum', 'bacalhau', 'cacao', 'saint peter', 'polaca', 'camarao'];
const NAO_BOVINA = ['frango', 'galinha', 'suin', 'porco', 'peixe', 'linguica', 'salsicha', 'hamburguer de frango', 'tilapia', 'salmao', 'peru', 'chester'];
const tipo = (termos, excluir = []) => ({ termos, excluir });
const AMPLAS = {
  carne: tipo(BOVINA, NAO_BOVINA), 'carne bovina': tipo(BOVINA, NAO_BOVINA), 'carne boi': tipo(BOVINA, NAO_BOVINA),
  boi: tipo(BOVINA, NAO_BOVINA), bovina: tipo(BOVINA, NAO_BOVINA), bovino: tipo(BOVINA, NAO_BOVINA),
  frango: tipo(FRANGO, ['linguica', 'salsicha', 'empanado de peixe']), 'carne frango': tipo(FRANGO, ['linguica', 'salsicha']), galinha: tipo(FRANGO),
  porco: tipo(PORCO, ['linguica', 'salsicha']), 'carne porco': tipo(PORCO, ['linguica', 'salsicha']), suino: tipo(PORCO, ['linguica', 'salsicha']),
  'carne suina': tipo(PORCO, ['linguica', 'salsicha']), suina: tipo(PORCO, ['linguica', 'salsicha']),
  peixe: tipo(PEIXE), 'carne peixe': tipo(PEIXE), pescado: tipo(PEIXE),
  linguica: tipo(['linguica']), salsicha: tipo(['salsicha']),
  fruta: { categoria: 'hortifruti' }, verdura: { categoria: 'hortifruti' }, legume: { categoria: 'hortifruti' }, hortifruti: { categoria: 'hortifruti' },
  bebida: { categoria: 'bebidas' }, frio: { categoria: 'frios e laticínios' }, laticinio: { categoria: 'frios e laticínios' },
  limpeza: { categoria: 'limpeza' }, higiene: { categoria: 'higiene' }, congelado: { categoria: 'congelados' },
  refri: tipo(['refrigerante']), refrigerante: tipo(['refrigerante']),
};

// Seções na ordem de um mercado
const SECOES = [
  ['hortifruti', 'Hortifrúti'], ['padaria', 'Padaria'], ['carnes', 'Açougue'], ['frios e laticínios', 'Frios e laticínios'],
  ['mercearia', 'Mercearia'], ['congelados', 'Congelados'], ['bebidas', 'Bebidas'], ['bebidas alcoólicas', 'Cervejas e vinhos'],
  ['higiene', 'Higiene'], ['limpeza', 'Limpeza'], ['utilidades', 'Utilidades'], ['outros', 'Outros'],
];
const ACOUGUE = ['carne', 'carnes', 'boi', 'bovina', 'bovino', 'frango', 'galinha', 'porco', 'suino', 'suina', 'peixe', 'pescado', 'linguica', 'salsicha'];

// "2 kg carne" -> { qtd: '2 kg', nome: 'carne' }
const UNIDADES = 'kg|g|gr|l|lt|ml|un|und|unid|pct|pacote|pacotes|cx|caixa|caixas|dz|duzia|lata|latas|garrafa|garrafas|pc|bandeja|bandejas|maco|macos|rolo|rolos|fardo|fardos';
export function separarQuantidade(texto) {
  const m = String(texto).trim().match(new RegExp(`^(\\d+(?:[.,]\\d+)?|meio|meia)\\s*(${UNIDADES})?\\.?\\s+(?:de\\s+)?(.+)$`, 'i'));
  if (!m) return { qtd: null, nome: texto };
  return { qtd: `${m[1]}${m[2] ? ' ' + m[2].toLowerCase() : ''}`, nome: m[3] };
}

// Seção do item: a escolhida por vocês; senão pelo nome; senão pela oferta encontrada
function secaoDoItem(item, ofertasItem) {
  if (item.secao) return item.secao;
  const { nome } = separarQuantidade(item.texto);
  const n = ctx.normalizar(nome);
  if (ACOUGUE.some((w) => n === w || n.startsWith(w + ' ') || n.startsWith('carne '))) return 'carnes';
  const produto = ctx.estado.produtos?.find((p) => ctx.normalizar(p.nome_canonico) === n);
  return categoriaPorTexto(nome) ?? produto?.categoria ?? ofertasItem?.[0]?.categoria ?? 'outros';
}

async function mudarSecao(id, secao) {
  const item = itens.find((i) => i.id === id);
  const antes = item.secao;
  item.secao = secao;
  desenhar();
  const r = await ctx.sb.from('lista_item').update({ secao }).eq('id', id);
  if (r.error) { item.secao = antes; desenhar(); avisar('Não foi possível mudar a seção.'); }
}

const singular = (w) => (w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w);

// Ofertas que combinam com o texto do item, as melhores primeiro
export function ofertasDoItem(texto, base = ofertas) {
  const palavras = ctx.normalizar(separarQuantidade(texto).nome).split(' ').filter((w) => w.length > 1 && !['de', 'da', 'do', 'kg', 'un', 'pct'].includes(w) && !/^\d/.test(w));
  if (!palavras.length) return [];
  const frase = palavras.map(singular).join(' ');
  const ampla = AMPLAS[frase] ?? AMPLAS[palavras.join(' ')];
  const achadas = base.filter((o) => {
    const alvo = ctx.normalizar(`${o.texto_original} ${o.marca ?? ''}`);
    if (ampla) {
      if (ampla.categoria) return o.categoria === ampla.categoria;
      if (ampla.excluir?.some((t) => alvo.includes(t))) return false;
      // Carnes: só ofertas de carne (evita "molho de picanha", "tempero para frango")
      if (ampla.excluir && o.categoria && !['carnes', 'congelados', 'frios e laticínios'].includes(o.categoria)) return false;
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
  const r = await ctx.sb.from('lista_item').select('id, texto, comprado, criado_em, secao').order('criado_em', { ascending: true });
  if (r.error) throw r.error;
  itens = r.data;
}

async function adicionar(texto) {
  const t = texto.trim().replace(/\s+/g, ' ').slice(0, 120);
  if (!t) return;
  const novo = { id: crypto.randomUUID(), texto: t, comprado: false, criado_em: new Date().toISOString(), secao: null };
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
    if (!canal) {
      canal = ctx.sb.channel('lista-da-casa')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'lista_item' }, async () => {
          if (!$('#corpo-lista')) return; // outra aba aberta: atualiza ao voltar
          await carregarItens();
          desenhar();
        })
        .subscribe();
    }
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
    // Checklist por seção do mercado; comprados descem para o fim de cada seção
    const grupos = new Map(SECOES.map(([k]) => [k, []]));
    for (const i of [...pendentes, ...comprados]) {
      const k = secaoDoItem(i, porItem.get(i.id));
      (grupos.get(k) ?? grupos.get('outros')).push(i);
    }
    const opcoes = (atual) => SECOES.map(([k, rot]) => `<option value="${k}" ${k === atual ? 'selected' : ''}>${ICONE_CATEGORIA[k] ?? ''} ${rot}</option>`).join('');
    corpo.innerHTML = `${[...grupos.entries()].filter(([, l]) => l.length).map(([k, lista]) => {
      const rotulo = SECOES.find(([c]) => c === k)[1];
      const faltam = lista.filter((i) => !i.comprado).length;
      return `<section class="cartao checklist">
        <h2 class="secao-titulo"><span>${ICONE_CATEGORIA[k] ?? '🛒'} ${rotulo}</span><span class="conta">${faltam ? `${faltam} faltando` : 'ok ✓'}</span></h2>
        ${lista.map((i) => {
          const melhor = !i.comprado && porItem.get(i.id)?.[0];
          const { qtd, nome } = separarQuantidade(i.texto);
          return `<div class="item-check${i.comprado ? ' feito' : ''}" data-id="${i.id}">
            <button class="check${i.comprado ? ' marcado' : ''}" data-acao="marcar" aria-label="${i.comprado ? 'Desmarcar' : 'Marcar'} ${esc(i.texto)}">${i.comprado ? '✓' : ''}</button>
            <button class="texto-item" data-acao="marcar">
              <span class="nome">${qtd ? `<span class="qtd">${esc(qtd)}</span> ` : ''}${esc(ctx.titulo(nome))}</span>
              ${melhor ? `<span class="resumo">Oferta: ${esc(melhor.rede)} · ${brl(melhor.preco)}${melhor.preco_por === 'embalagem' ? '' : '/' + esc(melhor.preco_por)}</span>` : ''}
            </button>
            <label class="mudar-secao" title="Mudar de seção"><span aria-hidden="true">⇅</span>
              <select data-secao aria-label="Seção de ${esc(i.texto)}">${opcoes(k)}</select></label>
          </div>`;
        }).join('')}
      </section>`;
    }).join('')}
    ${comprados.length ? `<p class="aviso progresso-lista">${comprados.length} de ${itens.length} no carrinho</p><button class="link discreto" id="limpar">Limpar itens comprados</button>` : ''}`;
    ligarBotoes(corpo);
    corpo.querySelectorAll('select[data-secao]').forEach((sel) => {
      sel.onchange = () => mudarSecao(sel.closest('[data-id]').dataset.id, sel.value);
    });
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
              <span class="nome">${(() => { const { qtd, nome } = separarQuantidade(i.texto); return `${qtd ? `<span class="qtd">${esc(qtd)}</span> ` : ''}${esc(ctx.titulo(nome))}`; })()}</span>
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
