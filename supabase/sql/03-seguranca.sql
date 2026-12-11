-- App de Alimentação · reforço de segurança do banco
-- Colar no SQL Editor > New query > Run (pode rodar mais de uma vez)

-- 1. Visitante sem login (anon) não toca em nada do app ----------------------
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke execute on all functions in schema public from anon, public;

-- Vale também para tabelas e funções criadas no futuro
alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public revoke all on sequences from anon;
alter default privileges for role postgres in schema public revoke execute on functions from anon, public;

-- 2. Usuário logado: só o necessário ------------------------------------------
-- TRUNCATE ignora as regras de acesso; REFERENCES e TRIGGER não são usados pelo app
revoke truncate, references, trigger on all tables in schema public from authenticated;
alter default privileges for role postgres in schema public revoke truncate, references, trigger on tables from authenticated;

-- Casa e membros: somente leitura pelo app. Ninguém se coloca em outra casa,
-- muda de casa ou adiciona membros pelo app; isso só pelo painel do Supabase.
revoke insert, update, delete on public.casa, public.membro from authenticated;

-- Consultas prontas: somente leitura
revoke insert, update, delete on public.preco_estatistica_90d, public.ultimo_preco_por_mercado from authenticated;

-- A função das regras de acesso só pode ser chamada por quem está logado
grant execute on function public.minhas_casas() to authenticated;

-- 3. Conferência: deve listar só as permissões de "authenticated" --------------
select grantee, table_name, string_agg(privilege_type, ', ' order by privilege_type) as permissoes
from information_schema.role_table_grants
where table_schema = 'public' and grantee in ('anon', 'authenticated')
group by grantee, table_name
order by table_name, grantee;
