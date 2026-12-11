// Lê o HTML da consulta pública da NFC-e da SEFAZ-PR (versão "danfe responsivo").
// Sem dependências: o mesmo código roda no servidor (Deno) e no navegador, para testes.

function textoLimpo(html) {
  return String(html ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();
}

// "1.234,56" -> 1234.56 ; "0,540" -> 0.54
function numeroBR(txt) {
  const s = String(txt ?? '').trim().replace(/\./g, '').replace(',', '.');
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

function pegar(html, regex) {
  const m = html.match(regex);
  return m ? textoLimpo(m[1]) : null;
}

function totalDoRotulo(html, rotulo) {
  const i = html.indexOf(rotulo);
  if (i < 0) return null;
  const m = html.slice(i).match(/class="totalNumb[^"]*">([^<]*)</);
  return m ? numeroBR(textoLimpo(m[1])) : null;
}

export function lerHtmlNfce(html) {
  if (!html || !html.includes('tabResult')) {
    throw new Error('A página da SEFAZ não trouxe os itens da nota.');
  }

  const emitente = pegar(html, /<div id="u20"[^>]*>([\s\S]*?)<\/div>/);
  const cnpj = (pegar(html, /CNPJ:\s*([\d./-]+)/) ?? '').replace(/\D/g, '') || null;
  const endereco = pegar(html, /CNPJ:[^<]*<\/div>\s*<div class="text">([\s\S]*?)<\/div>/);

  const itens = [];
  const blocos = html.split(/<tr id="Item \+ \d+">/).slice(1);
  for (const [i, bloco] of blocos.entries()) {
    const trecho = bloco.split('</tr>')[0];
    itens.push({
      n: i + 1,
      descricao: pegar(trecho, /class="txtTit2">([\s\S]*?)<\/span>/),
      codigo: pegar(trecho, /class="RCod">\s*\(C[óo]digo:\s*([^)]*)\)/),
      quantidade: numeroBR(pegar(trecho, /class="Rqtd">[\s\S]*?<\/strong>([\s\S]*?)<\/span>/)),
      unidade: (pegar(trecho, /class="RUN">[\s\S]*?<\/strong>([\s\S]*?)<\/span>/) ?? '').toUpperCase() || null,
      valor_unitario: numeroBR(pegar(trecho, /class="RvlUnit">[\s\S]*?<\/strong>([\s\S]*?)<\/span>/)),
      valor_total: numeroBR(pegar(trecho, /class="valor">([\s\S]*?)<\/span>/)),
    });
  }
  if (itens.length === 0) throw new Error('Nenhum item encontrado na nota.');

  const emissao = pegar(html, /Emiss[ãa]o:\s*<\/strong>\s*(\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2})/);
  let emissaoIso = null;
  if (emissao) {
    const [d, h] = emissao.split(' ');
    const [dia, mes, ano] = d.split('/');
    emissaoIso = `${ano}-${mes}-${dia}T${h}-03:00`;
  }

  return {
    emitente,
    cnpj,
    endereco,
    numero: pegar(html, /N[úu]mero:\s*<\/strong>\s*(\d+)/),
    serie: pegar(html, /S[ée]rie:\s*<\/strong>\s*(\d+)/),
    emissao: emissaoIso,
    valor_bruto: totalDoRotulo(html, 'Valor total R$'),
    desconto: totalDoRotulo(html, 'Descontos R$') ?? 0,
    valor_pago: totalDoRotulo(html, 'Valor a pagar R$'),
    itens,
  };
}

// Chave de 44 dígitos a partir do texto do QR Code (parâmetro p=CHAVE|...)
export function chaveDoQr(url) {
  const m = String(url).match(/[?&]p=(\d{44})/);
  return m ? m[1] : null;
}
