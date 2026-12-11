-- App de Alimentação · notas fiscais (QR Code) e encartes
-- Colar no SQL Editor > New query > Run (depois do 01, 02 e 03)

-- 1. Mercado identificado pelo CNPJ da nota --------------------------------
alter table public.mercado add column if not exists cnpj text;
create unique index if not exists mercado_cnpj_unico on public.mercado (casa_id, cnpj) where cnpj is not null;

-- 2. Nota fiscal: totais e desconto ------------------------------------------
alter table public.nota_fiscal
  add column if not exists numero text,
  add column if not exists valor_bruto numeric(10, 2),
  add column if not exists desconto numeric(10, 2) not null default 0,
  add column if not exists url_consulta text;

-- 3. Preço: quantidade, código do mercado e desconto do item -----------------
-- preco_pago passa a ser o valor líquido (já com o desconto do item)
alter table public.preco
  add column if not exists quantidade numeric(10, 3),
  add column if not exists codigo_mercado text,
  add column if not exists desconto numeric(10, 2) not null default 0;

-- 4. Apelido pelo código interno do mercado (mais estável que o texto) ------
alter table public.produto_alias add column if not exists codigo_mercado text;
create unique index if not exists produto_alias_codigo_unico
  on public.produto_alias (casa_id, mercado_id, codigo_mercado) where codigo_mercado is not null;

-- 5. Encartes lidos ----------------------------------------------------------
create table if not exists public.encarte (
  id uuid primary key default gen_random_uuid(),
  casa_id uuid not null references public.casa(id) on delete cascade,
  mercado_id uuid references public.mercado(id) on delete set null,
  hash_arquivo text not null,
  origem text not null check (origem in ('busca', 'importacao')),
  url_origem text,
  validade_inicio date,
  validade_fim date,
  total_paginas integer,
  paginas_lidas integer[] not null default '{}',
  lido_em timestamptz not null default now(),
  unique (casa_id, hash_arquivo)
);

-- 6. Ofertas de cada encarte -------------------------------------------------
create table if not exists public.oferta (
  id uuid primary key default gen_random_uuid(),
  casa_id uuid not null references public.casa(id) on delete cascade,
  encarte_id uuid not null references public.encarte(id) on delete cascade,
  produto_id uuid references public.produto(id) on delete set null, -- ligado depois da conferência
  texto_original text not null,
  marca text,
  preco numeric(10, 2) not null check (preco >= 0),
  preco_normal numeric(10, 2),
  preco_por text not null check (preco_por in ('embalagem', 'kg', 'L', 'un')),
  conteudo_valor numeric(10, 3),
  conteudo_unidade text check (conteudo_unidade in ('g', 'kg', 'ml', 'L', 'un')),
  condicao_tipo text not null default 'nenhuma'
    check (condicao_tipo in ('nenhuma', 'cliente_mercado', 'ativar_app', 'leve_pague')),
  condicao text,
  pagina integer,
  -- preço por kg, L ou un, para comparar com o histórico
  preco_normalizado numeric(12, 4) generated always as (
    case
      when preco_por in ('kg', 'L', 'un') then preco
      when conteudo_valor > 0 then preco / (conteudo_valor * case conteudo_unidade when 'g' then 0.001 when 'ml' then 0.001 else 1 end)
    end
  ) stored,
  criado_em timestamptz not null default now()
);

create index if not exists oferta_produto on public.oferta (produto_id);
create index if not exists oferta_encarte on public.oferta (encarte_id);

-- Ofertas que valem hoje
create or replace view public.oferta_vigente
with (security_invoker = true) as
select o.*, e.mercado_id, e.validade_inicio, e.validade_fim
from public.oferta o
join public.encarte e on e.id = o.encarte_id
where current_date between coalesce(e.validade_inicio, current_date) and coalesce(e.validade_fim, current_date);

-- 7. Regras de acesso e permissões (mesmo padrão do 03) ----------------------
do $$
declare
  t text;
begin
  foreach t in array array['encarte', 'oferta'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "membros da casa" on public.%I', t);
    execute format(
      'create policy "membros da casa" on public.%I for all to authenticated '
      'using (casa_id in (select private.minhas_casas())) '
      'with check (casa_id in (select private.minhas_casas()))',
      t
    );
  end loop;
end $$;

revoke all on public.encarte, public.oferta, public.oferta_vigente from anon;
revoke truncate, references, trigger on public.encarte, public.oferta from authenticated;
revoke insert, update, delete on public.oferta_vigente from authenticated;
grant select, insert, update, delete on public.encarte, public.oferta to authenticated;
grant select on public.oferta_vigente to authenticated;
