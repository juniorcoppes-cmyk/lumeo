-- LISTA DE CONFIRMADOS visível a todos + CANCELAR PRESENÇA (pedido do fundador,
-- 30/11/2026).
--
-- Problema: `confirmed_attendees_for_event` só responde pra quem JÁ está
-- confirmado e esconde a própria pessoa — então a lista/contagem não aparecia
-- pra todo mundo nem batia o total. E `registrations select own` deixa o
-- usuário enxergar só a própria inscrição, então contar/listar confirmados
-- precisa de função security definer.

begin;

-- drop antes do create: `create or replace` não deixa mudar as colunas de
-- retorno de uma função existente. É nova aqui, mas o drop deixa o script
-- seguro pra rodar de novo sem erro de "cannot change return type".
drop function if exists event_confirmed_attendees(uuid);

-- Confirmados do evento, visível a qualquer verificado (inclui a própria
-- pessoa; esconde perfis ocultos). A tela usa isto pra contagem e lista.
create or replace function event_confirmed_attendees(p_event_id uuid)
returns table (user_id uuid, name text, verification_badge_id text)
language sql security definer stable set search_path = public as $$
  select u.id, u.name, u.verification_badge_id
    from event_registrations r
    join users u on u.id = r.user_id
   where r.event_id = p_event_id
     and r.status = 'confirmed'
     and coalesce(u.hidden, false) = false
     and is_verified(auth.uid())
   order by u.name;
$$;

-- Cancelar a própria presença (não há policy de delete/update pro usuário).
-- Apaga a inscrição, então dá pra confirmar de novo depois.
create or replace function cancelar_presenca(p_event_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from event_registrations
   where event_id = p_event_id and user_id = auth.uid();
end; $$;

revoke execute on function event_confirmed_attendees(uuid) from public, anon;
grant execute on function event_confirmed_attendees(uuid) to authenticated;
revoke execute on function cancelar_presenca(uuid) from public, anon;
grant execute on function cancelar_presenca(uuid) to authenticated;

commit;

-- Prova:
-- select proname from pg_proc where proname in ('event_confirmed_attendees','cancelar_presenca');  -- 2
