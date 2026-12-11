-- RASCUNHO (sandbox) — NÃO APLICADO no banco. Revisar antes de rodar.
-- Próximas etapas: lista ao vivo, tempo até cada mercado, cardápio de marmitas e despensa.

-- 1. Lista atualiza sozinha no outro celular (Realtime respeita o RLS)
alter publication supabase_realtime add table public.lista_item;

-- 2. Lista: quantidade opcional e ligação com o produto conhecido
alter table public.lista_item add column if not exists quantidade text;          -- "2 kg", "1 pacote"
alter table public.lista_item add column if not exists produto_id uuid references public.produto(id) on delete set null;
alter table public.lista_item add column if not exists origem text not null default 'manual'
  check (origem in ('manual', 'cardapio', 'despensa', 'fixo'));

-- 3. Tempo para decidir 1 ou 2 mercados (minutos, saindo de casa)
alter table public.mercado add column if not exists minutos_ida smallint check (minutos_ida between 0 and 240);
alter table public.mercado add column if not exists minutos_na_loja smallint check (minutos_na_loja between 0 and 240);

-- 4. Receitas e cardápio de marmitas
create table if not exists public.receita (
  id uuid primary key default gen_random_uuid(),
  casa_id uuid not null references public.casa(id) on delete cascade,
  nome text not null check (length(trim(nome)) between 1 and 120),
  tipo text not null default 'marmita' check (tipo in ('marmita', 'acompanhamento', 'cafe', 'lanche')),
  porcoes smallint not null default 4 check (porcoes between 1 and 60),
  congela boolean not null default true,
  dias_freezer smallint default 90,
  modo_preparo text,
  criado_em timestamptz not null default now()
);
create table if not exists public.receita_ingrediente (
  id uuid primary key default gen_random_uuid(),
  casa_id uuid not null references public.casa(id) on delete cascade,
  receita_id uuid not null references public.receita(id) on delete cascade,
  texto text not null,                       -- "frango", "arroz tipo 1"
  produto_id uuid references public.produto(id) on delete set null,
  quantidade numeric(10,3),                  -- por receita inteira
  unidade text check (unidade in ('g', 'kg', 'ml', 'L', 'un'))
);
create table if not exists public.cardapio (
  id uuid primary key default gen_random_uuid(),
  casa_id uuid not null references public.casa(id) on delete cascade,
  inicio date not null,
  dias smallint not null default 7 check (dias in (7, 14)),
  marmitas_por_dia smallint not null default 4,   -- 2 pessoas x almoço e jantar
  dias_sem_marmita smallint[] default '{6,0}',    -- sábado e domingo na casa dos pais
  criado_em timestamptz not null default now()
);
create table if not exists public.cardapio_receita (
  id uuid primary key default gen_random_uuid(),
  casa_id uuid not null references public.casa(id) on delete cascade,
  cardapio_id uuid not null references public.cardapio(id) on delete cascade,
  receita_id uuid not null references public.receita(id) on delete cascade,
  vezes numeric(4,2) not null default 1           -- 1,5 = receita e meia
);

-- 5. Despensa (o que tem em casa) e freezer
create table if not exists public.despensa_item (
  id uuid primary key default gen_random_uuid(),
  casa_id uuid not null references public.casa(id) on delete cascade,
  produto_id uuid references public.produto(id) on delete set null,
  texto text not null,
  quantidade numeric(10,3),
  unidade text check (unidade in ('g', 'kg', 'ml', 'L', 'un')),
  local text not null default 'armario' check (local in ('armario', 'geladeira', 'freezer')),
  minimo numeric(10,3),                      -- abaixo disso entra na lista
  validade date,
  atualizado_em timestamptz not null default now()
);
create table if not exists public.marmita_estoque (
  id uuid primary key default gen_random_uuid(),
  casa_id uuid not null references public.casa(id) on delete cascade,
  receita_id uuid references public.receita(id) on delete set null,
  nome text not null,
  quantidade smallint not null check (quantidade >= 0),
  feita_em date not null default current_date,
  consumir_ate date
);

-- RLS igual às outras tabelas: só membros da casa
do $$
declare t text;
begin
  foreach t in array array['receita', 'receita_ingrediente', 'cardapio', 'cardapio_receita', 'despensa_item', 'marmita_estoque'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "membros da casa" on public.%I for all to authenticated using (casa_id in (select private.minhas_casas())) with check (casa_id in (select private.minhas_casas()))', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;
