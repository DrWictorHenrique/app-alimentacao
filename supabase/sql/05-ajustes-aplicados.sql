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
