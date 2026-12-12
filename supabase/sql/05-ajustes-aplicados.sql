-- Ajustes aplicados direto no projeto pelo conector (já rodados; ficam aqui como registro)

-- Segurança: função das regras de acesso fora da API pública
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;
alter function public.minhas_casas() set schema private;
revoke execute on function private.minhas_casas() from public, anon;
grant execute on function private.minhas_casas() to authenticated;
revoke execute on function public.rls_auto_enable() from public, anon, authenticated;

-- Conteúdo de 1 unidade lembrado por apelido de produto
alter table public.produto_alias add column if not exists conteudo_por_unidade numeric(10, 4);
create unique index if not exists produto_alias_texto_mercado_unico
  on public.produto_alias (casa_id, mercado_id, texto_original) where codigo_mercado is null;

-- Marca separada do produto e nomes com iniciais maiúsculas (formatados pelo próprio banco)
alter table public.produto add column if not exists marca text;
alter table public.produto drop constraint if exists produto_casa_id_nome_canonico_key;
create unique index if not exists produto_nome_marca_unico
  on public.produto (casa_id, lower(nome_canonico), lower(coalesce(marca, '')));

create or replace function private.titulo(t text) returns text
language sql immutable set search_path = '' as $$
  select string_agg(
    case
      when w <> lower(w) and w <> upper(w) then w
      when i > 1 and lower(w) in ('de', 'da', 'do', 'das', 'dos', 'e', 'com', 'sem', 'em', 'para', 'a', 'o', 'ao') then lower(w)
      else upper(left(w, 1)) || lower(substr(w, 2))
    end, ' ' order by i)
  from unnest(regexp_split_to_array(btrim(regexp_replace(coalesce(t, ''), '\s+', ' ', 'g')), ' ')) with ordinality as x(w, i)
  where w <> ''
$$;

create or replace function private.formatar_produto() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.nome_canonico := private.titulo(new.nome_canonico);
  new.marca := nullif(private.titulo(new.marca), '');
  return new;
end
$$;

drop trigger if exists produto_formatar on public.produto;
create trigger produto_formatar before insert or update on public.produto
  for each row execute function private.formatar_produto();

grant execute on function private.titulo(text) to authenticated;
grant execute on function private.formatar_produto() to authenticated;
revoke execute on function private.titulo(text), private.formatar_produto() from public, anon;

-- Preço por unidade (lata, garrafa): quantidade no último preço e unidades por pack nas ofertas
create or replace view public.ultimo_preco_por_mercado
with (security_invoker = true) as
select distinct on (produto_id, mercado_id)
  casa_id, produto_id, mercado_id, data_preco, preco_pago, conteudo, preco_normalizado, origem, quantidade
from public.preco
order by produto_id, mercado_id, data_preco desc, criado_em desc;

alter table public.oferta add column if not exists unidades integer check (unidades > 0);

drop view if exists public.oferta_vigente;
create view public.oferta_vigente
with (security_invoker = true) as
select o.*, e.mercado_id, e.validade_inicio, e.validade_fim
from public.oferta o
join public.encarte e on e.id = o.encarte_id
where current_date between coalesce(e.validade_inicio, current_date) and coalesce(e.validade_fim, current_date);

revoke all on public.ultimo_preco_por_mercado, public.oferta_vigente from anon;
revoke insert, update, delete, truncate, references, trigger on public.ultimo_preco_por_mercado, public.oferta_vigente from authenticated;
grant select on public.ultimo_preco_por_mercado, public.oferta_vigente to authenticated;

-- Encartes valem para a rede inteira
alter table public.encarte add column if not exists rede text;
update public.encarte e set rede = m.rede from public.mercado m where e.mercado_id = m.id and e.rede is null;

drop view if exists public.oferta_vigente;
create view public.oferta_vigente
with (security_invoker = true) as
select o.*, e.mercado_id, e.rede, e.validade_inicio, e.validade_fim
from public.oferta o
join public.encarte e on e.id = o.encarte_id
where current_date between coalesce(e.validade_inicio, current_date) and coalesce(e.validade_fim, current_date);

revoke all on public.oferta_vigente from anon;
revoke insert, update, delete, truncate, references, trigger on public.oferta_vigente from authenticated;
grant select on public.oferta_vigente to authenticated;

-- Foto (recorte da página do encarte) e categoria de cada oferta
alter table public.oferta add column if not exists imagem_url text;
alter table public.oferta add column if not exists caixa smallint[];
alter table public.oferta add column if not exists categoria text;
alter table public.oferta add constraint oferta_caixa_check check (caixa is null or array_length(caixa, 1) = 4);
alter table public.oferta add constraint oferta_imagem_url_check check (imagem_url is null or imagem_url like 'https://pt-br-media-publications.shopfully.cloud/%');
-- (a view oferta_vigente foi recriada igual à anterior para incluir as colunas novas)

-- Lista de compras da casa
create table if not exists public.lista_item (
  id uuid primary key default gen_random_uuid(),
  casa_id uuid not null references public.casa(id) on delete cascade,
  texto text not null check (length(trim(texto)) between 1 and 120),
  comprado boolean not null default false,
  criado_em timestamptz not null default now(),
  comprado_em timestamptz
);
create index if not exists lista_item_casa_idx on public.lista_item (casa_id, comprado);
alter table public.lista_item enable row level security;
create policy "membros da casa" on public.lista_item for all to authenticated
  using (casa_id in (select private.minhas_casas()))
  with check (casa_id in (select private.minhas_casas()));
revoke all on public.lista_item from anon;
revoke all on public.lista_item from authenticated;
grant select, insert, update, delete on public.lista_item to authenticated;

-- Lista ao vivo e seção escolhida para cada item
alter publication supabase_realtime add table public.lista_item;
alter table public.lista_item add column if not exists secao text
  check (secao is null or secao in ('hortifruti', 'padaria', 'carnes', 'frios e laticínios', 'mercearia', 'congelados', 'bebidas', 'bebidas alcoólicas', 'higiene', 'limpeza', 'utilidades', 'outros'));

-- Receitas e cardápio da semana (12 receitas-base inseridas com origem = 'base')
create table if not exists public.receita (
  id uuid primary key default gen_random_uuid(),
  casa_id uuid not null references public.casa(id) on delete cascade,
  nome text not null check (length(trim(nome)) between 1 and 120),
  marmitas smallint not null default 6 check (marmitas between 1 and 60),
  ingredientes jsonb not null default '[]'::jsonb check (jsonb_typeof(ingredientes) = 'array'),
  modo_preparo text check (length(modo_preparo) <= 8000),
  tags text[] not null default '{}',
  origem text not null default 'manual' check (origem in ('base', 'manual', 'ia')),
  criado_em timestamptz not null default now()
);
create table if not exists public.cardapio_item (
  id uuid primary key default gen_random_uuid(),
  casa_id uuid not null references public.casa(id) on delete cascade,
  semana date not null,
  receita_id uuid not null references public.receita(id) on delete cascade,
  vezes numeric(4,2) not null default 1 check (vezes > 0 and vezes <= 10),
  criado_em timestamptz not null default now(),
  unique (casa_id, semana, receita_id)
);
-- RLS "membros da casa", grants só para authenticated e Realtime ligados nas duas tabelas.

-- Despensa e freezer (RLS "membros da casa", grants só authenticated, Realtime), Assaí renomeado,
-- despensa inicial a partir dos preços das notas já salvas.
create table if not exists public.despensa_item (
  id uuid primary key default gen_random_uuid(),
  casa_id uuid not null references public.casa(id) on delete cascade,
  produto_id uuid references public.produto(id) on delete set null,
  texto text not null check (length(trim(texto)) between 1 and 120),
  quantidade numeric(10,3) not null default 0 check (quantidade >= 0),
  unidade text not null default 'un' check (unidade in ('kg', 'L', 'un')),
  local text not null default 'armario' check (local in ('armario', 'geladeira', 'freezer')),
  minimo numeric(10,3) check (minimo is null or minimo >= 0),
  validade date,
  atualizado_em timestamptz not null default now()
);
create unique index if not exists despensa_produto_unico on public.despensa_item (casa_id, produto_id) where produto_id is not null;
create table if not exists public.marmita_estoque (
  id uuid primary key default gen_random_uuid(),
  casa_id uuid not null references public.casa(id) on delete cascade,
  receita_id uuid references public.receita(id) on delete set null,
  nome text not null check (length(trim(nome)) between 1 and 120),
  quantidade smallint not null default 0 check (quantidade between 0 and 200),
  feita_em date not null default current_date
);
update public.mercado set rede = 'Assaí Atacadista' where rede ilike 'SENDAS%';

-- Despensa: tamanho de cada unidade (garrafa, lata, pacote), preenchido pelas notas
alter table public.despensa_item add column if not exists tamanho numeric(10,3) check (tamanho is null or tamanho > 0);

-- Índices das chaves estrangeiras (sugestão do Supabase) e lojas duplicadas juntadas (Carrefour Vila Izabel, Assaí Kennedy)
