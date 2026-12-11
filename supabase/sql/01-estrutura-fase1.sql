-- App de Alimentação · Fase 1 (base e preços)
-- Colar inteiro no Supabase > SQL Editor > New query > Run

-- 1. Casa e membros --------------------------------------------------------

create table public.casa (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  criado_em timestamptz not null default now()
);

create table public.membro (
  casa_id uuid not null references public.casa(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  nome text not null,
  criado_em timestamptz not null default now(),
  primary key (casa_id, user_id)
);

-- Casas do usuário logado (usada em todas as regras de acesso)
create or replace function public.minhas_casas()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select casa_id from public.membro where user_id = auth.uid()
$$;

-- 2. Mercados ---------------------------------------------------------------

create table public.mercado (
  id uuid primary key default gen_random_uuid(),
  casa_id uuid not null references public.casa(id) on delete cascade,
  rede text not null,
  unidade text not null,
  endereco text,
  lat double precision,
  lng double precision,
  minutos_de_casa integer,
  papel text not null default 'rotina' check (papel in ('rotina', 'volume', 'vigilancia')),
  fonte_encarte text,
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);

-- 3. Produtos e apelidos da nota --------------------------------------------

create table public.produto (
  id uuid primary key default gen_random_uuid(),
  casa_id uuid not null references public.casa(id) on delete cascade,
  nome_canonico text not null,
  categoria text,
  unidade_base text not null check (unidade_base in ('kg', 'L', 'un')),
  ean text,
  criado_em timestamptz not null default now(),
  unique (casa_id, nome_canonico)
);

-- "MAIONESE HELLMANNS 500G" -> maionese
create table public.produto_alias (
  id uuid primary key default gen_random_uuid(),
  casa_id uuid not null references public.casa(id) on delete cascade,
  produto_id uuid not null references public.produto(id) on delete cascade,
  texto_original text not null,
  mercado_id uuid references public.mercado(id) on delete cascade,
  criado_em timestamptz not null default now()
);

create unique index produto_alias_unico
  on public.produto_alias (casa_id, texto_original, coalesce(mercado_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- 4. Notas fiscais e preços -------------------------------------------------

create table public.nota_fiscal (
  id uuid primary key default gen_random_uuid(),
  casa_id uuid not null references public.casa(id) on delete cascade,
  mercado_id uuid references public.mercado(id) on delete set null,
  chave_nfce text,
  data_compra timestamptz not null,
  total numeric(10, 2),
  origem text not null check (origem in ('qr', 'foto', 'manual')),
  criado_por uuid default auth.uid() references auth.users(id) on delete set null,
  criado_em timestamptz not null default now(),
  unique (casa_id, chave_nfce)
);

create table public.preco (
  id uuid primary key default gen_random_uuid(),
  casa_id uuid not null references public.casa(id) on delete cascade,
  produto_id uuid not null references public.produto(id) on delete cascade,
  mercado_id uuid not null references public.mercado(id) on delete cascade,
  data_preco date not null default current_date,
  preco_pago numeric(10, 2) not null check (preco_pago >= 0),
  conteudo numeric(10, 3) not null check (conteudo > 0), -- em kg, L ou un
  preco_normalizado numeric(12, 4) generated always as (preco_pago / conteudo) stored,
  origem text not null check (origem in ('nota', 'encarte', 'manual')),
  nota_id uuid references public.nota_fiscal(id) on delete cascade,
  texto_original text,
  criado_em timestamptz not null default now()
);

create index preco_produto_data on public.preco (produto_id, data_preco desc);

-- 5. Configurações da casa --------------------------------------------------

create table public.configuracao (
  casa_id uuid primary key references public.casa(id) on delete cascade,
  valor_hora numeric(10, 2),
  margem_minima numeric(10, 2) not null default 20,
  capacidade_freezer integer
);

-- 6. Consultas prontas ------------------------------------------------------

-- Base de "barato, normal ou caro" (últimos 90 dias)
create view public.preco_estatistica_90d
with (security_invoker = true) as
select
  casa_id,
  produto_id,
  count(*) as registros,
  min(preco_normalizado) as menor,
  avg(preco_normalizado) as media,
  max(preco_normalizado) as maior,
  percentile_cont(0.25) within group (order by preco_normalizado) as q1,
  percentile_cont(0.75) within group (order by preco_normalizado) as q3
from public.preco
where data_preco >= current_date - 90
group by casa_id, produto_id;

-- Último preço de cada produto em cada mercado
create view public.ultimo_preco_por_mercado
with (security_invoker = true) as
select distinct on (produto_id, mercado_id)
  casa_id, produto_id, mercado_id, data_preco, preco_pago, conteudo, preco_normalizado, origem
from public.preco
order by produto_id, mercado_id, data_preco desc, criado_em desc;

-- 7. Regras de acesso: cada um só vê os dados da própria casa ---------------

alter table public.casa enable row level security;
alter table public.membro enable row level security;

create policy "membros veem a casa" on public.casa
  for select to authenticated
  using (id in (select public.minhas_casas()));

create policy "membros veem os membros" on public.membro
  for select to authenticated
  using (casa_id in (select public.minhas_casas()));

do $$
declare
  t text;
begin
  foreach t in array array['mercado', 'produto', 'produto_alias', 'nota_fiscal', 'preco', 'configuracao'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy "membros da casa" on public.%I for all to authenticated '
      'using (casa_id in (select public.minhas_casas())) '
      'with check (casa_id in (select public.minhas_casas()))',
      t
    );
  end loop;
end $$;
