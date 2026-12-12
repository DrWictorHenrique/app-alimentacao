// Telas de importação: nota fiscal pelo QR Code e encartes de ofertas.
// Recebe do app.js o cliente do Supabase e as funções de apoio (ctx).

let ctx;
export function configurarImportacao(c) { ctx = c; }

const $ = (sel) => document.querySelector(sel);
const FUNCOES_QR = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/+esm';

// ---------- apoio ----------

function erroNaTela(msg) {
  const e = $('#erro');
  if (!e) return;
  e.textContent = msg;
  e.hidden = !msg;
}

async function chamarFuncao(nome, corpo) {
  const { data, error } = await ctx.sb.functions.invoke(nome, { body: corpo });
  if (error) {
    let msg = error.message;
    try { msg = (await error.context.json()).erro ?? msg; } catch { /* mantém a mensagem */ }
    throw new Error(msg);
  }
  return data;
}

async function hashArquivo(buffer) {
  const d = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function paraBase64(arquivo) {
  return new Promise((ok, falha) => {
    const leitor = new FileReader();
    leitor.onload = () => ok(String(leitor.result).split(',')[1]);
    leitor.onerror = () => falha(leitor.error);
    leitor.readAsDataURL(arquivo);
  });
}

const dataCurta = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '—');
const ignorarRepetido = (r) => { if (r.error && r.error.code !== '23505') throw r.error; };

// Preço por kg, L ou un de uma oferta lida no encarte
function precoBase(item) {
  if (['kg', 'L', 'un'].includes(item.preco_por)) return { valor: item.preco, base: item.preco_por };
  const fator = { g: 0.001, ml: 0.001, kg: 1, L: 1, un: 1 }[item.conteudo_unidade];
  const base = { g: 'kg', kg: 'kg', ml: 'L', L: 'L', un: 'un' }[item.conteudo_unidade];
  if (!fator || !(item.conteudo_valor > 0)) return null;
  return { valor: item.preco / (item.conteudo_valor * fator), base };
}

// ======================================================================
// NOTA FISCAL
// ======================================================================

let fluxo = null;
function pararCamera() {
  fluxo?.getTracks().forEach((t) => t.stop());
  fluxo = null;
}

export async function telaLerNota() {
  const { topo, ligarSair, telaPrecos } = ctx;
  $('#conteudo').innerHTML = `${topo('Aponte a câmera para o QR Code da nota', 'Ler nota fiscal')}
    <div class="cartao">
      <video id="camera" class="camera" playsinline muted></video>
      <p class="aviso" id="status">Abrindo a câmera…</p>
      <label class="botao secundario arquivo">Tirar foto do QR Code
        <input type="file" accept="image/*" capture="environment" id="foto-qr" hidden></label>
      <label class="botao secundario arquivo">QR cortado? Foto ou PDF da nota inteira
        <input type="file" accept="image/*,application/pdf" multiple id="foto-nota" hidden></label>
      <p class="aviso">Pode mandar várias fotos se o cupom for comprido. A IA lê os itens direto da foto.</p>
      <label>Ou cole o link da nota<input id="link-nota" inputmode="url" placeholder="http://www.fazenda.pr.gov.br/nfce/qrcode?p=…"></label>
      <button class="botao" id="usar-link">Ler link</button>
      <p class="erro" id="erro" hidden></p>
    </div>
    <button class="link" id="voltar">← Voltar para Preços</button>`;
  ligarSair();
  $('#voltar').onclick = () => { pararCamera(); telaPrecos(); };
  $('#usar-link').onclick = () => { const v = $('#link-nota').value.trim(); if (v) processarLink(v); };

  let jsQR;
  // A foto da nota funciona mesmo se o leitor de QR não carregar
  $('#foto-nota').onchange = (ev) => lerFotosDaNota([...(ev.target.files ?? [])], jsQR);
  try {
    jsQR = (await import(FUNCOES_QR)).default;
  } catch {
    $('#status').textContent = 'Não foi possível carregar o leitor de QR Code. Cole o link da nota.';
    return;
  }

  $('#foto-qr').onchange = async (ev) => {
    const arquivo = ev.target.files?.[0];
    if (!arquivo) return;
    $('#status').textContent = 'Procurando o QR Code na foto…';
    const texto = await lerQrDeFoto(arquivo, jsQR);
    if (texto) processarLink(texto);
    else $('#status').textContent = 'Não encontrei o QR Code na foto. Tente mais de perto e com boa luz.';
  };

  await iniciarCamera(jsQR, processarLink);
}

// Reduz a foto (cupom longo fica legível a 2400 px) e devolve em base64
async function prepararImagem(arquivo) {
  const bmp = await createImageBitmap(arquivo);
  const escala = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * escala);
  canvas.height = Math.round(bmp.height * escala);
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
  const url = canvas.toDataURL('image/jpeg', 0.85);
  return { mime: 'image/jpeg', base64: url.split(',')[1] };
}

async function lerFotosDaNota(arquivos, jsQR) {
  if (!arquivos.length) return;
  pararCamera();
  erroNaTela('');
  const status = $('#status');
  if (arquivos.length > 6) { erroNaTela('Mande no máximo 6 fotos.'); return; }
  try {
    // Primeiro tenta o QR Code nas fotos: é mais exato e não gasta IA
    if (jsQR) {
      for (const a of arquivos.filter((f) => f.type.startsWith('image/'))) {
        status.textContent = 'Procurando o QR Code…';
        const texto = await lerQrDeFoto(a, jsQR);
        if (texto && /fazenda\.pr\.gov\.br\/nfce/i.test(texto)) { processarLink(texto); return; }
      }
    }
    status.textContent = 'Lendo a nota pela foto… (até 1 minuto)';
    const enviados = await Promise.all(arquivos.map(async (a) => (a.type === 'application/pdf'
      ? { mime: 'application/pdf', base64: await paraBase64(a) }
      : prepararImagem(a))));
    const dados = await chamarFuncao('ler-nfce', { arquivos: enviados });
    telaConferirNota(dados);
  } catch (e) {
    erroNaTela('Não foi possível ler a foto: ' + e.message);
    status.textContent = '';
  }
}

async function iniciarCamera(jsQR, aoLer) {
  const video = $('#camera');
  try {
    fluxo = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
  } catch {
    video.hidden = true;
    $('#status').textContent = 'Câmera indisponível. Use a foto ou cole o link.';
    return;
  }
  video.srcObject = fluxo;
  await video.play().catch(() => {});
  $('#status').textContent = 'Procurando o QR Code…';
  const canvas = document.createElement('canvas');
  const c2d = canvas.getContext('2d', { willReadFrequently: true });
  const passo = () => {
    if (!fluxo || !document.body.contains(video)) { pararCamera(); return; }
    if (video.readyState >= 2 && video.videoWidth) {
      const escala = Math.min(1, 900 / Math.max(video.videoWidth, video.videoHeight));
      canvas.width = Math.round(video.videoWidth * escala);
      canvas.height = Math.round(video.videoHeight * escala);
      c2d.drawImage(video, 0, 0, canvas.width, canvas.height);
      const img = c2d.getImageData(0, 0, canvas.width, canvas.height);
      const qr = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
      if (qr?.data) { pararCamera(); aoLer(qr.data); return; }
    }
    setTimeout(passo, 150);
  };
  passo();
}

async function lerQrDeFoto(arquivo, jsQR) {
  const bmp = await createImageBitmap(arquivo);
  const canvas = document.createElement('canvas');
  const c2d = canvas.getContext('2d', { willReadFrequently: true });
  for (const lado of [1600, 1100, 800, 2400]) {
    const escala = Math.min(1, lado / Math.max(bmp.width, bmp.height));
    canvas.width = Math.round(bmp.width * escala);
    canvas.height = Math.round(bmp.height * escala);
    c2d.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const img = c2d.getImageData(0, 0, canvas.width, canvas.height);
    const qr = jsQR(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' });
    if (qr?.data) return qr.data;
  }
  return null;
}

async function processarLink(texto) {
  pararCamera();
  erroNaTela('');
  const status = $('#status');
  if (!/fazenda\.pr\.gov\.br\/nfce/i.test(texto)) {
    erroNaTela('Esse QR Code não é de uma nota fiscal do Paraná.');
    return;
  }
  if (status) status.textContent = 'Consultando a nota na SEFAZ e reconhecendo os produtos… (até 30 s)';
  try {
    const dados = await chamarFuncao('ler-nfce', { url: texto });
    telaConferirNota(dados);
  } catch (e) {
    erroNaTela('Não foi possível ler a nota: ' + e.message);
    if (status) status.textContent = '';
  }
}

// Tenta adivinhar a rede e o bairro pela razão social e pelo endereço da nota
function adivinharLoja(nota) {
  // Razão social -> rede (Sendas é o Assaí; Irmãos Muffato; Condor Super Center…)
  const redes = [['muffato', 'Muffato'], ['condor', 'Condor'], ['carrefour', 'Carrefour'], ['sendas', 'Assaí Atacadista'], ['assai', 'Assaí Atacadista'],
    ['festval', 'Festval'], ['angeloni', 'Angeloni'], ['atacadao', 'Atacadão'], ['big', 'Big'], ['mercadorama', 'Mercadorama'], ['nacional', 'Nacional']];
  const nome = (nota.emitente ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const rede = redes.find(([k]) => nome.includes(k))?.[1] ?? nota.emitente ?? 'Mercado';
  const partes = (nota.endereco ?? '').split(',').map((p) => p.trim()).filter(Boolean);
  const bairro = partes.length >= 3 ? partes[partes.length - 3] : '';
  return { rede, unidade: bairro };
}

let notaAtual = null;

function telaConferirNota(d) {
  const { esc, brl, topo, ligarSair, telaPrecos, estado } = ctx;
  notaAtual = d;
  if (d.ja_importada) {
    $('#conteudo').innerHTML = `${topo(d.nota.emitente ?? '', 'Nota já importada')}
      <div class="cartao"><p class="aviso">Esta nota (nº ${esc(d.nota.numero)}) já foi salva antes. Nada foi alterado.</p></div>
      <button class="botao" id="voltar">Voltar para Preços</button>`;
    ligarSair();
    $('#voltar').onclick = telaPrecos;
    return;
  }

  const palpite = adivinharLoja(d.nota);
  // Sem CNPJ cadastrado: sugere a loja já cadastrada da mesma rede (pelo endereço, se der), em vez de criar outra
  const norm = (t) => ctx.normalizar(t);
  const mesmaRede = estado.mercados.filter((m) => norm(m.rede) === norm(palpite.rede));
  const sugerida = d.mercado ?? mesmaRede.find((m) => m.endereco && norm(d.nota.endereco ?? '').includes(norm(m.endereco).split(',')[0].replace(/^(av|r|rua|avenida)\.? /, ''))) ?? mesmaRede[0] ?? null;
  const opcoesLoja = estado.mercados.map((m) =>
    `<option value="${m.id}" ${sugerida?.id === m.id ? 'selected' : ''}>${esc(m.rede)} · ${esc(m.unidade)}</option>`).join('');

  const itensHtml = d.itens.map((item, i) => {
    const s = item.sugestao ?? {};
    const conhecido = !!item.produto;
    const nome = item.produto?.nome_canonico ?? ctx.titulo(s.nome_canonico ?? '');
    const marca = item.produto ? (item.produto.marca ?? '') : (s.marca ?? '');
    const base = item.produto?.unidade_base ?? s.unidade_base ?? (item.unidade === 'KG' ? 'kg' : 'un');
    const porKg = item.unidade === 'KG';
    const conteudo = porKg ? 1 : (item.conteudo_por_unidade ?? s.conteudo_por_unidade ?? 1);
    const acompanhar = conhecido || s.alimento === true || ['higiene', 'limpeza'].includes(s.categoria); // utensílios ficam desmarcados
    return `
      <div class="item-nota" data-i="${i}">
        <label class="linha-check">
          <input type="checkbox" data-campo="acompanhar" ${acompanhar ? 'checked' : ''}>
          <span class="nome">${esc(item.descricao)}</span>
          <span class="valor">${brl(item.valor_total)}</span>
        </label>
        <p class="detalhe">${String(item.quantidade).replace('.', ',')} ${esc(item.unidade)} × ${brl(item.valor_unitario)}${conhecido ? ' · produto já conhecido' : ''}</p>
        <div class="campos" ${acompanhar ? '' : 'hidden'}>
          <label>Produto<input data-campo="nome" list="lista-produtos" value="${esc(nome)}"></label>
          <label>Marca<input data-campo="marca" list="lista-marcas" value="${esc(marca)}"></label>
          <label>Medida<select data-campo="base" ${conhecido ? 'disabled' : ''}>
            ${['kg', 'L', 'un'].map((b) => `<option ${b === base ? 'selected' : ''}>${b}</option>`).join('')}</select></label>
          <label>${porKg ? 'Vendido por kg' : 'Conteúdo de 1 un.'}<input data-campo="conteudo" inputmode="decimal" value="${String(conteudo).replace('.', ',')}" ${porKg ? 'disabled' : ''}></label>
          <label>Desconto (R$)<input data-campo="desconto" inputmode="decimal" value="0"></label>
        </div>
        <p class="calculo" data-calc></p>
      </div>`;
  }).join('');

  $('#conteudo').innerHTML = `${topo(`${d.nota.emitente ?? ''} · nº ${d.nota.numero ?? ''}`, 'Conferir nota')}
    <section class="cartao">
      <div class="duas">
        <div><h2>Data</h2><p class="nome">${dataCurta(d.nota.emissao)}</p></div>
        <div><h2>Total pago</h2><p class="nome">${brl(d.nota.valor_pago ?? 0)}</p></div>
      </div>
      <label>Loja<select id="loja">${opcoesLoja}<option value="nova" ${sugerida ? '' : 'selected'}>Nova loja…</option></select></label>
      ${!d.mercado && sugerida ? '<p class="aviso">Loja sugerida pela rede: confira se é esta mesma.</p>' : ''}
      <div class="duas" id="nova-loja" ${sugerida ? 'hidden' : ''}>
        <label>Rede<input id="nova-rede" value="${esc(palpite.rede)}"></label>
        <label>Unidade (bairro)<input id="nova-unidade" value="${esc(palpite.unidade)}"></label>
      </div>
      <p class="aviso">${esc(d.nota.endereco ?? '')}</p>
      ${d.nota.origem === 'foto' ? `<p class="erro">Lida pela foto: confira os valores. Soma dos itens: ${brl(d.itens.reduce((t, i) => t + Number(i.valor_total || 0), 0))}${d.nota.valor_bruto ? ` · total da nota: ${brl(d.nota.valor_bruto)}` : ''}.${d.nota.emissao ? '' : ' Data não lida: será usada a de hoje.'}</p>` : ''}
    </section>
    ${d.nota.desconto > 0 ? `
    <section class="cartao destaque">
      <p class="nome">Desconto da nota: ${brl(d.nota.desconto)}</p>
      <p class="aviso" id="resumo-desconto"></p>
      <p class="aviso">A SEFAZ não diz em quais itens foi o desconto. Informe em cada item, se souber, ou divida pelo valor dos itens marcados.</p>
      <button class="botao secundario" id="dividir">Dividir proporcionalmente</button>
    </section>` : ''}
    <section class="cartao">
      <h2>Itens · marque os que entram no histórico de preços</h2>
      <datalist id="lista-produtos">${[...new Set(estado.produtos.map((p) => p.nome_canonico))].map((n) => `<option value="${esc(n)}"></option>`).join('')}</datalist>
      <datalist id="lista-marcas">${[...new Set(estado.produtos.map((p) => p.marca).filter(Boolean))].map((m) => `<option value="${esc(m)}"></option>`).join('')}</datalist>
      ${itensHtml}
    </section>
    <p class="erro" id="erro" hidden></p>
    <button class="botao" id="salvar">Salvar nota</button>
    <button class="link" id="voltar">Cancelar</button>`;
  ligarSair();

  $('#voltar').onclick = telaPrecos;
  $('#loja').onchange = () => { $('#nova-loja').hidden = $('#loja').value !== 'nova'; };
  document.querySelectorAll('.item-nota').forEach((el) => {
    el.addEventListener('input', () => atualizarItem(el));
    el.addEventListener('change', () => atualizarItem(el));
    atualizarItem(el);
  });
  if ($('#dividir')) $('#dividir').onclick = dividirDesconto;
  $('#salvar').onclick = salvarNota;
}

function lerItem(el) {
  const { numero } = ctx;
  const item = notaAtual.itens[Number(el.dataset.i)];
  const campo = (c) => el.querySelector(`[data-campo="${c}"]`);
  const porKg = item.unidade === 'KG';
  const porUnidade = porKg ? 1 : numero(campo('conteudo').value);
  const desconto = numero(campo('desconto').value) || 0;
  return {
    item,
    acompanhar: campo('acompanhar').checked,
    nome: campo('nome').value.trim(),
    marca: campo('marca').value.trim(),
    base: campo('base').value,
    porUnidade,
    desconto,
    conteudoTotal: item.quantidade * porUnidade,
    pago: Math.max(0, item.valor_total - desconto),
  };
}

function atualizarItem(el) {
  const { brl } = ctx;
  const v = lerItem(el);
  el.querySelector('.campos').hidden = !v.acompanhar;
  const calc = el.querySelector('[data-calc]');
  calc.textContent = v.acompanhar && v.conteudoTotal > 0 && v.nome
    ? `${ctx.titulo(v.nome)}${v.marca ? ' · ' + v.marca : ''} = ${brl(v.pago / v.conteudoTotal)} por ${v.base}${v.desconto ? ` (com ${brl(v.desconto)} de desconto)` : ''}`
    : '';
  const resumo = $('#resumo-desconto');
  if (resumo) {
    const soma = [...document.querySelectorAll('.item-nota')].reduce((t, e) => t + lerItem(e).desconto, 0);
    resumo.textContent = `Distribuído nos itens: ${brl(soma)} de ${brl(notaAtual.nota.desconto)}`;
  }
}

function dividirDesconto() {
  const els = [...document.querySelectorAll('.item-nota')].filter((e) => lerItem(e).acompanhar);
  const total = els.reduce((t, e) => t + lerItem(e).item.valor_total, 0);
  if (!total) return;
  let restante = Math.round(notaAtual.nota.desconto * 100);
  els.forEach((e, idx) => {
    const v = lerItem(e);
    const centavos = idx === els.length - 1 ? restante : Math.round((notaAtual.nota.desconto * v.item.valor_total / total) * 100);
    restante -= centavos;
    e.querySelector('[data-campo="desconto"]').value = (centavos / 100).toFixed(2).replace('.', ',');
    atualizarItem(e);
  });
}

async function salvarNota() {
  const { sb, estado, acharProduto, carregarProdutos, carregarMercados, brl, topo, ligarSair, telaPrecos } = ctx;
  const botao = $('#salvar');
  erroNaTela('');
  const itens = [...document.querySelectorAll('.item-nota')].map(lerItem).filter((v) => v.acompanhar);
  const invalido = itens.find((v) => !v.nome || !(v.conteudoTotal > 0));
  if (invalido) { erroNaTela(`Confira o produto e o conteúdo de "${invalido.item.descricao}".`); return; }
  botao.disabled = true;
  botao.textContent = 'Salvando…';
  const { nota } = notaAtual;

  try {
    // 1. Loja
    let mercadoId = $('#loja').value;
    if (mercadoId === 'nova') {
      const r = await sb.from('mercado').insert({
        casa_id: estado.casaId,
        rede: $('#nova-rede').value.trim() || 'Mercado',
        unidade: $('#nova-unidade').value.trim() || '—',
        endereco: nota.endereco,
        cnpj: nota.cnpj,
      }).select('id').single();
      if (r.error) throw r.error;
      mercadoId = r.data.id;
    } else if (nota.cnpj && !estado.mercados.find((m) => m.id === mercadoId)?.cnpj) {
      ignorarRepetido(await sb.from('mercado').update({ cnpj: nota.cnpj }).eq('id', mercadoId));
    }

    // 2. Nota
    const rNota = await sb.from('nota_fiscal').insert({
      casa_id: estado.casaId,
      mercado_id: mercadoId,
      chave_nfce: nota.chave,
      numero: nota.numero,
      data_compra: nota.emissao ?? new Date().toISOString(),
      total: nota.valor_pago,
      valor_bruto: nota.valor_bruto,
      desconto: nota.desconto ?? 0,
      origem: nota.origem ?? 'qr',
      url_consulta: nota.url,
    }).select('id').single();
    if (rNota.error) {
      if (rNota.error.code === '23505') throw new Error('Esta nota já foi salva antes.');
      throw rNota.error;
    }

    // 3. Produtos, apelidos e preços
    const precos = [];
    for (const v of itens) {
      // Produto já reconhecido pela nota e não alterado na conferência: usa o mesmo
      const conhecido = v.item.produto;
      const inalterado = conhecido && ctx.normalizar(conhecido.nome_canonico) === ctx.normalizar(v.nome)
        && ctx.normalizar(conhecido.marca) === ctx.normalizar(v.marca);
      let produto = inalterado ? conhecido : acharProduto(v.nome, v.marca);
      if (!produto) {
        const r = await sb.from('produto').insert({
          casa_id: estado.casaId,
          nome_canonico: v.nome,
          marca: v.marca || null,
          unidade_base: v.base,
          categoria: v.item.sugestao?.categoria ?? null,
        }).select('id, nome_canonico, marca, unidade_base, categoria').single();
        if (r.error) throw r.error;
        produto = r.data;
        estado.produtos.push(produto);
      }
      ignorarRepetido(await sb.from('produto_alias').insert({
        casa_id: estado.casaId,
        produto_id: produto.id,
        texto_original: v.item.descricao,
        mercado_id: mercadoId,
        codigo_mercado: v.item.codigo,
        conteudo_por_unidade: v.porUnidade,
      }));
      precos.push({
        casa_id: estado.casaId,
        produto_id: produto.id,
        mercado_id: mercadoId,
        data_preco: (nota.emissao ?? new Date().toISOString()).slice(0, 10),
        preco_pago: Number(v.pago.toFixed(2)),
        conteudo: v.conteudoTotal,
        quantidade: v.item.quantidade,
        codigo_mercado: v.item.codigo,
        desconto: v.desconto,
        origem: 'nota',
        nota_id: rNota.data.id,
        texto_original: v.item.descricao,
      });
    }
    if (precos.length) {
      const r = await sb.from('preco').insert(precos);
      if (r.error) throw r.error;
      // Entrada na despensa (se falhar, a nota continua salva)
      try {
        await ctx.darEntrada(precos.map((pr) => ({ produto: estado.produtos.find((p) => p.id === pr.produto_id), conteudo: pr.conteudo, quantidade: pr.quantidade })).filter((l) => l.produto));
      } catch (e) { console.error('Despensa:', e); }
    }
    await Promise.all([carregarProdutos(), carregarMercados()]);

    $('#conteudo').innerHTML = `${topo(nota.emitente ?? '', 'Nota salva')}
      <div class="cartao"><p class="ok">${precos.length} preço(s) registrados de uma compra de ${brl(nota.valor_pago ?? 0)}.</p>
      <p class="aviso">Na próxima nota desta loja, esses produtos já serão reconhecidos.</p></div>
      <button class="botao" id="voltar">Voltar para Preços</button>`;
    ligarSair();
    $('#voltar').onclick = telaPrecos;
  } catch (e) {
    erroNaTela('Não foi possível salvar: ' + (e.message ?? e));
    botao.disabled = false;
    botao.textContent = 'Salvar nota';
  }
}

// ======================================================================
// ENCARTES
// ======================================================================

let encarteAtual = null;

export function telaImportarEncarte() {
  const { esc, topo, ligarSair, irParaOfertas } = ctx;
  $('#conteudo').innerHTML = `${topo('Imagens do WhatsApp, PDF ou link do site', 'Importar encarte')}
    <div class="cartao">
      <label>Rede<select id="mercado-encarte">
        <option value="">Descobrir pelo encarte (IA)</option>
        ${redesConhecidas().map((r) => `<option>${esc(r)}</option>`).join('')}</select></label>
      <p class="aviso">As ofertas valem para todas as lojas da rede. Escolha a rede só se a IA errar, ou no Festval, para ler apenas os vinhos.</p>
      <label class="botao secundario arquivo">Escolher imagens ou PDF
        <input type="file" id="arquivos" accept="image/*,application/pdf" multiple hidden></label>
      <p class="aviso" id="escolhidos">Nenhum arquivo escolhido.</p>
      <label>Ou cole o link do PDF<input id="link-encarte" inputmode="url" placeholder="https://…pdf"></label>
      <button class="botao" id="ler">Ler encarte</button>
      <p class="aviso" id="progresso"></p>
      <p class="erro" id="erro" hidden></p>
    </div>
    <button class="link" id="voltar">← Voltar para Ofertas</button>`;
  ligarSair();
  $('#voltar').onclick = irParaOfertas;
  $('#arquivos').onchange = (ev) => {
    const n = ev.target.files.length;
    $('#escolhidos').textContent = n ? `${n} arquivo(s): ${[...ev.target.files].map((f) => f.name).join(', ')}` : 'Nenhum arquivo escolhido.';
  };
  $('#ler').onclick = lerEncartes;
}

// ---------- busca automática (Tiendeo) ----------

// Busca os encartes válidos hoje, lê os que ainda não foram lidos e grava as ofertas, sem conferência.
// progresso(fração 0–1) só informa o andamento; cada encarte é gravado assim que termina de ser lido,
// então, se for interrompido, tocar de novo continua de onde parou.
export async function buscarOfertas(progresso) {
  progresso(0);
  const r = await chamarFuncao('buscar-encartes', {});
  const { data: lidos } = await ctx.sb.from('encarte').select('hash_arquivo').like('hash_arquivo', 'tiendeo:%');
  const jaLidos = new Set((lidos ?? []).map((l) => l.hash_arquivo));
  const pendentes = r.encartes.filter((e) => !jaLidos.has('tiendeo:' + e.id));
  const totalPaginas = pendentes.reduce((t, e) => t + e.paginas.length, 0);
  let feitas = 0;
  let novas = 0;
  let falhas = 0;
  progresso(totalPaginas ? 0.02 : 1);

  for (const e of pendentes) {
    const lido = {
      itens: [], paginas_lidas: [], erros: [], rede: reconhecerRede(e.rede),
      validade_inicio: e.validade_inicio, validade_fim: e.validade_fim,
      total_paginas: e.paginas.length, hash: 'tiendeo:' + e.id, origem: 'busca', url: e.url,
    };
    for (let k = 0; k < e.paginas.length; k += 4) {
      const bloco = e.paginas.slice(k, k + 4);
      try {
        const res = await chamarFuncao('ler-encarte', { mercado: e.rede, imagens: bloco, primeira_pagina: k + 1, total_paginas: e.paginas.length });
        lido.itens.push(...res.itens.map((i) => ({ ...i, imagem_url: e.paginas[(i.pagina ?? 1) - 1] ?? null })));
        lido.paginas_lidas.push(...res.paginas_lidas);
        lido.erros.push(...res.erros);
      } catch (x) {
        lido.erros.push(...bloco.map((_, j) => ({ pagina: k + j + 1, erro: x.message })));
      }
      feitas += bloco.length;
      progresso(0.02 + 0.96 * (feitas / totalPaginas));
    }
    // Nada lido (ex.: IA fora do ar): fica para a próxima busca. Leitura parcial é gravada.
    if (!lido.paginas_lidas.length) { falhas++; continue; }
    novas += await gravarEncarte(lido, lido.itens);
  }
  progresso(1);
  return { novas, encartes: pendentes.length - falhas, falhas, ja_lidos: r.encartes.length - pendentes.length, erros_busca: r.erros };
}

// Redes cadastradas, sem repetir (Muffato Portão e Muffato Wenceslau = Muffato)
function redesConhecidas() {
  return [...new Set(ctx.estado.mercados.map((m) => m.rede))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

// Junta o nome lido pela IA com a rede cadastrada ("CONDOR" -> "Condor"; "Super Muffato" -> "Muffato")
function reconhecerRede(lida) {
  if (!lida) return null;
  const n = ctx.normalizar(lida);
  return redesConhecidas().find((r) => n.includes(ctx.normalizar(r)) || ctx.normalizar(r).includes(n)) ?? ctx.titulo(lida);
}

async function encarteJaLido(hash) {
  const r = await ctx.sb.from('encarte').select('id, lido_em').eq('hash_arquivo', hash).maybeSingle();
  return r.data;
}

async function lerPdfEmBlocos(base, progresso) {
  const resultado = { itens: [], paginas_lidas: [], erros: [], validade_inicio: null, validade_fim: null, total_paginas: 0, hash: null };
  let total = 4;
  for (let inicio = 1; inicio <= total; inicio += 4) {
    const paginas = Array.from({ length: 4 }, (_, i) => inicio + i).filter((p) => p <= total);
    progresso(`Lendo páginas ${paginas[0]}–${paginas.at(-1)}${resultado.total_paginas ? ` de ${total}` : ''}…`);
    const r = await chamarFuncao('ler-encarte', { ...base, paginas });
    if (!resultado.total_paginas) {
      total = r.total_paginas;
      resultado.total_paginas = total;
      resultado.hash = r.hash;
      if (base.url && (await encarteJaLido(r.hash))) return { ...resultado, repetido: true };
    }
    resultado.itens.push(...r.itens);
    resultado.paginas_lidas.push(...r.paginas_lidas);
    resultado.erros.push(...r.erros);
    resultado.rede ??= r.rede;
    resultado.validade_inicio ??= r.validade_inicio;
    resultado.validade_fim ??= r.validade_fim;
  }
  return resultado;
}

async function lerEncartes() {
  const { estado } = ctx;
  erroNaTela('');
  const progresso = (t) => { $('#progresso').textContent = t; };
  const redeEscolhida = $('#mercado-encarte').value || null;
  const apenasVinhos = /festval/i.test(redeEscolhida ?? '');
  const arquivos = [...($('#arquivos').files ?? [])];
  const link = $('#link-encarte').value.trim();
  if (!arquivos.length && !link) { erroNaTela('Escolha um arquivo ou cole um link.'); return; }
  $('#ler').disabled = true;

  const lidos = [];
  const avisos = [];
  try {
    if (link) {
      const r = await lerPdfEmBlocos({ mercado: redeEscolhida ?? undefined, url: link, apenas_vinhos: apenasVinhos }, progresso);
      if (r.repetido) avisos.push('Esse encarte já tinha sido lido; nada foi gasto além da primeira página.');
      else lidos.push({ ...r, origem: 'importacao', url: link });
    }
    for (const [i, arquivo] of arquivos.entries()) {
      progresso(`Arquivo ${i + 1} de ${arquivos.length}: ${arquivo.name}`);
      const hash = await hashArquivo(await arquivo.arrayBuffer());
      if (await encarteJaLido(hash)) { avisos.push(`${arquivo.name} já tinha sido lido antes.`); continue; }
      if (arquivo.size > 14 * 1024 * 1024) { avisos.push(`${arquivo.name} é grande demais (máx. 14 MB). Use o link do PDF.`); continue; }
      const base = { mercado: redeEscolhida ?? undefined, arquivo: { mime: arquivo.type, base64: await paraBase64(arquivo) }, apenas_vinhos: apenasVinhos };
      if (arquivo.type === 'application/pdf') {
        const r = await lerPdfEmBlocos(base, (t) => progresso(`${arquivo.name}: ${t}`));
        lidos.push({ ...r, hash, origem: 'importacao', url: null });
      } else {
        const r = await chamarFuncao('ler-encarte', base);
        lidos.push({ ...r, hash, origem: 'importacao', url: null, total_paginas: 1, paginas_lidas: [1] });
      }
    }
  } catch (e) {
    erroNaTela('Erro na leitura: ' + e.message);
  }
  $('#ler').disabled = false;
  progresso('');
  if (!lidos.length) {
    if (avisos.length) erroNaTela(avisos.join(' '));
    return;
  }
  for (const l of lidos) l.rede = redeEscolhida ?? reconhecerRede(l.rede);
  encarteAtual = { lidos, avisos };
  telaConferirEncarte();
}

function telaConferirEncarte() {
  const { esc, brl, topo, ligarSair } = ctx;
  const voltar = telaImportarEncarte;
  const { lidos, avisos } = encarteAtual;
  const redes = [...new Set([...redesConhecidas(), ...lidos.map((l) => l.rede).filter(Boolean)])];
  const itens = lidos.flatMap((l, li) => l.itens.map((item) => ({ ...item, li })));
  encarteAtual.itens = itens;
  const validade = lidos.find((l) => l.validade_fim);
  const rotuloCondicao = { cliente_mercado: 'cliente do mercado', ativar_app: 'ativar no app', leve_pague: 'leve/pague' };
  const erros = lidos.flatMap((l) => l.erros ?? []);

  $('#conteudo').innerHTML = `${topo(`${itens.length} ofertas`, 'Conferir encarte')}
    <section class="cartao">
      ${lidos.map((l, i) => `<label>Rede${lidos.length > 1 ? ` do arquivo ${i + 1}` : ''}<select class="rede-lida" data-li="${i}">
        ${l.rede ? '' : '<option value="">Não identificada: escolha</option>'}
        ${redes.map((r) => `<option ${r === l.rede ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select></label>`).join('')}
      <p class="nome">Válido ${validade ? `de ${dataCurta(validade.validade_inicio)} a ${dataCurta(validade.validade_fim)}` : 'sem data identificada'}</p>
      ${avisos.map((a) => `<p class="aviso">${esc(a)}</p>`).join('')}
      ${erros.length ? `<p class="erro">Páginas não lidas: ${erros.map((e) => e.pagina).join(', ')}</p>` : ''}
      <p class="aviso">Desmarque o que não interessa. Os preços podem ser corrigidos antes de salvar.</p>
    </section>
    <section class="cartao">
      <ul class="lista">
        ${itens.map((item, i) => {
          const pb = precoBase(item);
          return `<li class="oferta" data-i="${i}">
            <label class="linha-check"><input type="checkbox" checked>
              <span><span class="nome">${esc(ctx.titulo(item.produto))}</span>
              <span class="detalhe">${esc(item.marca ?? '')}${item.conteudo_valor ? ` · ${String(item.conteudo_valor).replace('.', ',')} ${esc(item.conteudo_unidade)}` : ''}${item.unidades > 1 ? ` · ${item.unidades} un. a ${brl(item.preco / item.unidades)} cada` : ''}${item.condicao_tipo && item.condicao_tipo !== 'nenhuma' ? ` · ${rotuloCondicao[item.condicao_tipo]}` : ''}${item.pagina ? ` · pág. ${item.pagina}` : ''}</span></span>
            </label>
            <span class="valor"><input class="preco-oferta" inputmode="decimal" value="${String(item.preco.toFixed(2)).replace('.', ',')}" aria-label="Preço">
              <span class="detalhe">${item.preco_por === 'embalagem' ? '' : '/' + esc(item.preco_por)}${pb && item.preco_por === 'embalagem' ? ` · ${brl(pb.valor)}/${pb.base}` : ''}</span></span>
          </li>`;
        }).join('')}
      </ul>
    </section>
    <p class="erro" id="erro" hidden></p>
    <button class="botao" id="salvar">Salvar ofertas</button>
    <button class="link" id="voltar">Cancelar</button>`;
  ligarSair();
  $('#voltar').onclick = voltar;
  $('#salvar').onclick = salvarEncarte;
}

// [ymin, xmin, ymax, xmax] de 0 a 1000, para recortar a foto do produto na página
function caixaValida(c) {
  if (!Array.isArray(c) || c.length !== 4 || !c.every((v) => Number.isFinite(v) && v >= 0 && v <= 1000)) return null;
  const [y0, x0, y1, x1] = c.map(Math.round);
  return y1 > y0 && x1 > x0 ? [y0, x0, y1, x1] : null;
}

// Grava um encarte e as ofertas dele; devolve quantas ofertas entraram (0 se o encarte já existia)
async function gravarEncarte(lido, itens) {
  const { sb, estado, acharProduto } = ctx;
  const r = await sb.from('encarte').insert({
    casa_id: estado.casaId,
    rede: lido.rede,
    mercado_id: estado.mercados.find((m) => m.rede === lido.rede)?.id ?? null,
    hash_arquivo: lido.hash,
    origem: lido.origem,
    url_origem: lido.url,
    validade_inicio: lido.validade_inicio,
    validade_fim: lido.validade_fim,
    total_paginas: lido.total_paginas,
    paginas_lidas: lido.paginas_lidas,
  }).select('id').single();
  if (r.error) {
    if (r.error.code === '23505') return 0; // já salvo
    throw r.error;
  }
  const linhas = itens.filter((i) => Number(i.preco) >= 0).map((i) => ({
    casa_id: estado.casaId,
    encarte_id: r.data.id,
    produto_id: acharProduto(i.produto, i.marca)?.id ?? null,
    texto_original: i.produto,
    marca: i.marca ?? null,
    preco: i.preco,
    preco_normal: i.preco_normal ?? null,
    preco_por: i.preco_por,
    conteudo_valor: i.conteudo_valor ?? null,
    conteudo_unidade: i.conteudo_unidade ?? null,
    unidades: Number.isInteger(i.unidades) && i.unidades > 0 ? i.unidades : null,
    condicao_tipo: i.condicao_tipo ?? 'nenhuma',
    condicao: i.condicao ?? null,
    pagina: i.pagina ?? null,
    categoria: i.categoria ?? null,
    imagem_url: i.imagem_url ?? null,
    caixa: caixaValida(i.caixa),
  }));
  for (let k = 0; k < linhas.length; k += 200) {
    const rr = await sb.from('oferta').insert(linhas.slice(k, k + 200));
    if (rr.error) throw rr.error;
  }
  return linhas.length;
}

async function salvarEncarte() {
  const { numero, topo, ligarSair, irParaOfertas } = ctx;
  const botao = $('#salvar');
  botao.disabled = true;
  botao.textContent = 'Salvando…';
  erroNaTela('');
  const { lidos, itens } = encarteAtual;
  document.querySelectorAll('.rede-lida').forEach((s) => { lidos[Number(s.dataset.li)].rede = s.value || null; });
  if (lidos.some((l) => !l.rede)) {
    erroNaTela('Escolha a rede do encarte antes de salvar.');
    botao.disabled = false;
    botao.textContent = 'Salvar ofertas';
    return;
  }
  const marcados = [...document.querySelectorAll('li.oferta')]
    .filter((li) => li.querySelector('input[type=checkbox]').checked)
    .map((li) => ({ ...itens[Number(li.dataset.i)], preco: numero(li.querySelector('.preco-oferta').value) }))
    .filter((i) => i.preco >= 0);

  try {
    let total = 0;
    for (const [li, lido] of lidos.entries()) total += await gravarEncarte(lido, marcados.filter((i) => i.li === li));
    $('#conteudo').innerHTML = `${topo([...new Set(lidos.map((l) => l.rede))].join(', '), 'Encarte salvo')}
      <div class="cartao"><p class="ok">${total} oferta(s) salvas.</p>
      <p class="aviso">Elas valem para todas as lojas da rede e aparecem na Consulta enquanto o encarte estiver válido.</p></div>
      <button class="botao" id="voltar">Ver ofertas</button>`;
    ligarSair();
    $('#voltar').onclick = irParaOfertas;
  } catch (e) {
    erroNaTela('Não foi possível salvar: ' + (e.message ?? e));
    botao.disabled = false;
    botao.textContent = 'Salvar ofertas';
  }
}
