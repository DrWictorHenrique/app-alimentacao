// Aba Despensa: o que tem em casa (armário, geladeira, freezer) e as marmitas prontas.
// Entra sozinho pela nota fiscal; sai pelo cardápio ("Fiz as marmitas") ou com um toque.

let ctx;
export function configurarDespensa(c) { ctx = c; }

const $ = (sel) => document.querySelector(sel);
const LOCAIS = [['armario', '🗄️ Armário'], ['geladeira', '🧊 Geladeira'], ['freezer', '❄️ Freezer']];
const filtro = { local: 'todos', busca: '' };
let itens = [];
let marmitas = [];
let canal = null;
let aberto = null; // item com o painel "usei / comprei" aberto

// Atalhos de uso por unidade: em g/ml para kg/L
const ATALHOS = { kg: [100, 250, 500], L: [100, 250, 500], un: [1, 2, 6] };
const rotuloAtalho = (u, v) => (u === 'kg' ? `${v} g` : u === 'L' ? `${v} ml` : `${v}`);
const emBase = (u, v) => (u === 'un' ? v : v / 1000);

// Itens com tamanho conhecido (garrafa, lata, pacote): mostra "12 × 500 ml"
const porUnidadeDe = (d) => Number(d.tamanho) > 0 && d.unidade !== 'un';
function qtdTexto(d) {
  if (!porUnidadeDe(d)) return fmt(d.quantidade, d.unidade);
  const n = Number(d.quantidade) / Number(d.tamanho);
  const inteiro = Math.abs(n - Math.round(n)) < 0.02;
  return `${inteiro ? Math.round(n) : '≈' + String(Math.round(n * 10) / 10).replace('.', ',')} × ${fmt(d.tamanho, d.unidade)}`;
}

// Onde guardar, pela categoria do produto
export function localPorCategoria(categoria) {
  if (['congelados'].includes(categoria)) return 'freezer';
  if (['carnes', 'frios e laticínios', 'hortifruti'].includes(categoria)) return 'geladeira';
  return 'armario';
}

const passo = (u) => (u === 'un' ? 1 : 0.1);
function fmt(q, u) {
  const n = Number(q);
  if (u === 'kg' && n < 1) return `${Math.round(n * 1000)} g`;
  if (u === 'L' && n < 1) return `${Math.round(n * 1000)} ml`;
  const s = Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100).replace('.', ',');
  return u === 'un' ? `${s} un` : `${s} ${u}`;
}

// ---------- entrada pela nota ----------

// Soma ao estoque o que veio numa nota (produto, conteúdo total na unidade do produto)
export async function darEntrada(linhas) {
  const { sb, estado } = ctx;
  if (!linhas.length) return;
  const ids = [...new Set(linhas.map((l) => l.produto.id))];
  const { data: atuais } = await sb.from('despensa_item').select('id, produto_id, quantidade').in('produto_id', ids);
  for (const id of ids) {
    const doProduto = linhas.filter((l) => l.produto.id === id);
    const soma = doProduto.reduce((t, l) => t + Number(l.conteudo || 0), 0);
    const p = doProduto[0].produto;
    // Tamanho de cada unidade (garrafa de 500 ml, pacote de 500 g), quando comprado em unidades inteiras
    const comUnidade = doProduto.find((l) => Number.isInteger(Number(l.quantidade)) && Number(l.quantidade) > 0 && Number(l.conteudo) > 0);
    const tamanho = comUnidade && p.unidade_base !== 'un' ? Number(comUnidade.conteudo) / Number(comUnidade.quantidade) : null;
    const atual = (atuais ?? []).find((a) => a.produto_id === id);
    if (atual) {
      await sb.from('despensa_item').update({ quantidade: Number(atual.quantidade) + soma, atualizado_em: new Date().toISOString(), ...(tamanho ? { tamanho } : {}) }).eq('id', atual.id);
    } else {
      await sb.from('despensa_item').insert({
        casa_id: estado.casaId, produto_id: id, texto: p.marca ? `${p.nome_canonico} · ${p.marca}` : p.nome_canonico,
        quantidade: soma, unidade: ['kg', 'L', 'un'].includes(p.unidade_base) ? p.unidade_base : 'un', local: localPorCategoria(p.categoria), tamanho,
      });
    }
  }
}

// ---------- baixa pelo cardápio ----------

const norm = (s) => ctx.normalizar(String(s ?? '').split(' · ')[0]);
function itemParaIngrediente(texto) {
  const n = norm(texto);
  return itens.find((d) => { const dn = norm(d.texto); return dn === n || dn.startsWith(n + ' ') || n.startsWith(dn + ' ') || dn.includes(n); });
}
const paraBase = (q, u) => (u === 'g' ? [q / 1000, 'kg'] : u === 'ml' ? [q / 1000, 'L'] : [q, u]);

// O que tem em casa (para o Cardápio priorizar)
export async function itensEmCasa() {
  await carregar();
  return itens.filter((d) => Number(d.quantidade) > 0);
}

// Quantos ingredientes da receita já estão em casa (em quantidade suficiente)
export function cobertura(ingredientes, vezes = 1) {
  const faltam = [];
  let tem = 0;
  for (const i of ingredientes) {
    const [q, u] = paraBase(Number(i.quantidade) * vezes, i.unidade);
    const d = itemParaIngrediente(i.texto);
    const suficiente = d && Number(d.quantidade) > 0 && (d.unidade !== u || Number(d.quantidade) >= q * 0.8);
    if (suficiente) tem++; else faltam.push(i.texto);
  }
  return { tem, total: ingredientes.length, faltam };
}

// Quanto falta comprar de cada ingrediente, descontando a despensa
export async function faltaComprar(ingredientes) {
  await carregar();
  return ingredientes.map((i) => {
    const [q, u] = paraBase(Number(i.quantidade), i.unidade);
    const d = itemParaIngrediente(i.texto);
    const tem = d && d.unidade === u ? Number(d.quantidade) : 0;
    return { ...i, quantidade: Math.max(0, Math.round((q - tem) * 100) / 100), unidade: u, tinha: tem };
  }).filter((i) => i.quantidade > 0);
}

// "Fiz as marmitas": tira os ingredientes da despensa e guarda as marmitas no freezer
export async function registrarPreparo(receita, vezes) {
  const { sb, estado } = ctx;
  await carregar();
  for (const i of receita.ingredientes) {
    const [q, u] = paraBase(Number(i.quantidade) * vezes, i.unidade);
    const d = itemParaIngrediente(i.texto);
    if (d && d.unidade === u) await sb.from('despensa_item').update({ quantidade: Math.max(0, Number(d.quantidade) - q), atualizado_em: new Date().toISOString() }).eq('id', d.id);
  }
  const qtd = Math.round(receita.marmitas * vezes);
  const r = await sb.from('marmita_estoque').insert({ casa_id: estado.casaId, receita_id: receita.id, nome: receita.nome, quantidade: qtd });
  if (r.error) throw r.error;
  return qtd;
}

// ---------- dados ----------

async function carregar() {
  const [ri, rm] = await Promise.all([
    ctx.sb.from('despensa_item').select('id, produto_id, texto, quantidade, unidade, local, minimo, validade, atualizado_em, tamanho').order('texto'),
    ctx.sb.from('marmita_estoque').select('id, receita_id, nome, quantidade, feita_em').gt('quantidade', 0).order('feita_em'),
  ]);
  if (ri.error) throw ri.error;
  itens = ri.data;
  marmitas = rm.data ?? [];
}

function ouvir() {
  if (canal) return;
  const atualizar = async () => { if ($('#tela-despensa')) { await carregar(); desenhar(); } };
  canal = ctx.sb.channel('despensa-da-casa')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'despensa_item' }, atualizar)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'marmita_estoque' }, atualizar)
    .subscribe();
}

function avisar(msg, ok = false) {
  const e = $('#aviso-despensa');
  if (!e) return;
  e.className = ok ? 'ok' : 'erro';
  e.textContent = msg;
  e.hidden = false;
  clearTimeout(avisar.t);
  avisar.t = setTimeout(() => { e.hidden = true; }, 5000);
}

async function atualizar(id, mudancas) {
  const d = itens.find((x) => x.id === id) ?? marmitas.find((x) => x.id === id);
  Object.assign(d, mudancas);
  desenhar();
  const tabela = itens.includes(d) ? 'despensa_item' : 'marmita_estoque';
  const r = await ctx.sb.from(tabela).update(tabela === 'despensa_item' ? { ...mudancas, atualizado_em: new Date().toISOString() } : mudancas).eq('id', id);
  if (r.error) { avisar('Não foi possível salvar.'); await carregar(); desenhar(); }
}

// ---------- telas ----------

export async function telaDespensa() {
  const { topo, ligarSair } = ctx;
  $('#conteudo').innerHTML = `<div id="tela-despensa" class="tela-coluna">${topo('O que tem em casa', 'Despensa')}
    <form class="adicionar" id="form-despensa" autocomplete="off">
      <input id="novo-despensa" placeholder="Adicionar: 1 kg arroz, 6 ovos…" maxlength="120" enterkeyhint="done">
      <button class="botao" type="submit" aria-label="Adicionar">+</button>
    </form>
    <p id="aviso-despensa" hidden></p>
    <div id="corpo-despensa"><div class="cartao"><p class="aviso">Carregando…</p></div></div></div>`;
  ligarSair();
  $('#form-despensa').onsubmit = async (ev) => {
    ev.preventDefault();
    const campo = $('#novo-despensa');
    const m = campo.value.trim().match(/^(\d+(?:[.,]\d+)?)\s*(kg|g|l|ml|un)?\s+(?:de\s+)?(.+)$/i);
    const [q, u, nome] = m ? [Number(m[1].replace(',', '.')), (m[2] ?? 'un').toLowerCase(), m[3]] : [1, 'un', campo.value.trim()];
    if (!nome) return;
    const [qb, ub] = paraBase(q, u === 'l' ? 'L' : u);
    const local = filtro.local !== 'todos' ? filtro.local : 'armario';
    campo.value = '';
    const r = await ctx.sb.from('despensa_item').insert({ casa_id: ctx.estado.casaId, texto: ctx.titulo(nome), quantidade: qb, unidade: ub, local });
    if (r.error) avisar('Não foi possível adicionar.');
    await carregar();
    desenhar();
  };
  try {
    await carregar();
    desenhar();
    ouvir();
  } catch (e) {
    $('#corpo-despensa').innerHTML = `<div class="cartao"><p class="erro">${ctx.esc(e.message)}</p></div>`;
  }
}

function desenhar() {
  const { esc } = ctx;
  const corpo = $('#corpo-despensa');
  if (!corpo) return;
  const hoje = new Date().toLocaleDateString('sv-SE');
  const emBreve = new Date(Date.now() + 4 * 864e5).toLocaleDateString('sv-SE');
  const acabando = (d) => d.minimo != null ? Number(d.quantidade) <= Number(d.minimo) : Number(d.quantidade) === 0;
  const vencendo = (d) => d.validade && d.validade <= emBreve;
  const termos = ctx.normalizar(filtro.busca).split(' ').filter(Boolean);
  const lista = itens.filter((d) => {
    if (!termos.every((t) => ctx.normalizar(d.texto).includes(t))) return false;
    if (filtro.local === 'acabando') return acabando(d);
    if (filtro.local === 'vencendo') return vencendo(d);
    return filtro.local === 'todos' || d.local === filtro.local;
  });
  const totalMarmitas = marmitas.reduce((t, m) => t + m.quantidade, 0);
  const nAcabando = itens.filter(acabando).length;
  const nVencendo = itens.filter(vencendo).length;

  corpo.innerHTML = `
    <section class="cartao freezer">
      <div class="meta-linha"><h2>❄️ Marmitas prontas</h2><p class="meta-numero"><b>${totalMarmitas}</b></p></div>
      ${marmitas.length ? `<ul class="semana">${marmitas.map((m) => {
        const dias = m.feita_em ? Math.round((Date.parse(hoje) - Date.parse(m.feita_em)) / 864e5) : 0;
        return `<li data-marmita="${m.id}">
          <span class="nome-receita">${esc(m.nome)}<span>feitas há ${dias} dia(s)${dias > 60 ? ' · ⚠ consumir logo' : ''}</span></span>
          <div class="passo"><button data-m="-1" aria-label="Comi uma">−</button><span>${m.quantidade}</span><button data-m="1" aria-label="Mais uma">+</button></div>
        </li>`;
      }).join('')}</ul>` : '<p class="aviso">Quando fizerem as marmitas, toquem em "Fiz as marmitas" no Cardápio: elas aparecem aqui e os ingredientes saem da despensa.</p>'}
    </section>
    <input type="search" class="busca" id="busca-despensa" placeholder="Buscar na despensa…" value="${esc(filtro.busca)}" autocomplete="off">
    <div class="chips" role="group">
      ${[['todos', 'Tudo'], ...LOCAIS, ['acabando', `⚠ Acabando${nAcabando ? ` (${nAcabando})` : ''}`], ['vencendo', `⏰ Vence logo${nVencendo ? ` (${nVencendo})` : ''}`]]
        .map(([k, rot]) => `<button class="chip" data-local="${k}" aria-pressed="${filtro.local === k}">${rot}</button>`).join('')}
    </div>
    ${nAcabando ? `<button class="botao secundario" id="acabando-lista">Mandar ${nAcabando} item(ns) acabando para a Lista</button>` : ''}
    <section class="cartao itens-lista">
      ${lista.length ? lista.map((d) => `<div class="item-despensa${acabando(d) ? ' acabando' : ''}" data-id="${d.id}">
        <div class="linha-item">
          <div class="texto-item">
            <span class="nome">${esc(d.texto)}</span>
            <span class="resumo">${LOCAIS.find(([k]) => k === d.local)?.[1] ?? ''}${d.validade ? ` · vence ${d.validade.slice(8, 10)}/${d.validade.slice(5, 7)}` : ''}${d.minimo != null ? ` · mínimo ${fmt(d.minimo, d.unidade)}` : ''}${vencendo(d) ? ' · ⏰' : ''}</span>
          </div>
          <button class="qtd-botao" data-abrir aria-expanded="${aberto === d.id}" aria-label="Usar ou repor ${esc(d.texto)}">${qtdTexto(d)}</button>
          <button class="remover" data-editar aria-label="Editar ${esc(d.texto)}">⋯</button>
        </div>
        ${aberto === d.id && porUnidadeDe(d) ? `<div class="painel-uso">
          <p class="rotulo-uso">Usei (${fmt(d.tamanho, d.unidade)} cada) · total ${fmt(d.quantidade, d.unidade)}</p>
          <div class="chips">${[1, 2, 6].map((v) => `<button class="chip" data-usar="${v * Number(d.tamanho)}">− ${v}</button>`).join('')}
            <button class="chip" data-usar="${Number(d.quantidade)}">Acabou</button></div>
          <p class="rotulo-uso">Comprei mais</p>
          <div class="chips">${[1, 6, 12].map((v) => `<button class="chip" data-usar="${-v * Number(d.tamanho)}">+ ${v}</button>`).join('')}</div>
          ${d.unidade === 'kg' ? `<p class="rotulo-uso">Ou em gramas</p>
          <div class="chips">${ATALHOS.kg.map((v) => `<button class="chip" data-usar="${v / 1000}">− ${v} g</button>`).join('')}</div>` : ''}
          <form class="outra-qtd" data-outra data-tamanho="${d.unidade === 'L' ? Number(d.tamanho) : ''}">
            <input name="v" inputmode="decimal" placeholder="Outra quantidade" aria-label="Quantidade">
            <span>${d.unidade === 'L' ? 'un' : 'g'}</span>
            <button class="botao secundario pequeno" name="usei" value="1">Usei</button>
            <button class="botao secundario pequeno" name="tenho" value="1">Tenho</button>
          </form>
        </div>` : aberto === d.id ? `<div class="painel-uso">
          <p class="rotulo-uso">Usei</p>
          <div class="chips">${ATALHOS[d.unidade].map((v) => `<button class="chip" data-usar="${emBase(d.unidade, v)}">− ${rotuloAtalho(d.unidade, v)}</button>`).join('')}
            <button class="chip" data-usar="${Number(d.quantidade)}">Acabou</button></div>
          <p class="rotulo-uso">Comprei / tenho mais</p>
          <div class="chips">${ATALHOS[d.unidade].map((v) => `<button class="chip" data-usar="${-emBase(d.unidade, v)}">+ ${rotuloAtalho(d.unidade, v)}</button>`).join('')}</div>
          <form class="outra-qtd" data-outra>
            <input name="v" inputmode="decimal" placeholder="Outra quantidade" aria-label="Quantidade">
            <span>${d.unidade === 'kg' ? 'g' : d.unidade === 'L' ? 'ml' : 'un'}</span>
            <button class="botao secundario pequeno" name="usei" value="1">Usei</button>
            <button class="botao secundario pequeno" name="tenho" value="1">Tenho</button>
          </form>
        </div>` : ''}
      </div>`).join('') : `<p class="aviso">${itens.length ? 'Nada aqui com esse filtro.' : 'Despensa vazia. As próximas notas fiscais dão entrada sozinhas.'}</p>`}
    </section>`;

  corpo.querySelectorAll('[data-local]').forEach((b) => { b.onclick = () => { filtro.local = b.dataset.local; desenhar(); }; });
  const itemDe = (el) => itens.find((x) => x.id === el.closest('[data-id]').dataset.id);
  const mudar = (d, q) => atualizar(d.id, { quantidade: Math.max(0, Math.round(q * 1000) / 1000) });
  corpo.querySelectorAll('[data-abrir]').forEach((b) => {
    b.onclick = () => { const d = itemDe(b); aberto = aberto === d.id ? null : d.id; desenhar(); };
  });
  corpo.querySelectorAll('[data-usar]').forEach((b) => {
    b.onclick = () => { const d = itemDe(b); mudar(d, Number(d.quantidade) - Number(b.dataset.usar)); };
  });
  corpo.querySelectorAll('[data-outra]').forEach((f) => {
    f.onsubmit = (ev) => {
      ev.preventDefault();
      const d = itemDe(f);
      const v = Number(String(f.v.value).replace(',', '.'));
      if (!(v >= 0)) return;
      const q = f.dataset.tamanho ? v * Number(f.dataset.tamanho) : emBase(d.unidade, v);
      mudar(d, ev.submitter?.name === 'tenho' ? q : Number(d.quantidade) - q);
      aberto = null;
    };
  });
  corpo.querySelectorAll('[data-m]').forEach((b) => {
    b.onclick = async () => {
      const m = marmitas.find((x) => x.id === b.closest('[data-marmita]').dataset.marmita);
      const q = Math.max(0, m.quantidade + Number(b.dataset.m));
      await atualizar(m.id, { quantidade: q });
      if (q === 0) { marmitas = marmitas.filter((x) => x.id !== m.id); desenhar(); }
    };
  });
  corpo.querySelectorAll('[data-editar]').forEach((b) => { b.onclick = () => telaEditar(b.closest('[data-id]').dataset.id); });
  const busca = $('#busca-despensa');
  busca.oninput = () => {
    filtro.busca = busca.value;
    const pos = busca.selectionStart;
    desenhar();
    const novo = $('#busca-despensa');
    novo.focus();
    novo.setSelectionRange(pos, pos);
  };
  $('#acabando-lista')?.addEventListener('click', async () => {
    const { data: naLista } = await ctx.sb.from('lista_item').select('texto').eq('comprado', false);
    const ja = new Set((naLista ?? []).map((i) => norm(i.texto)));
    const novos = itens.filter(acabando).filter((d) => !ja.has(norm(d.texto)));
    if (novos.length) {
      const r = await ctx.sb.from('lista_item').insert(novos.map((d) => ({ casa_id: ctx.estado.casaId, texto: d.texto.split(' · ')[0] })));
      if (r.error) { avisar('Não foi possível enviar.'); return; }
    }
    avisar(`${novos.length} item(ns) enviados para a Lista.`, true);
  });
}

function telaEditar(id) {
  const { esc, topo, ligarSair } = ctx;
  const d = itens.find((x) => x.id === id);
  $('#conteudo').innerHTML = `<div id="tela-despensa" class="tela-coluna">${topo('', esc(d.texto))}
    <form class="cartao" id="form-item">
      <label>Nome<input name="texto" maxlength="120" value="${esc(d.texto)}"></label>
      <div class="duas">
        <label>Quantidade<input name="quantidade" inputmode="decimal" value="${String(Number(d.quantidade)).replace('.', ',')}"></label>
        <label>Unidade<select name="unidade">${['kg', 'L', 'un'].map((u) => `<option ${u === d.unidade ? 'selected' : ''}>${u}</option>`).join('')}</select></label>
      </div>
      <label>Onde fica<select name="local">${LOCAIS.map(([k, rot]) => `<option value="${k}" ${k === d.local ? 'selected' : ''}>${rot}</option>`).join('')}</select></label>
      <label>Avisar quando ficar abaixo de (opcional)<input name="minimo" inputmode="decimal" value="${d.minimo != null ? String(Number(d.minimo)).replace('.', ',') : ''}"></label>
      <label>Validade (opcional)<input name="validade" type="date" value="${d.validade ?? ''}"></label>
      <button class="botao" type="submit">Salvar</button>
    </form>
    <button class="botao secundario perigo" id="apagar">Tirar da despensa</button>
    <button class="link" id="voltar">← Voltar</button>
    <p id="aviso-despensa" hidden></p></div>`;
  ligarSair();
  $('#voltar').onclick = telaDespensa;
  $('#apagar').onclick = async () => {
    if (!confirm(`Tirar "${d.texto}" da despensa?`)) return;
    await ctx.sb.from('despensa_item').delete().eq('id', id);
    telaDespensa();
  };
  $('#form-item').onsubmit = async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    const num = (v) => (v.trim() === '' ? null : Number(v.replace(',', '.')));
    const r = await ctx.sb.from('despensa_item').update({
      texto: f.texto.value.trim() || d.texto, quantidade: Math.max(0, num(f.quantidade.value) ?? 0), unidade: f.unidade.value,
      local: f.local.value, minimo: num(f.minimo.value), validade: f.validade.value || null, atualizado_em: new Date().toISOString(),
    }).eq('id', id);
    if (r.error) { avisar('Não foi possível salvar: ' + r.error.message); return; }
    telaDespensa();
  };
}
