// Aba Cardápio: receitas de marmita, o plano da semana e o envio dos ingredientes para a Lista.

import { ofertasAtuais } from './ofertas.js?v=11';
import { ofertasDoItem, separarQuantidade } from './lista.js?v=14';

let ctx;
export function configurarCardapio(c) { ctx = c; }

const $ = (sel) => document.querySelector(sel);
const LITROS_POR_MARMITA = 0.6;
const FREEZER_LITROS = 67;
const TAGS = [['frango', '🍗 Frango'], ['carne', '🥩 Carne'], ['porco', '🥓 Porco'], ['peixe', '🐟 Peixe'], ['vegetariano', '🥦 Vegetariano']];

let receitas = [];
let semana = [];   // itens do cardápio desta semana
let ofertas = [];
let emCasa = [];
let canal = null;
const filtro = { busca: '', tag: 'todas' };

const lembrar = (k, padrao) => { try { return JSON.parse(localStorage.getItem('cardapio-' + k)) ?? padrao; } catch { return padrao; } };
const guardar = (k, v) => { try { localStorage.setItem('cardapio-' + k, JSON.stringify(v)); } catch { /* sem armazenamento */ } };

// Segunda-feira da semana atual, AAAA-MM-DD
function inicioDaSemana() {
  const d = new Date();
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.toLocaleDateString('sv-SE');
}

// ---------- quantidades ----------

const NUM = (v) => Number(String(v).replace(',', '.'));
const UNID = { kg: 'kg', g: 'g', gr: 'g', l: 'L', lt: 'L', ml: 'ml', un: 'un', und: 'un', unid: 'un' };

// "1,2 kg peito de frango" -> { texto, quantidade, unidade }
function lerLinha(linha) {
  const { qtd, nome } = separarQuantidade(linha.trim());
  if (!qtd) return { texto: nome.trim().toLowerCase(), quantidade: 1, unidade: 'un' };
  const [n, u] = qtd.split(' ');
  const quantidade = /^mei[oa]$/i.test(n) ? 0.5 : NUM(n);
  return { texto: nome.trim().toLowerCase(), quantidade: quantidade > 0 ? quantidade : 1, unidade: UNID[(u ?? 'un').toLowerCase()] ?? 'un' };
}

function fmtQtd(q, u) {
  if (u === 'kg' && q < 1) return `${Math.round(q * 1000)} g`;
  if (u === 'L' && q < 1) return `${Math.round(q * 1000)} ml`;
  const n = Number.isInteger(q) ? String(q) : String(Math.round(q * 100) / 100).replace('.', ',');
  return u === 'un' ? n : `${n} ${u}`;
}
const linhaIngrediente = (i) => `${fmtQtd(i.quantidade, i.unidade)} ${i.texto}`;

// Soma os ingredientes das receitas da semana (g→kg, ml→L)
function somarIngredientes() {
  const total = new Map();
  for (const item of semana) {
    const r = receitas.find((x) => x.id === item.receita_id);
    if (!r) continue;
    for (const i of r.ingredientes) {
      let q = Number(i.quantidade) * Number(item.vezes);
      let u = i.unidade;
      if (u === 'g') { q /= 1000; u = 'kg'; }
      if (u === 'ml') { q /= 1000; u = 'L'; }
      const k = `${ctx.normalizar(i.texto)}|${u}`;
      const atual = total.get(k);
      total.set(k, { texto: i.texto, unidade: u, quantidade: (atual?.quantidade ?? 0) + q });
    }
  }
  return [...total.values()].map((i) => ({ ...i, quantidade: i.unidade === 'un' ? Math.ceil(i.quantidade) : Math.round(i.quantidade * 100) / 100 }));
}

// Primeira oferta das carnes da receita (para o selo "em oferta")
function ofertaDaReceita(r) {
  for (const i of r.ingredientes) {
    const achadas = ofertasDoItem(i.texto, ofertas);
    if (achadas.length && ['carnes', 'congelados'].includes(achadas[0].categoria)) return { ingrediente: i.texto, oferta: achadas[0] };
  }
  return null;
}

function tagsPorIngredientes(ingredientes) {
  const t = new Set();
  for (const i of ingredientes) {
    const n = ctx.normalizar(i.texto);
    if (/frango|galinha|sobrecoxa/.test(n)) t.add('frango');
    if (/bovin|carne moida|patinho|alcatra|acem|musculo|picanha|coxao|maminha|fraldinha/.test(n)) t.add('carne');
    if (/suin|porco|lombo|pernil|bisteca|linguica|bacon|costelinha/.test(n)) t.add('porco');
    if (/peixe|tilapia|salmao|merluza|atum|sardinha|camarao/.test(n)) t.add('peixe');
  }
  return [...t];
}

// ---------- dados ----------

async function carregar() {
  const [rr, rs, ofs] = await Promise.all([
    ctx.sb.from('receita').select('id, nome, marmitas, ingredientes, modo_preparo, tags, origem, criado_em').order('nome'),
    ctx.sb.from('cardapio_item').select('id, receita_id, vezes').eq('semana', inicioDaSemana()),
    ofertasAtuais().catch(() => []),
    ctx.itensEmCasa().then((l) => { emCasa = l; }).catch(() => { emCasa = []; }),
  ]);
  if (rr.error) throw rr.error;
  if (rs.error) throw rs.error;
  receitas = rr.data;
  semana = rs.data;
  ofertas = ofs;
}

function ouvir() {
  if (canal) return;
  const atualizar = async () => {
    if (!$('#tela-cardapio')) return;
    await carregar();
    desenhar();
  };
  canal = ctx.sb.channel('cardapio-da-casa')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'cardapio_item' }, atualizar)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'receita' }, atualizar)
    .subscribe();
}

async function salvar(promessa, msg) {
  const r = await promessa;
  if (r.error) { avisar(msg + ' ' + (r.error.message ?? '')); return false; }
  return true;
}

function avisar(msg, ok = false) {
  const e = $('#aviso-cardapio');
  if (!e) return;
  e.className = ok ? 'ok' : 'erro';
  e.textContent = msg;
  e.hidden = false;
  clearTimeout(avisar.t);
  avisar.t = setTimeout(() => { e.hidden = true; }, 5000);
}

async function adicionarNaSemana(receitaId) {
  if (semana.some((s) => s.receita_id === receitaId)) return;
  const novo = { id: crypto.randomUUID(), receita_id: receitaId, vezes: 1 };
  semana.push(novo);
  desenhar();
  if (!(await salvar(ctx.sb.from('cardapio_item').insert({ ...novo, casa_id: ctx.estado.casaId, semana: inicioDaSemana() }), 'Não foi possível adicionar.'))) {
    semana = semana.filter((s) => s.id !== novo.id); desenhar();
  }
}

async function mudarVezes(id, delta) {
  const item = semana.find((s) => s.id === id);
  const vezes = Math.max(0, Math.min(4, Number(item.vezes) + delta));
  if (vezes === 0) return tirarDaSemana(id);
  item.vezes = vezes;
  desenhar();
  await salvar(ctx.sb.from('cardapio_item').update({ vezes }).eq('id', id), 'Não foi possível salvar.');
}

async function tirarDaSemana(id) {
  semana = semana.filter((s) => s.id !== id);
  desenhar();
  await salvar(ctx.sb.from('cardapio_item').delete().eq('id', id), 'Não foi possível remover.');
}

async function enviarParaLista() {
  const ingredientes = await ctx.faltaComprar(somarIngredientes()); // desconta o que já tem em casa
  if (!ingredientes.length) return;
  const { data: naLista } = await ctx.sb.from('lista_item').select('texto').eq('comprado', false);
  const jaTem = new Set((naLista ?? []).map((i) => ctx.normalizar(separarQuantidade(i.texto).nome)));
  const novos = ingredientes.filter((i) => !jaTem.has(ctx.normalizar(i.texto)));
  if (novos.length) {
    const ok = await salvar(ctx.sb.from('lista_item').insert(novos.map((i) => ({ casa_id: ctx.estado.casaId, texto: linhaIngrediente(i).slice(0, 120) }))), 'Não foi possível enviar para a Lista.');
    if (!ok) return;
  }
  const pulados = ingredientes.length - novos.length;
  const emCasa = somarIngredientes().length - ingredientes.length;
  avisar(`${novos.length} ingrediente(s) enviados para a Lista.${pulados ? ` ${pulados} já estavam lá.` : ''}${emCasa ? ` ${emCasa} vocês já têm em casa.` : ''}`, true);
}

// ---------- tela principal ----------

export async function telaCardapio() {
  const { topo, ligarSair } = ctx;
  const seg = inicioDaSemana();
  $('#conteudo').innerHTML = `<div id="tela-cardapio" class="tela-coluna">${topo(`Semana de ${seg.slice(8, 10)}/${seg.slice(5, 7)}`, 'Cardápio')}
    <p id="aviso-cardapio" hidden></p>
    <div id="corpo-cardapio"><div class="cartao"><p class="aviso">Carregando…</p></div></div></div>`;
  ligarSair();
  try {
    await carregar();
    desenhar();
    ouvir();
  } catch (e) {
    $('#corpo-cardapio').innerHTML = `<div class="cartao"><p class="erro">${ctx.esc(e.message)}</p></div>`;
  }
}

function desenhar() {
  const { esc } = ctx;
  const corpo = $('#corpo-cardapio');
  if (!corpo) return;
  const meta = lembrar('meta', 25);
  const total = semana.reduce((t, s) => t + (receitas.find((r) => r.id === s.receita_id)?.marmitas ?? 0) * Number(s.vezes), 0);
  const litros = Math.round(total * LITROS_POR_MARMITA);
  const pct = Math.min(100, Math.round((total / meta) * 100));
  const ingredientes = somarIngredientes();

  const termos = ctx.normalizar(filtro.busca).split(' ').filter(Boolean);
  const comOferta = new Map(receitas.map((r) => [r.id, ofertaDaReceita(r)]));
  const emCasaPor = new Map(receitas.map((r) => [r.id, ctx.cobertura(r.ingredientes)]));
  const pctCasa = (r) => { const c = emCasaPor.get(r.id); return c.total ? c.tem / c.total : 0; };
  let lista = receitas.filter((r) => {
    const alvo = ctx.normalizar(`${r.nome} ${r.ingredientes.map((i) => i.texto).join(' ')}`);
    if (!termos.every((t) => alvo.includes(t))) return false;
    if (filtro.tag === 'oferta') return !!comOferta.get(r.id);
    if (filtro.tag === 'casa') return pctCasa(r) >= 0.6;
    return filtro.tag === 'todas' || r.tags.includes(filtro.tag);
  });
  // Primeiro o que dá para fazer com o que já tem em casa; depois as com carne em oferta
  lista = lista.sort((a, b) => pctCasa(b) - pctCasa(a) || (comOferta.get(b.id) ? 1 : 0) - (comOferta.get(a.id) ? 1 : 0) || a.nome.localeCompare(b.nome, 'pt-BR'));

  corpo.innerHTML = `
    <section class="cartao meta-semana">
      <div class="meta-linha">
        <p class="meta-numero"><b>${fmtQtd(total, 'un')}</b> de
          <button class="meta-editar" id="meta" aria-label="Mudar a meta de marmitas">${meta}</button> marmitas</p>
        <p class="aviso">≈ ${litros} L de ${FREEZER_LITROS} L do freezer</p>
      </div>
      <div class="barra-meta"><span style="width:${pct}%"></span></div>
      ${litros > FREEZER_LITROS * 0.8 ? '<p class="erro">Pode não caber no freezer: considere menos receitas.</p>' : ''}
      ${semana.length ? `<ul class="semana">${semana.map((s) => {
        const r = receitas.find((x) => x.id === s.receita_id);
        if (!r) return '';
        return `<li data-item="${s.id}">
          <button class="nome-receita" data-ver="${r.id}">${esc(r.nome)}<span>${fmtQtd(r.marmitas * Number(s.vezes), 'un')} marmitas</span></button>
          <div class="passo"><button data-vezes="-0.5" aria-label="Menos">−</button><span>${String(Number(s.vezes)).replace('.', ',')}×</span><button data-vezes="0.5" aria-label="Mais">+</button></div>
          <button class="botao secundario pequeno" data-fiz title="Tira os ingredientes da despensa e guarda as marmitas no freezer">Fiz ✓</button>
        </li>`;
      }).join('')}</ul>
      <button class="botao" id="enviar-lista">Enviar ${ingredientes.length} ingredientes para a Lista</button>`
      : '<p class="aviso">Escolha as receitas da semana abaixo (+ Semana). O app soma os ingredientes e manda para a Lista.</p>'}
    </section>

    <div class="cabecalho-receitas">
      <h2>Receitas (${receitas.length})</h2>
      <button class="botao pequeno" id="nova-receita">+ Nova receita</button>
    </div>
    <input type="search" class="busca" id="busca-receita" placeholder="Buscar receita ou ingrediente…" value="${esc(filtro.busca)}" autocomplete="off">
    <div class="chips" role="group">
      ${[['todas', 'Todas'], ['casa', '🏠 Dá pra fazer'], ['oferta', '🔥 Com oferta'], ...TAGS].map(([k, rot]) => `<button class="chip" data-tag="${k}" aria-pressed="${filtro.tag === k}">${rot}</button>`).join('')}
    </div>
    <div class="grade-receitas">
      ${lista.length ? lista.map((r) => {
        const of = comOferta.get(r.id);
        const naSemana = semana.some((s) => s.receita_id === r.id);
        return `<article class="receita-card">
          <button class="corpo-receita" data-ver="${r.id}">
            <span class="nome">${esc(r.nome)}</span>
            <span class="detalhe">${r.marmitas} marmitas · ${r.ingredientes.length} ingredientes${r.origem === 'ia' ? ' · IA' : ''}</span>
            ${(() => { const c = emCasaPor.get(r.id); if (!c.tem) return ''; const tudo = c.tem === c.total;
              return `<span class="selo-casa${tudo ? ' completo' : ''}">🏠 ${tudo ? 'Tem tudo em casa' : `Tem ${c.tem} de ${c.total} em casa · falta ${esc(c.faltam.slice(0, 2).join(', '))}${c.faltam.length > 2 ? '…' : ''}`}</span>`; })()}
            ${of ? `<span class="selo-oferta">🔥 ${esc(ctx.titulo(of.ingrediente))} em oferta no ${esc(of.oferta.rede)}</span>` : ''}
          </button>
          <button class="botao ${naSemana ? 'secundario' : ''} pequeno" data-add="${r.id}" ${naSemana ? 'disabled' : ''}>${naSemana ? '✓ Na semana' : '+ Semana'}</button>
        </article>`;
      }).join('') : '<p class="aviso">Nenhuma receita encontrada.</p>'}
    </div>`;

  corpo.querySelectorAll('[data-ver]').forEach((b) => { b.onclick = () => telaReceita(b.dataset.ver); });
  corpo.querySelectorAll('[data-add]').forEach((b) => { b.onclick = () => adicionarNaSemana(b.dataset.add); });
  corpo.querySelectorAll('[data-vezes]').forEach((b) => { b.onclick = () => mudarVezes(b.closest('[data-item]').dataset.item, Number(b.dataset.vezes)); });
  corpo.querySelectorAll('[data-fiz]').forEach((b) => {
    b.onclick = async () => {
      const item = semana.find((s) => s.id === b.closest('[data-item]').dataset.item);
      const r = receitas.find((x) => x.id === item.receita_id);
      if (!confirm(`Fizeram "${r.nome}"? Os ingredientes saem da despensa e ${Math.round(r.marmitas * item.vezes)} marmitas vão para o freezer.`)) return;
      b.disabled = true;
      try {
        const n = await ctx.registrarPreparo(r, Number(item.vezes));
        await tirarDaSemana(item.id);
        avisar(`${n} marmitas guardadas no freezer (aba Despensa).`, true);
      } catch (e) { avisar('Não foi possível registrar: ' + e.message); b.disabled = false; }
    };
  });
  corpo.querySelectorAll('[data-tag]').forEach((b) => { b.onclick = () => { filtro.tag = b.dataset.tag; desenhar(); }; });
  const busca = $('#busca-receita');
  busca.oninput = () => {
    filtro.busca = busca.value;
    const pos = busca.selectionStart;
    desenhar();
    const novo = $('#busca-receita');
    novo.focus();
    novo.setSelectionRange(pos, pos);
  };
  $('#enviar-lista')?.addEventListener('click', enviarParaLista);
  $('#nova-receita').onclick = telaNovaReceita;
  $('#meta').onclick = () => {
    const v = Number(prompt('Meta de marmitas da semana:', meta));
    if (v > 0 && v <= 100) { guardar('meta', Math.round(v)); desenhar(); }
  };
}

// ---------- receita: ver, criar, editar ----------

function telaReceita(id) {
  const { esc, topo, ligarSair } = ctx;
  const r = receitas.find((x) => x.id === id);
  if (!r) return telaCardapio();
  const naSemana = semana.some((s) => s.receita_id === id);
  $('#conteudo').innerHTML = `<div id="tela-cardapio" class="tela-coluna">${topo(`${r.marmitas} marmitas`, esc(r.nome))}
    <section class="cartao">
      <h2>Ingredientes</h2>
      <ul class="ingredientes">${r.ingredientes.map((i) => {
        const of = ofertasDoItem(i.texto, ofertas)[0];
        const tem = !ctx.cobertura([i]).faltam.length;
        return `<li${tem ? ' class="tem-em-casa"' : ''}><span class="qtd">${esc(fmtQtd(Number(i.quantidade), i.unidade))}</span> ${esc(i.texto)}${tem ? ' <span class="selo-casa completo">🏠 tem</span>' : ''}${of ? ` <span class="selo-oferta">🔥 ${esc(of.rede)} ${ctx.brl(of.preco)}${of.preco_por === 'embalagem' ? '' : '/' + of.preco_por}</span>` : ''}</li>`;
      }).join('')}</ul>
    </section>
    ${r.modo_preparo ? `<section class="cartao"><h2>Modo de preparo</h2><p class="preparo">${esc(r.modo_preparo)}</p></section>` : ''}
    <button class="botao" id="add" ${naSemana ? 'disabled' : ''}>${naSemana ? '✓ Já está na semana' : '+ Adicionar à semana'}</button>
    <div class="acoes">
      <button class="botao secundario" id="editar">Editar</button>
      <button class="botao secundario perigo" id="excluir">Excluir</button>
    </div>
    <button class="link" id="voltar">← Voltar</button>
    <p id="aviso-cardapio" hidden></p></div>`;
  ligarSair();
  $('#voltar').onclick = telaCardapio;
  $('#add').onclick = async () => { await adicionarNaSemana(id); telaCardapio(); };
  $('#editar').onclick = () => telaEditor(r);
  $('#excluir').onclick = async () => {
    if (!confirm(`Excluir a receita "${r.nome}"?`)) return;
    if (await salvar(ctx.sb.from('receita').delete().eq('id', id), 'Não foi possível excluir.')) {
      receitas = receitas.filter((x) => x.id !== id);
      semana = semana.filter((s) => s.receita_id !== id);
      telaCardapio();
    }
  };
}

function telaNovaReceita() {
  const { topo, ligarSair } = ctx;
  const carnes = [...new Set(ofertas.filter((o) => o.categoria === 'carnes').map((o) => ctx.titulo(o.texto_original)))].slice(0, 12);
  $('#conteudo').innerHTML = `<div id="tela-cardapio" class="tela-coluna">${topo('Do jeito mais rápido para vocês', 'Nova receita')}
    <section class="cartao">
      <h2>✨ Criar com IA</h2>
      <textarea id="pedido" rows="2" placeholder="Ex.: frango com legumes e arroz integral, algo com molho, low carb…"></textarea>
      ${carnes.length ? `<label class="linha-check"><input type="checkbox" id="usar-ofertas" checked><span>Usar carnes em oferta (${carnes.slice(0, 3).join(', ')}${carnes.length > 3 ? '…' : ''})</span></label>` : ''}
      ${emCasa.length ? `<label class="linha-check"><input type="checkbox" id="usar-casa" checked><span>Usar o que já tem em casa (${emCasa.length} itens)</span></label>` : ''}
      <label>Marmitas<input id="qtd-ia" inputmode="numeric" value="8"></label>
      <button class="botao" id="gerar">Gerar receita</button>
      <button class="link" id="surpresa">Me surpreenda</button>
    </section>
    <section class="cartao">
      <h2>📋 Colar receita</h2>
      <p class="aviso">Copie de um site, do Instagram ou do WhatsApp e cole aqui: a IA organiza os ingredientes e o preparo.</p>
      <textarea id="colado" rows="4" placeholder="Cole a receita aqui"></textarea>
      <button class="botao secundario" id="organizar">Organizar receita</button>
    </section>
    <button class="botao secundario" id="escrever">✏️ Escrever do zero</button>
    <p class="aviso" id="progresso"></p>
    <p id="aviso-cardapio" hidden></p>
    <button class="link" id="voltar">← Voltar</button></div>`;
  ligarSair();
  $('#voltar').onclick = telaCardapio;
  $('#escrever').onclick = () => telaEditor(null);
  const pedirIA = async (corpo) => {
    document.querySelectorAll('#tela-cardapio button').forEach((b) => { b.disabled = true; });
    $('#progresso').textContent = 'A IA está montando a receita…';
    try {
      const { data, error } = await ctx.sb.functions.invoke('gerar-receita', { body: corpo });
      if (error) {
        let msg = error.message;
        try { msg = (await error.context.json()).erro ?? msg; } catch { /* mantém */ }
        throw new Error(msg);
      }
      telaEditor({ ...data, origem: 'ia' });
    } catch (e) {
      $('#progresso').textContent = '';
      avisar('Não foi possível gerar: ' + e.message);
      document.querySelectorAll('#tela-cardapio button').forEach((b) => { b.disabled = false; });
    }
  };
  const marmitas = () => Math.min(30, Math.max(1, Math.round(NUM($('#qtd-ia').value) || 8)));
  const ofertasEscolhidas = () => ($('#usar-ofertas')?.checked ? carnes : []);
  const casaEscolhida = () => ($('#usar-casa')?.checked ? emCasa.map((d) => d.texto.split(' · ')[0]).slice(0, 60) : []);
  $('#gerar').onclick = () => {
    const pedido = $('#pedido').value.trim();
    if (!pedido) { avisar('Escreva o que vocês querem, ou toque em "Me surpreenda".'); return; }
    pedirIA({ pedido, marmitas: marmitas(), ofertas: ofertasEscolhidas(), em_casa: casaEscolhida() });
  };
  $('#surpresa').onclick = () => {
    const ja = receitas.map((r) => r.nome).slice(0, 40).join('; ');
    pedirIA({ pedido: `uma marmita gostosa e diferente destas que já temos: ${ja}`, marmitas: marmitas(), ofertas: ofertasEscolhidas(), em_casa: casaEscolhida() });
  };
  $('#organizar').onclick = () => {
    const texto = $('#colado').value.trim();
    if (!texto) { avisar('Cole a receita primeiro.'); return; }
    pedirIA({ texto, marmitas: marmitas() });
  };
}

function telaEditor(r) {
  const { esc, topo, ligarSair } = ctx;
  const nova = !r?.id;
  $('#conteudo').innerHTML = `<div id="tela-cardapio" class="tela-coluna">${topo(r?.origem === 'ia' && nova ? 'Confira e salve' : '', nova ? 'Nova receita' : 'Editar receita')}
    <form class="cartao" id="form-receita">
      <label>Nome<input name="nome" required maxlength="120" value="${esc(r?.nome ?? '')}"></label>
      <label>Rende quantas marmitas?<input name="marmitas" inputmode="numeric" value="${r?.marmitas ?? 8}"></label>
      <label>Ingredientes (um por linha, com quantidade)
        <textarea name="ingredientes" rows="8" placeholder="1,2 kg peito de frango&#10;600 g arroz&#10;2 cebola">${esc((r?.ingredientes ?? []).map(linhaIngrediente).join('\n'))}</textarea></label>
      <label>Modo de preparo (opcional)<textarea name="preparo" rows="5">${esc(r?.modo_preparo ?? '')}</textarea></label>
      <button class="botao" type="submit">Salvar receita</button>
    </form>
    <p id="aviso-cardapio" hidden></p>
    <button class="link" id="voltar">← Cancelar</button></div>`;
  ligarSair();
  $('#voltar').onclick = () => (nova ? telaCardapio() : telaReceita(r.id));
  $('#form-receita').onsubmit = async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    const ingredientes = f.ingredientes.value.split('\n').map((l) => l.trim()).filter(Boolean).map(lerLinha);
    if (!ingredientes.length) { avisar('Inclua pelo menos um ingrediente.'); return; }
    const dados = {
      nome: f.nome.value.trim(),
      marmitas: Math.min(60, Math.max(1, Math.round(NUM(f.marmitas.value) || 1))),
      ingredientes,
      modo_preparo: f.preparo.value.trim() || null,
      tags: tagsPorIngredientes(ingredientes),
    };
    f.querySelector('button').disabled = true;
    const q = nova
      ? ctx.sb.from('receita').insert({ ...dados, casa_id: ctx.estado.casaId, origem: r?.origem === 'ia' ? 'ia' : 'manual' }).select('id').single()
      : ctx.sb.from('receita').update(dados).eq('id', r.id).select('id').single();
    const res = await q;
    if (res.error) { avisar('Não foi possível salvar: ' + res.error.message); f.querySelector('button').disabled = false; return; }
    await carregar();
    telaReceita(res.data.id);
  };
}
