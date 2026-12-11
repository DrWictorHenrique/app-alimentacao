import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { configurarImportacao, telaLerNota, telaImportarEncarte } from './importar.js';

const sb = createClient(SUPABASE_URL, SUPABASE_KEY);

const estado = {
  sessao: null,
  casaId: null,
  mercados: [],
  produtos: [],
  aba: 'precos',
};

// ---------- utilidades ----------

const app = document.getElementById('app');
const $ = (sel) => app.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = (n) => Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const numero = (txt) => {
  let s = String(txt).trim();
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); // 1.234,56 -> 1234.56
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : NaN;
};
const hoje = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
const dataBR = (iso) => iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) : '';
const normalizar = (s) => s.trim().toLowerCase();
const acharProduto = (nome) => estado.produtos.find((p) => normalizar(p.nome_canonico) === normalizar(nome));
const nomeMercado = (id) => estado.mercados.find((m) => m.id === id)?.rede ?? 'Mercado';

// Converte a quantidade digitada para a unidade base do produto
const FATOR = { g: ['kg', 0.001], kg: ['kg', 1], ml: ['L', 0.001], L: ['L', 1], un: ['un', 1] };
function converter(qtd, unidade, base) {
  const [baseDaUnidade, fator] = FATOR[unidade];
  if (baseDaUnidade !== base) return NaN;
  return qtd * fator;
}

// ---------- início e login ----------

sb.auth.onAuthStateChange((evento, sessao) => {
  if (evento === 'TOKEN_REFRESHED') return;
  estado.sessao = sessao;
  setTimeout(iniciar, 0);
});

async function iniciar() {
  if (!estado.sessao) return telaLogin();
  try {
    await carregarBase();
    telaPrincipal();
  } catch (e) {
    app.innerHTML = `<main><div class="cartao"><p class="erro">${esc(e.message)}</p>
      <button class="botao secundario" id="sair">Sair</button></div></main>`;
    $('#sair').onclick = () => sb.auth.signOut();
  }
}

async function carregarBase() {
  const membro = await sb.from('membro').select('casa_id').limit(1).maybeSingle();
  if (membro.error) throw membro.error;
  if (!membro.data) throw new Error('Este usuário ainda não faz parte de nenhuma casa.');
  estado.casaId = membro.data.casa_id;
  await Promise.all([carregarMercados(), carregarProdutos()]);
}

async function carregarMercados() {
  const r = await sb.from('mercado').select('id, rede, unidade, cnpj, endereco').eq('ativo', true).order('rede');
  if (r.error) throw r.error;
  estado.mercados = r.data;
}

async function carregarProdutos() {
  const r = await sb.from('produto').select('id, nome_canonico, unidade_base, categoria').order('nome_canonico');
  if (r.error) throw r.error;
  estado.produtos = r.data;
}

function telaLogin() {
  app.innerHTML = `
    <main>
      <div class="topo"><div><p>App de Alimentação</p><h1>Entrar</h1></div></div>
      <form class="cartao" id="login">
        <label>E-mail<input type="email" name="email" autocomplete="username" required></label>
        <label>Senha<input type="password" name="senha" autocomplete="current-password" required></label>
        <p class="erro" id="erro" hidden></p>
        <button class="botao" type="submit">Entrar</button>
      </form>
    </main>`;
  $('#login').onsubmit = async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    f.querySelector('button').disabled = true;
    const { error } = await sb.auth.signInWithPassword({ email: f.email.value.trim(), password: f.senha.value });
    if (error) {
      $('#erro').textContent = 'E-mail ou senha incorretos.';
      $('#erro').hidden = false;
      f.querySelector('button').disabled = false;
    }
  };
}

// ---------- estrutura com abas ----------

const ICONES = {
  cardapio: '<path d="M4 11h16v2a7 7 0 0 1-7 7h-2a7 7 0 0 1-7-7z"/><path d="M9 7c0-2 2-2 2-4M14 7c0-2 2-2 2-4"/>',
  despensa: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M4 9h16M4 15h16"/>',
  lista: '<path d="M10 6h10M10 12h10M10 18h10"/><path d="M4 6l1.5 1.5L8 5M4 12l1.5 1.5L8 11M4 18l1.5 1.5L8 17"/>',
  precos: '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.5"/>',
  consulta: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
};
const ABAS = [
  ['cardapio', 'Cardápio'], ['despensa', 'Despensa'], ['lista', 'Lista'], ['precos', 'Preços'], ['consulta', 'Consulta'],
];

function telaPrincipal() {
  const nav = ABAS.map(([id, rotulo]) => `
    <button data-aba="${id}" ${estado.aba === id ? 'aria-current="page"' : ''}>
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONES[id]}</svg>${rotulo}
    </button>`).join('');
  app.innerHTML = `<main id="conteudo"></main><nav class="abas" aria-label="Navegação principal">${nav}</nav>`;
  app.querySelectorAll('nav.abas button').forEach((b) => {
    b.onclick = () => { estado.aba = b.dataset.aba; telaPrincipal(); };
  });
  const telas = { cardapio: telaEmBreve, despensa: telaEmBreve, lista: telaEmBreve, precos: telaPrecos, consulta: telaConsulta };
  telas[estado.aba]();
}

function topo(subtitulo, titulo) {
  return `<div class="topo"><div><p>${esc(subtitulo)}</p><h1>${esc(titulo)}</h1></div>
    <button class="link" id="sair">Sair</button></div>`;
}
function ligarSair() { $('#sair').onclick = () => sb.auth.signOut(); }

function telaEmBreve() {
  const textos = {
    cardapio: ['Cardápio', 'Chega na fase 3, junto com a lista de compras.'],
    despensa: ['Despensa', 'Chega na fase 4: inventário por foto e baixas automáticas.'],
    lista: ['Lista de compras', 'Chega na fase 3, gerada a partir do cardápio.'],
  };
  const [titulo, texto] = textos[estado.aba];
  $('#conteudo').innerHTML = `${topo('Em construção', titulo)}
    <div class="cartao em-breve"><p class="aviso">${esc(texto)}</p></div>`;
  ligarSair();
}

// ---------- aba Preços: registrar preço pago ----------

async function telaPrecos() {
  const opcoesProdutos = estado.produtos.map((p) => `<option value="${esc(p.nome_canonico)}"></option>`).join('');
  const opcoesMercados = estado.mercados.map((m) => `<option value="${m.id}">${esc(m.rede)} · ${esc(m.unidade)}</option>`).join('');
  $('#conteudo').innerHTML = `${topo('Registre o preço que vocês pagaram', 'Preços')}
    <div class="acoes">
      <button class="botao" id="ir-nota">Ler nota fiscal</button>
      <button class="botao secundario" id="ir-encarte">Importar encarte</button>
    </div>
    <form class="cartao" id="form-preco" autocomplete="off">
      <label>Produto<input name="produto" list="lista-produtos" placeholder="Ex.: cebola" required></label>
      <datalist id="lista-produtos">${opcoesProdutos}</datalist>
      <div class="duas" id="novo-produto" hidden>
        <label>Medida do produto<select name="base">
          <option value="kg">Peso (kg)</option><option value="L">Volume (L)</option><option value="un">Unidade</option>
        </select></label>
        <label>Categoria<input name="categoria" placeholder="Ex.: hortifrúti"></label>
      </div>
      <p class="aviso" id="aviso-novo" hidden>Produto novo: será cadastrado ao salvar.</p>
      <label>Mercado<select name="mercado" required>${opcoesMercados}</select></label>
      <div class="duas">
        <label>Preço pago (R$)<input name="preco" inputmode="decimal" placeholder="9,90" required></label>
        <label>Quantidade<span class="qtd"><input name="qtd" inputmode="decimal" placeholder="500" required>
          <select name="unidade" aria-label="Unidade"><option>g</option><option>kg</option><option>ml</option><option>L</option><option>un</option></select></span></label>
      </div>
      <label>Data<input type="date" name="data" value="${hoje()}" required></label>
      <p class="calculo" id="calculo"></p>
      <p class="erro" id="erro" hidden></p>
      <button class="botao" type="submit">Salvar preço</button>
    </form>
    <section class="cartao"><h2>Últimos registros</h2><ul class="lista" id="ultimos"><li class="aviso">Carregando…</li></ul></section>`;
  ligarSair();
  $('#ir-nota').onclick = telaLerNota;
  $('#ir-encarte').onclick = telaImportarEncarte;

  const f = $('#form-preco');
  const baseAtual = () => acharProduto(f.produto.value)?.unidade_base ?? f.base.value;

  const atualizar = () => {
    const nome = f.produto.value.trim();
    const novo = nome !== '' && !acharProduto(nome);
    $('#novo-produto').hidden = !novo;
    $('#aviso-novo').hidden = !novo;
    const base = baseAtual();
    const conteudo = converter(numero(f.qtd.value), f.unidade.value, base);
    const preco = numero(f.preco.value);
    if (Number.isNaN(conteudo) && f.qtd.value) {
      $('#calculo').textContent = `A unidade não combina com o produto (medido em ${base}).`;
    } else if (conteudo > 0 && preco >= 0) {
      $('#calculo').textContent = `= ${brl(preco / conteudo)} por ${base}`;
    } else {
      $('#calculo').textContent = '';
    }
  };
  f.addEventListener('input', atualizar);
  f.addEventListener('change', atualizar);

  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const erro = $('#erro');
    erro.hidden = true;
    const botao = f.querySelector('button[type=submit]');
    const nome = f.produto.value.trim();
    const preco = numero(f.preco.value);
    const base = baseAtual();
    const conteudo = converter(numero(f.qtd.value), f.unidade.value, base);
    if (!(preco >= 0) || !(conteudo > 0)) {
      erro.textContent = 'Confira o preço e a quantidade.';
      erro.hidden = false;
      return;
    }
    botao.disabled = true;
    try {
      let produto = acharProduto(nome);
      if (!produto) {
        const r = await sb.from('produto')
          .insert({ casa_id: estado.casaId, nome_canonico: nome, unidade_base: base, categoria: f.categoria.value.trim() || null })
          .select('id, nome_canonico, unidade_base, categoria').single();
        if (r.error) throw r.error;
        produto = r.data;
        await carregarProdutos();
      }
      const r = await sb.from('preco').insert({
        casa_id: estado.casaId,
        produto_id: produto.id,
        mercado_id: f.mercado.value,
        data_preco: f.data.value,
        preco_pago: preco,
        conteudo,
        origem: 'manual',
      });
      if (r.error) throw r.error;
      const mercadoEscolhido = f.mercado.value;
      await telaPrecos();
      $('#form-preco').mercado.value = mercadoEscolhido;
      $('#calculo').textContent = `${nome} salvo.`;
    } catch (e) {
      erro.textContent = 'Não foi possível salvar: ' + e.message;
      erro.hidden = false;
      botao.disabled = false;
    }
  };

  await listarUltimos();
}

async function listarUltimos() {
  const r = await sb.from('preco')
    .select('id, data_preco, preco_pago, conteudo, preco_normalizado, mercado_id, produto(nome_canonico, unidade_base)')
    .order('criado_em', { ascending: false })
    .limit(20);
  const ul = $('#ultimos');
  if (!ul) return;
  if (r.error) { ul.innerHTML = `<li class="erro">${esc(r.error.message)}</li>`; return; }
  if (r.data.length === 0) { ul.innerHTML = '<li class="aviso">Nenhum preço registrado ainda.</li>'; return; }
  ul.innerHTML = r.data.map((p) => `
    <li>
      <div><div class="nome">${esc(p.produto?.nome_canonico)}</div>
        <div class="detalhe">${esc(nomeMercado(p.mercado_id))} · ${dataBR(p.data_preco)} · ${brl(p.preco_pago)}</div></div>
      <div><div class="valor">${brl(p.preco_normalizado)}/${esc(p.produto?.unidade_base)}</div>
        <button class="excluir" data-id="${p.id}">Excluir</button></div>
    </li>`).join('');
  ul.querySelectorAll('.excluir').forEach((b) => {
    b.onclick = async () => {
      if (!confirm('Excluir este registro?')) return;
      const d = await sb.from('preco').delete().eq('id', b.dataset.id);
      if (d.error) alert(d.error.message); else listarUltimos();
    };
  });
}

// ---------- aba Consulta: está barato? ----------

function telaConsulta() {
  const opcoesProdutos = estado.produtos.map((p) => `<option value="${esc(p.nome_canonico)}"></option>`).join('');
  $('#conteudo').innerHTML = `${topo('Está barato ou caro?', 'Consulta no mercado')}
    <form class="cartao" id="form-consulta" autocomplete="off">
      <label>Produto<input name="produto" list="lista-produtos" placeholder="Ex.: cebola" required></label>
      <datalist id="lista-produtos">${opcoesProdutos}</datalist>
      <div class="duas">
        <label>Preço na prateleira (R$)<input name="preco" inputmode="decimal" placeholder="opcional"></label>
        <label>Quantidade<span class="qtd"><input name="qtd" inputmode="decimal" placeholder="1">
          <select name="unidade" aria-label="Unidade"><option>kg</option><option>g</option><option>L</option><option>ml</option><option>un</option></select></span></label>
      </div>
      <button class="botao" type="submit">Consultar</button>
    </form>
    <div id="resultado"></div>`;
  ligarSair();

  $('#form-consulta').onsubmit = async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    const res = $('#resultado');
    const produto = acharProduto(f.produto.value);
    if (!produto) {
      res.innerHTML = '<div class="cartao"><p class="aviso">Esse produto ainda não tem preço registrado.</p></div>';
      return;
    }
    res.innerHTML = '<div class="cartao"><p class="aviso">Consultando…</p></div>';
    const [est, ult] = await Promise.all([
      sb.from('preco_estatistica_90d').select('*').eq('produto_id', produto.id).maybeSingle(),
      sb.from('ultimo_preco_por_mercado').select('*').eq('produto_id', produto.id),
    ]);
    if (est.error || ult.error) {
      res.innerHTML = `<div class="cartao"><p class="erro">${esc((est.error || ult.error).message)}</p></div>`;
      return;
    }
    const base = produto.unidade_base;
    const qtd = f.qtd.value ? converter(numero(f.qtd.value), f.unidade.value, base) : 1;
    const precoPrateleira = f.preco.value ? numero(f.preco.value) / qtd : null;
    res.innerHTML = cartaoVeredito(produto, est.data, precoPrateleira) + cartaoMercados(base, ult.data) + await cartaoOfertas(produto);
  };
}

function cartaoVeredito(produto, e, prateleira) {
  const base = produto.unidade_base;
  if (!e) return '<div class="cartao"><p class="aviso">Sem preços nos últimos 90 dias.</p></div>';
  const menor = Number(e.menor), maior = Number(e.maior), media = Number(e.media);
  const legenda = `<div class="legenda"><span>Menor ${brl(menor)}</span><span>Média ${brl(media)}</span><span>Maior ${brl(maior)}</span></div>`;
  if (e.registros < 3) {
    return `<div class="cartao"><h2>${esc(produto.nome_canonico)}</h2>
      <p class="aviso">Só ${e.registros} registro(s) nos últimos 90 dias. Com 3 ou mais, o app passa a classificar o preço.</p>${legenda}</div>`;
  }
  const amplitude = maior - menor || 1;
  const pos = (v) => Math.min(100, Math.max(0, ((v - menor) / amplitude) * 100));
  let selo = '', destaque = '', ponto = '';
  if (prateleira !== null && Number.isFinite(prateleira)) {
    const classe = prateleira <= Number(e.q1) ? 'barato' : prateleira > Number(e.q3) ? 'caro' : 'normal';
    const rotulo = { barato: 'Barato', normal: 'Normal', caro: 'Caro' }[classe];
    selo = `<span class="selo ${classe}">${rotulo}</span>`;
    destaque = `<p class="preco-grande">${brl(prateleira)}<span>/${esc(base)}</span></p>`;
    ponto = `<div class="ponto" style="left:${pos(prateleira)}%"></div>`;
  }
  return `<div class="cartao">
    <div class="topo"><h2>${esc(produto.nome_canonico)} · por ${esc(base)}</h2>${selo}</div>
    ${destaque}
    <div class="faixa"><div class="media" style="left:${pos(media)}%"></div>${ponto}</div>${legenda}
    <p class="aviso">Comparado com ${e.registros} preços pagos nos últimos 90 dias.</p>
  </div>`;
}

function cartaoMercados(base, linhas) {
  if (!linhas.length) return '';
  const ordenadas = [...linhas].sort((a, b) => a.preco_normalizado - b.preco_normalizado);
  return `<section class="cartao"><h2>Último preço em cada mercado</h2><ul class="lista">
    ${ordenadas.map((l) => `<li><div><div class="nome">${esc(nomeMercado(l.mercado_id))}</div>
      <div class="detalhe">${dataBR(l.data_preco)}</div></div>
      <div class="valor">${brl(l.preco_normalizado)}/${esc(base)}</div></li>`).join('')}
  </ul></section>`;
}

// ---------- ofertas vigentes na consulta ----------

async function cartaoOfertas(produto) {
  const r = await sb.from('oferta_vigente')
    .select('preco, preco_normalizado, preco_por, condicao_tipo, mercado_id, validade_fim, marca')
    .eq('produto_id', produto.id)
    .order('preco_normalizado', { ascending: true })
    .limit(5);
  if (r.error || !r.data.length) return '';
  const rotulo = { cliente_mercado: ' · cliente do mercado', ativar_app: ' · ativar no app', leve_pague: ' · leve/pague' };
  return `<section class="cartao destaque"><h2>Em oferta agora</h2><ul class="lista">
    ${r.data.map((o) => `<li><div><div class="nome">${esc(nomeMercado(o.mercado_id))}</div>
      <div class="detalhe">${esc(o.marca ?? '')} · até ${dataBR(o.validade_fim)}${rotulo[o.condicao_tipo] ?? ''}</div></div>
      <div class="valor">${o.preco_normalizado ? brl(o.preco_normalizado) + '/' + esc(produto.unidade_base) : brl(o.preco)}</div></li>`).join('')}
  </ul></section>`;
}

configurarImportacao({
  sb, estado, esc, brl, numero, topo, ligarSair, telaPrecos, acharProduto, carregarProdutos, carregarMercados,
});

// ---------- modo offline básico ----------

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
