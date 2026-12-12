// Gastos: quanto a casa gastou por mês, por mercado e por categoria, a partir das notas fiscais,
// e quanto economizou (descontos no caixa e preços abaixo do mais caro já visto).

import { logoDaRede, ICONE_CATEGORIA } from './ofertas.js?v=11';

let ctx;
export function configurarGastos(c) { ctx = c; }

const $ = (sel) => document.querySelector(sel);
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
let notas = [];
let precos = [];
let mes = new Date().toLocaleDateString('sv-SE').slice(0, 7); // AAAA-MM

const doMes = (data, m = mes) => String(data).slice(0, 7) === m;
function mesRelativo(m, delta) {
  const [a, mm] = m.split('-').map(Number);
  const d = new Date(a, mm - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
const nomeMes = (m) => `${MESES[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const totalNota = (n) => Number(n.total ?? (Number(n.valor_bruto ?? 0) - Number(n.desconto ?? 0)));

async function carregar() {
  const desde = mesRelativo(new Date().toLocaleDateString('sv-SE').slice(0, 7), -11) + '-01';
  const [rn, rp] = await Promise.all([
    ctx.sb.from('nota_fiscal').select('id, data_compra, total, valor_bruto, desconto, mercado_id, numero').gte('data_compra', desde).order('data_compra', { ascending: false }),
    ctx.sb.from('preco').select('id, nota_id, produto_id, mercado_id, data_preco, preco_pago, conteudo, preco_normalizado, desconto, texto_original'),
  ]);
  if (rn.error) throw rn.error;
  notas = rn.data;
  precos = rp.data ?? [];
}

export async function telaGastos() {
  const { topo, ligarSair } = ctx;
  $('#conteudo').innerHTML = `<div id="tela-gastos" class="tela-coluna">${topo('Pelas notas fiscais', 'Gastos')}
    <div id="corpo-gastos"><div class="cartao"><p class="aviso">Carregando…</p></div></div>
    <button class="link" id="voltar">← Voltar para Preços</button></div>`;
  ligarSair();
  $('#voltar').onclick = ctx.telaPrecos;
  try {
    await carregar();
    desenhar();
  } catch (e) {
    $('#corpo-gastos').innerHTML = `<div class="cartao"><p class="erro">${ctx.esc(e.message)}</p></div>`;
  }
}

// Resumo do mês para o cartão da aba Preços
export async function resumoDoMes() {
  if (!notas.length) await carregar();
  const atual = new Date().toLocaleDateString('sv-SE').slice(0, 7);
  return { mes: nomeMes(atual), total: notas.filter((n) => doMes(n.data_compra, atual)).reduce((t, n) => t + totalNota(n), 0) };
}

function barras(linhas, total) {
  const { esc, brl } = ctx;
  const maior = Math.max(...linhas.map((l) => l.valor), 1);
  return `<ul class="barras">${linhas.map((l) => `<li>
    <div class="barra-rotulo">${l.rotulo}<span>${brl(l.valor)}${total ? ` · ${Math.round((l.valor / total) * 100)}%` : ''}</span></div>
    <div class="barra-fundo"><span style="width:${Math.max(2, (l.valor / maior) * 100)}%"></span></div>
    ${l.extra ? `<p class="aviso">${esc(l.extra)}</p>` : ''}
  </li>`).join('')}</ul>`;
}

function desenhar() {
  const { esc, brl, estado } = ctx;
  const corpo = $('#corpo-gastos');
  const doMesAtual = notas.filter((n) => doMes(n.data_compra));
  const total = doMesAtual.reduce((t, n) => t + totalNota(n), 0);
  const anterior = notas.filter((n) => doMes(n.data_compra, mesRelativo(mes, -1))).reduce((t, n) => t + totalNota(n), 0);
  const variacao = anterior ? Math.round(((total - anterior) / anterior) * 100) : null;
  const descontos = doMesAtual.reduce((t, n) => t + Number(n.desconto ?? 0), 0);

  // Por mercado (rede)
  const rede = (id) => estado.mercados.find((m) => m.id === id)?.rede ?? 'Outro';
  const porRede = new Map();
  for (const n of doMesAtual) porRede.set(rede(n.mercado_id), (porRede.get(rede(n.mercado_id)) ?? 0) + totalNota(n));
  const linhasRede = [...porRede.entries()].sort((a, b) => b[1] - a[1]).map(([r, v]) => {
    const logo = logoDaRede(r);
    return { rotulo: logo ? `<img class="logo-mini" referrerpolicy="no-referrer" src="${esc(logo)}" alt="${esc(r)}">` : esc(r), valor: v };
  });

  // Por categoria: itens acompanhados das notas do mês; o resto da nota vira "não acompanhados"
  const idsNotas = new Set(doMesAtual.map((n) => n.id));
  const itensMes = precos.filter((p) => idsNotas.has(p.nota_id));
  const porCat = new Map();
  for (const p of itensMes) {
    const cat = estado.produtos.find((x) => x.id === p.produto_id)?.categoria ?? 'outros';
    porCat.set(cat, (porCat.get(cat) ?? 0) + Number(p.preco_pago));
  }
  const acompanhados = [...porCat.values()].reduce((t, v) => t + v, 0);
  const linhasCat = [...porCat.entries()].sort((a, b) => b[1] - a[1])
    .map(([c, v]) => ({ rotulo: `${ICONE_CATEGORIA[c] ?? '🛒'} ${esc(ctx.titulo(c))}`, valor: v }));
  if (total - acompanhados > 0.5) linhasCat.push({ rotulo: '📦 Não acompanhados', valor: total - acompanhados, extra: 'Itens desmarcados na conferência da nota (utensílios, etc.).' });

  // Economia: preço pago abaixo do mais caro já registrado para o mesmo produto (por kg/L/un)
  let economia = 0;
  const maisCaro = new Map();
  for (const p of precos) if (p.preco_normalizado) maisCaro.set(p.produto_id, Math.max(maisCaro.get(p.produto_id) ?? 0, Number(p.preco_normalizado)));
  for (const p of itensMes) {
    const max = maisCaro.get(p.produto_id);
    if (max && p.preco_normalizado && Number(p.conteudo) > 0) economia += (max - Number(p.preco_normalizado)) * Number(p.conteudo);
  }

  // Últimos 6 meses
  const meses = Array.from({ length: 6 }, (_, i) => mesRelativo(mes, i - 5));
  const totais = meses.map((m) => notas.filter((n) => doMes(n.data_compra, m)).reduce((t, n) => t + totalNota(n), 0));
  const topo6 = Math.max(...totais, 1);

  corpo.innerHTML = `
    <div class="seletor-mes">
      <button class="botao secundario pequeno" data-mes="-1" aria-label="Mês anterior">‹</button>
      <strong>${nomeMes(mes)}</strong>
      <button class="botao secundario pequeno" data-mes="1" aria-label="Próximo mês" ${mes >= new Date().toLocaleDateString('sv-SE').slice(0, 7) ? 'disabled' : ''}>›</button>
    </div>
    <section class="cartao destaque-gasto">
      <p class="rotulo">Gasto no mês</p>
      <p class="valor-grande">${brl(total)}</p>
      <p class="aviso">${doMesAtual.length} compra(s)${variacao != null ? ` · ${variacao > 0 ? '▲' : '▼'} ${Math.abs(variacao)}% em relação a ${MESES[Number(mesRelativo(mes, -1).slice(5, 7)) - 1]}` : ''}</p>
      ${descontos > 0.01 || economia > 0.5 ? `<div class="economia">
        ${descontos > 0.01 ? `<p>💸 Descontos no caixa: <b>${brl(descontos)}</b></p>` : ''}
        ${economia > 0.5 ? `<p>📉 Pagaram <b>${brl(economia)}</b> a menos que o preço mais alto já registrado desses produtos</p>` : ''}
      </div>` : ''}
    </section>
    <section class="cartao"><h2>Últimos 6 meses</h2>
      <div class="colunas">${meses.map((m, i) => `<div class="coluna${m === mes ? ' atual' : ''}"><span class="col-valor">${totais[i] ? brl(totais[i]).replace(/,\d\d$/, '') : ''}</span><div class="col-barra" style="height:${Math.max(3, (totais[i] / topo6) * 100)}%"></div><span class="col-mes">${MESES[Number(m.slice(5, 7)) - 1].slice(0, 3)}</span></div>`).join('')}</div>
    </section>
    ${doMesAtual.length ? `
    <section class="cartao"><h2>Por mercado</h2>${barras(linhasRede, total)}</section>
    <section class="cartao"><h2>Por categoria</h2>${barras(linhasCat, total)}</section>
    <section class="cartao"><h2>Compras do mês</h2>
      <ul class="lista">${doMesAtual.map((n) => `<li><button class="linha-nota" data-nota="${n.id}">
        <span><span class="nome">${esc(rede(n.mercado_id))}</span><span class="detalhe">${ctx.dataBR(n.data_compra)} · ${precos.filter((p) => p.nota_id === n.id).length} itens${Number(n.desconto) > 0 ? ` · desconto ${brl(Number(n.desconto))}` : ''}</span></span>
        <span class="valor">${brl(totalNota(n))}</span></button>
        <div class="itens-nota" data-itens="${n.id}" hidden></div></li>`).join('')}</ul>
    </section>` : '<div class="cartao"><p class="aviso">Nenhuma nota neste mês.</p></div>'}`;

  corpo.querySelectorAll('[data-mes]').forEach((b) => { b.onclick = () => { mes = mesRelativo(mes, Number(b.dataset.mes)); desenhar(); }; });
  corpo.querySelectorAll('[data-nota]').forEach((b) => {
    b.onclick = () => {
      const caixa = corpo.querySelector(`[data-itens="${b.dataset.nota}"]`);
      if (caixa.hidden) {
        caixa.innerHTML = precos.filter((p) => p.nota_id === b.dataset.nota).sort((x, y) => y.preco_pago - x.preco_pago)
          .map((p) => `<p class="item-gasto"><span>${esc(ctx.nomeProduto(estado.produtos.find((x) => x.id === p.produto_id)) || p.texto_original)}</span><span>${brl(Number(p.preco_pago))}</span></p>`).join('') || '<p class="aviso">Sem itens acompanhados.</p>';
      }
      caixa.hidden = !caixa.hidden;
    };
  });
}
