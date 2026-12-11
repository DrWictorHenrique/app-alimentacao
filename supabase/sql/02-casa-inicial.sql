-- App de Alimentação · cria a casa, os dois membros e os mercados
-- Antes: criar os dois usuários em Authentication > Users > Add user
-- Trocar EMAIL_DA_KIM pelo e-mail dela e rodar no SQL Editor

do $$
declare
  v_casa uuid;
begin
  insert into public.casa (nome) values ('Casa Wictor e Kim') returning id into v_casa;

  insert into public.membro (casa_id, user_id, nome)
  select v_casa, id, 'Wictor' from auth.users where email = 'EMAIL_DO_WICTOR';

  insert into public.membro (casa_id, user_id, nome)
  select v_casa, id, 'Kim' from auth.users where email = 'EMAIL_DA_KIM';

  if (select count(*) from public.membro where casa_id = v_casa) <> 2 then
    raise exception 'Confira os e-mails: os dois usuários precisam existir em Authentication > Users';
  end if;

  insert into public.configuracao (casa_id) values (v_casa);

  insert into public.mercado (casa_id, rede, unidade, endereco, papel, fonte_encarte) values
    (v_casa, 'Carrefour', 'Vila Izabel', 'Av. Presidente Arthur da Silva Bernardes, 2200', 'rotina', 'tiendeo'),
    (v_casa, 'Condor', 'Novo Mundo', null, 'rotina', 'condor_site'),
    (v_casa, 'Muffato', 'Wenceslau Braz', 'Av. Presidente Wenceslau Braz', 'rotina', 'muffato_site'),
    (v_casa, 'Assaí Atacadista', 'Kennedy', 'Av. Presidente Kennedy', 'volume', 'assai_site'),
    (v_casa, 'Festval', 'Kennedy', 'Av. Presidente Kennedy', 'vigilancia', 'festval_site');
end $$;
