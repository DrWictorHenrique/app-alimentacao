import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { configurarImportacao, telaLerNota, telaImportarEncarte, buscarOfertas } from './importar.js?v=10';
import { configurarGastos, telaGastos, resumoDoMes } from './gastos.js?v=2';
import { configurarDespensa, telaDespensa, darEntrada, faltaComprar, registrarPreparo, itensEmCasa, cobertura } from './despensa.js?v=4';
import { configurarCardapio, telaCardapio } from './cardapio.js?v=4';
import { configurarLista, telaLista } from './lista.js?v=15';
import { configurarOfertas, telaOfertas } from './ofertas.js?v=12';

const sb = createClient(SUPABASE_URL, SUPABASE_KEY);

// O iPhone pode recarregar o app quando ele volta do segundo plano: aba e pesquisa ficam guardadas aqui
function lembrar(chave) { try { return JSON.parse(localStorage.getItem('app-' + chave)); } catch { return null; } }
function guardar(chave, valor) { try { localStorage.setItem('app-' + chave, JSON.stringify(valor)); } catch { /* sem armazenamento */ } }

const estado = {
  sessao: null,
  casaId: null,
  mercados: [],
  produtos: [],
  aba: lembrar('aba') ?? 'precos',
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
// Compara sem acento e sem diferença de maiúsculas: "cha" acha "Chá Pronto"
const normalizar = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
// Mesma regra do banco: "chá pronto" -> "Chá Pronto"; McCain e Coca-Cola ficam como estão
const MINUSCULAS = ['de', 'da', 'do', 'das', 'dos', 'e', 'com', 'sem', 'em', 'para', 'a', 'o', 'ao'];
const titulo = (s) => String(s ?? '').trim().split(/\s+/).filter(Boolean).map((w, i) =>
  (w !== w.toLowerCase() && w !== w.toUpperCase()) ? w
    : (i > 0 && MINUSCULAS.includes(w.toLowerCase())) ? w.toLowerCase()
      : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
const acharProduto = (nome, marca) => estado.produtos.find((p) =>
  normalizar(p.nome_canonico) === normalizar(nome) && normalizar(p.marca) === normalizar(marca));
const nomeProduto = (p) => p ? `${p.nome_canonico}${p.marca ? ' · ' + p.marca : ''}` : '';
// Busca por parte do nome ou da marca, com todas as palavras digitadas
const buscarProdutos = (termo) => {
  const palavras = normalizar(termo).split(' ').filter(Boolean);
  if (!palavras.length) return [];
  return estado.produtos.filter((p) => {
    const alvo = normalizar(`${p.nome_canonico} ${p.marca ?? ''}`);
    return palavras.every((w) => alvo.includes(w));
  });
};
// Tamanho de uma unidade em texto: 0,35 L -> "350 ml"; 0,24 kg -> "240 g"
const fmtNum = (n) => Number(n.toFixed(3)).toLocaleString('pt-BR');
const tamanhoTxt = (t, base) => base === 'L' ? (t < 1 ? `${Math.round(t * 1000)} ml` : `${fmtNum(t)} L`)
  : base === 'kg' ? (t < 1 ? `${Math.round(t * 1000)} g` : `${fmtNum(t)} kg`) : `${fmtNum(t)} un`;
// Preço de uma unidade (lata, garrafa, pacote) quando a compra foi em unidades inteiras
const precoUnidade = (linha, base) => {
  const q = Number(linha.quantidade);
  if (!q || !Number.isInteger(q)) return null; // vendido por peso
  const t = Number(linha.conteudo) / q;
  if (!(t > 0) || (Math.abs(t - 1) < 1e-9 && base !== 'un')) return null; // embalagem de 1 kg/1 L: já é o preço base
  if (base === 'un' && Math.abs(t - 1) < 1e-9) return null;
  return { valor: Number(linha.preco_pago) / q, tamanho: tamanhoTxt(t, base) };
};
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
  const r = await sb.from('produto').select('id, nome_canonico, marca, unidade_base, categoria').order('nome_canonico');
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
  ofertas: '<path d="M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.4 6.8 19.1l1-5.8L3.5 9.2l5.9-.9z"/>',
};
const ABAS = [
  ['cardapio', 'Cardápio'], ['despensa', 'Despensa'], ['lista', 'Lista'], ['ofertas', 'Ofertas'], ['precos', 'Preços'], ['consulta', 'Consulta'],
];

function telaPrincipal() {
  const nav = ABAS.map(([id, rotulo]) => `
    <button data-aba="${id}" ${estado.aba === id ? 'aria-current="page"' : ''}>
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONES[id]}</svg>${rotulo}
    </button>`).join('');
  app.innerHTML = `<main id="conteudo"></main><nav class="abas" aria-label="Navegação principal">${nav}</nav>`;
  app.querySelectorAll('nav.abas button').forEach((b) => {
    b.onclick = () => { estado.aba = b.dataset.aba; guardar('aba', estado.aba); telaPrincipal(); };
  });
  const telas = { cardapio: telaCardapio, despensa: telaDespensa, lista: telaLista, ofertas: telaOfertas, precos: telaPrecos, consulta: telaConsulta };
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
  const opcoesProdutos = [...new Set(estado.produtos.map((p) => p.nome_canonico))].map((n) => `<option value="${esc(n)}"></option>`).join('');
  const opcoesMarcas = [...new Set(estado.produtos.map((p) => p.marca).filter(Boolean))].map((m) => `<option value="${esc(m)}"></option>`).join('');
  const opcoesMercados = estado.mercados.map((m) => `<option value="${m.id}">${esc(m.rede)} · ${esc(m.unidade)}</option>`).join('');
  $('#conteudo').innerHTML = `${topo('Registre o preço que vocês pagaram', 'Preços')}
    <button class="botao" id="ir-nota">Ler nota fiscal</button>
    <button class="cartao cartao-gastos" id="ir-gastos"><span>📊 Gastos do mês</span><b id="gasto-mes">…</b><span class="seta">›</span></button>
    <form class="cartao" id="form-preco" autocomplete="off">
      <div class="duas">
        <label>Produto<input name="produto" list="lista-produtos" placeholder="Ex.: cerveja" required></label>
        <label>Marca<input name="marca" list="lista-marcas" placeholder="Ex.: Heineken"></label>
      </div>
      <datalist id="lista-produtos">${opcoesProdutos}</datalist>
      <datalist id="lista-marcas">${opcoesMarcas}</datalist>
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
  $('#ir-gastos').onclick = telaGastos;
  resumoDoMes().then((r) => { const e = $('#gasto-mes'); if (e) e.textContent = brl(r.total); }).catch(() => {});

  const f = $('#form-preco');
  const baseAtual = () => acharProduto(f.produto.value, f.marca.value)?.unidade_base
    ?? estado.produtos.find((p) => normalizar(p.nome_canonico) === normalizar(f.produto.value))?.unidade_base
    ?? f.base.value;

  const atualizar = () => {
    const nome = f.produto.value.trim();
    const novo = nome !== '' && !acharProduto(nome, f.marca.value);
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
      let produto = acharProduto(nome, f.marca.value);
      if (!produto) {
        const r = await sb.from('produto')
          .insert({ casa_id: estado.casaId, nome_canonico: nome, marca: f.marca.value.trim() || null, unidade_base: base, categoria: f.categoria.value.trim() || null })
          .select('id, nome_canonico, marca, unidade_base, categoria').single();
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
      $('#calculo').textContent = `${nomeProduto(produto)} salvo.`;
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
    .select('id, data_preco, preco_pago, conteudo, quantidade, preco_normalizado, mercado_id, produto(nome_canonico, marca, unidade_base)')
    .order('criado_em', { ascending: false })
    .limit(20);
  const ul = $('#ultimos');
  if (!ul) return;
  if (r.error) { ul.innerHTML = `<li class="erro">${esc(r.error.message)}</li>`; return; }
  if (r.data.length === 0) { ul.innerHTML = '<li class="aviso">Nenhum preço registrado ainda.</li>'; return; }
  ul.innerHTML = r.data.map((p) => `
    <li>
      <div><div class="nome">${esc(nomeProduto(p.produto))}</div>
        <div class="detalhe">${esc(nomeMercado(p.mercado_id))} · ${dataBR(p.data_preco)} · ${brl(p.preco_pago)}</div></div>
      <div><div class="valor">${(() => { const u = precoUnidade(p, p.produto?.unidade_base); return u ? `${brl(u.valor)} <span class="detalhe">un. ${esc(u.tamanho)}</span></div><div class="detalhe">${brl(p.preco_normalizado)}/${esc(p.produto?.unidade_base)}` : `${brl(p.preco_normalizado)}/${esc(p.produto?.unidade_base)}`; })()}</div>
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
  $('#conteudo').innerHTML = `${topo('Está barato ou caro?', 'Consulta no mercado')}
    <form class="cartao" id="form-consulta" autocomplete="off">
      <label>Produto ou marca<input name="produto" placeholder="Ex.: cerveja, heineken, chá" required></label>
      <div class="duas">
        <label>Preço na prateleira (R$)<input name="preco" inputmode="decimal" placeholder="opcional"></label>
        <label>Quantidade<span class="qtd"><input name="qtd" inputmode="decimal" placeholder="1">
          <select name="unidade" aria-label="Unidade"><option>kg</option><option>g</option><option>L</option><option>ml</option><option>un</option></select></span></label>
      </div>
      <button class="botao" type="submit">Consultar</button>
    </form>
    <div id="resultado"></div>`;
  ligarSair();

  const form = $('#form-consulta');
  const salva = lembrar('consulta');
  if (salva) for (const c of ['produto', 'preco', 'qtd', 'unidade']) if (salva[c] != null) form[c].value = salva[c];
  form.oninput = () => guardar('consulta', { ...(lembrar('consulta') ?? {}), produto: form.produto.value, preco: form.preco.value, qtd: form.qtd.value, unidade: form.unidade.value, feita: false, escolhido: null });

  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    guardar('consulta', { produto: f.produto.value, preco: f.preco.value, qtd: f.qtd.value, unidade: f.unidade.value, feita: true, escolhido: ev.reabrir ? (lembrar('consulta')?.escolhido ?? null) : null });
    const res = $('#resultado');
    const achados = buscarProdutos(f.produto.value);
    if (!achados.length) {
      res.innerHTML = '<div class="cartao"><p class="aviso">Nenhum produto com esse nome ainda. Ele aparece aqui depois do primeiro preço registrado.</p></div>' + await cartaoOfertasPorNome(f.produto.value);
      return;
    }
    res.innerHTML = '<div class="cartao"><p class="aviso">Consultando…</p></div>';
    // Preço visto na prateleira: o valor como está (ex.: R$ 4,99 a lata de 350 ml) e convertido para L/kg
    const prateleira = (produto) => {
      if (!f.preco.value) return null;
      const qtd = f.qtd.value ? converter(numero(f.qtd.value), f.unidade.value, produto.unidade_base) : 1;
      return {
        porBase: numero(f.preco.value) / qtd,
        bruto: numero(f.preco.value),
        tamanho: f.qtd.value ? `${f.qtd.value} ${f.unidade.value}` : null,
      };
    };
    const escolhido = ev.reabrir && achados.find((p) => p.id === lembrar('consulta')?.escolhido);
    if (achados.length === 1 || escolhido) {
      const p = escolhido || achados[0];
      res.innerHTML = await detalheProduto(p, prateleira(p));
      return;
    }
    // Vários produtos: comparativo e escolha
    res.innerHTML = await cartaoComparativo(achados, 'Encontrei ' + achados.length + ' produtos');
    res.querySelectorAll('[data-produto]').forEach((b) => {
      b.onclick = async () => {
        const produto = estado.produtos.find((p) => p.id === b.dataset.produto);
        guardar('consulta', { ...lembrar('consulta'), escolhido: produto.id });
        res.innerHTML = '<div class="cartao"><p class="aviso">Consultando…</p></div>';
        res.innerHTML = await detalheProduto(produto, prateleira(produto));
      };
    });
  };
  // Volta com a última pesquisa aberta
  if (salva?.feita && salva.produto) form.onsubmit({ preventDefault() {}, target: form, reabrir: true });
}

async function detalheProduto(produto, prateleira) {
  const [est, ult] = await Promise.all([
    sb.from('preco_estatistica_90d').select('*').eq('produto_id', produto.id).maybeSingle(),
    sb.from('ultimo_preco_por_mercado').select('*').eq('produto_id', produto.id),
  ]);
  if (est.error || ult.error) return `<div class="cartao"><p class="erro">${esc((est.error || ult.error).message)}</p></div>`;
  const outras = estado.produtos.filter((p) => p.id !== produto.id && normalizar(p.nome_canonico) === normalizar(produto.nome_canonico));
  return cartaoVeredito(produto, est.data, prateleira)
    + cartaoMercados(produto.unidade_base, ult.data)
    + (outras.length ? await cartaoComparativo([produto, ...outras], `Outras marcas de ${produto.nome_canonico}`, produto.id) : '')
    + await cartaoOfertasPorNome(produto.nome_canonico, produto);
}

// Melhor último preço de cada produto (por kg, L ou un), do mais barato para o mais caro
async function cartaoComparativo(produtos, tituloCartao, destaqueId) {
  const r = await sb.from('ultimo_preco_por_mercado').select('produto_id, mercado_id, preco_normalizado, data_preco, preco_pago, conteudo, quantidade')
    .in('produto_id', produtos.map((p) => p.id));
  const melhor = new Map();
  for (const l of r.data ?? []) {
    const atual = melhor.get(l.produto_id);
    if (!atual || Number(l.preco_normalizado) < Number(atual.preco_normalizado)) melhor.set(l.produto_id, l);
  }
  const linhas = produtos
    .map((p) => ({ p, l: melhor.get(p.id) }))
    .sort((a, b) => (a.l ? Number(a.l.preco_normalizado) : Infinity) - (b.l ? Number(b.l.preco_normalizado) : Infinity));
  return `<section class="cartao"><h2>${esc(tituloCartao)}</h2><ul class="lista">
    ${linhas.map(({ p, l }) => `<li>
      <div><div class="nome">${esc(nomeProduto(p))}${p.id === destaqueId ? ' (este)' : ''}</div>
        <div class="detalhe">${l ? `${esc(nomeMercado(l.mercado_id))} · ${dataBR(l.data_preco)}` : 'sem preço ainda'}</div></div>
      <div class="valor">${l ? valorComUnidade(l, p.unidade_base) : ''}
        ${destaqueId === undefined ? `<button class="link" data-produto="${p.id}">Ver</button>` : ''}</div>
    </li>`).join('')}
  </ul></section>`;
}

function cartaoVeredito(produto, e, prateleira) {
  const base = produto.unidade_base;
  const nome = esc(nomeProduto(produto));
  if (!e) return `<div class="cartao"><h2>${nome}</h2><p class="aviso">Sem preços nos últimos 90 dias.</p></div>`;
  const menor = Number(e.menor), maior = Number(e.maior), media = Number(e.media);
  const legenda = `<div class="legenda"><span>Menor ${brl(menor)}</span><span>Média ${brl(media)}</span><span>Maior ${brl(maior)}</span></div>`;
  if (e.registros < 3) {
    return `<div class="cartao"><h2>${nome} · por ${esc(base)}</h2>
      <p class="aviso">Só ${e.registros} registro(s) nos últimos 90 dias. Com 3 ou mais, o app passa a classificar o preço.</p>${legenda}</div>`;
  }
  const amplitude = maior - menor || 1;
  const pos = (v) => Math.min(100, Math.max(0, ((v - menor) / amplitude) * 100));
  let selo = '', destaque = '', ponto = '';
  if (prateleira && Number.isFinite(prateleira.porBase)) {
    const v = prateleira.porBase;
    const classe = v <= Number(e.q1) ? 'barato' : v > Number(e.q3) ? 'caro' : 'normal';
    const rotulo = { barato: 'Barato', normal: 'Normal', caro: 'Caro' }[classe];
    selo = `<span class="selo ${classe}">${rotulo}</span>`;
    destaque = prateleira.tamanho
      ? `<p class="preco-grande">${brl(prateleira.bruto)}<span> ${esc(prateleira.tamanho)}</span></p><p class="aviso">= ${brl(v)}/${esc(base)}</p>`
      : `<p class="preco-grande">${brl(v)}<span>/${esc(base)}</span></p>`;
    ponto = `<div class="ponto" style="left:${pos(v)}%"></div>`;
  }
  return `<div class="cartao">
    <div class="topo"><h2>${nome} · por ${esc(base)}</h2>${selo}</div>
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
      <div class="valor">${valorComUnidade(l, base)}</div></li>`).join('')}
  </ul></section>`;
}

// "R$ 4,99 un. 350 ml" em destaque e o preço por L embaixo; sem unidade, só o preço por L/kg
function valorComUnidade(l, base) {
  const u = precoUnidade(l, base);
  const porBase = `${brl(l.preco_normalizado)}/${esc(base)}`;
  return u ? `${brl(u.valor)} <span class="detalhe">un. ${esc(u.tamanho)}</span><div class="detalhe">${porBase}</div>` : porBase;
}

// Ofertas válidas hoje: as ligadas ao produto e as de mesmo nome em qualquer marca
async function cartaoOfertasPorNome(nome, produto) {
  const termo = String(nome ?? '').replace(/[%,()*]/g, ' ').trim();
  if (!termo) return '';
  const filtro = produto ? `produto_id.eq.${produto.id},texto_original.ilike.*${termo}*` : `texto_original.ilike.*${termo}*`;
  const r = await sb.from('oferta_vigente')
    .select('texto_original, marca, preco, preco_normalizado, preco_por, conteudo_valor, conteudo_unidade, unidades, condicao_tipo, rede, mercado_id, validade_fim')
    .or(filtro)
    .order('preco_normalizado', { ascending: true, nullsFirst: false })
    .limit(8);
  if (r.error || !r.data.length) return '';
  const rotulo = { cliente_mercado: ' · cliente do mercado', ativar_app: ' · ativar no app', leve_pague: ' · leve/pague' };
  return `<section class="cartao destaque"><h2>Em oferta agora</h2><ul class="lista">
    ${r.data.map((o) => `<li><div><div class="nome">${esc(titulo(o.texto_original))}${o.marca ? ' · ' + esc(o.marca) : ''}</div>
      <div class="detalhe">${esc(o.rede ?? nomeMercado(o.mercado_id))} (todas as lojas) · até ${dataBR(o.validade_fim)}${rotulo[o.condicao_tipo] ?? ''}</div></div>
      <div class="valor">${o.preco_por === 'embalagem' && o.unidades > 1
        ? `${brl(o.preco / o.unidades)} <span class="detalhe">un. (pack ${o.unidades}: ${brl(o.preco)})</span>`
        : `${brl(o.preco)}${o.preco_por === 'embalagem' ? '' : '/' + esc(o.preco_por)}`}
        ${o.preco_por === 'embalagem' && o.preco_normalizado ? `<div class="detalhe">${brl(o.preco_normalizado)}/${{ g: 'kg', kg: 'kg', ml: 'L', L: 'L', un: 'un' }[o.conteudo_unidade] ?? ''}</div>` : ''}</div></li>`).join('')}
  </ul></section>`;
}

configurarImportacao({
  sb, estado, esc, brl, numero, topo, ligarSair, telaPrecos, acharProduto, carregarProdutos, carregarMercados,
  normalizar, titulo, nomeProduto, darEntrada, irParaOfertas: () => { estado.aba = 'ofertas'; guardar('aba', 'ofertas'); telaPrincipal(); },
});
configurarGastos({ sb, estado, esc, brl, topo, ligarSair, titulo, dataBR, nomeProduto, telaPrecos });
configurarDespensa({ sb, estado, esc, topo, ligarSair, normalizar, titulo });
configurarCardapio({ sb, estado, esc, brl, topo, ligarSair, normalizar, titulo, faltaComprar, registrarPreparo, itensEmCasa, cobertura });
configurarLista({ sb, estado, esc, brl, topo, ligarSair, normalizar, titulo, dataBR, irParaOfertas: () => { estado.aba = 'ofertas'; guardar('aba', 'ofertas'); telaPrincipal(); } });
configurarOfertas({ sb, estado, esc, brl, topo, ligarSair, normalizar, titulo, nomeMercado, dataBR, buscarOfertas, telaImportarEncarte });

// ---------- modo offline básico ----------

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
