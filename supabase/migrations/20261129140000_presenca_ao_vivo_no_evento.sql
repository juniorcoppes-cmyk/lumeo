-- PRESENÇA AO VIVO NO EVENTO (pedido do fundador, 29/11/2026).
--
-- O check-in já existe (check_in_event + event_registrations.checked_in_at), mas
-- a lista de quem chegou (event_presence_list) é SÓ do admin. O fundador quer
-- que, no dia do evento, qualquer pessoa verificada do app veja quem já fez
-- check-in "no momento" — pra saber quem está no local agora.
--
-- Diferença pra event_presence_list: aquela é do organizador e mostra TODOS os
-- inscritos (chegaram ou não); esta mostra só quem JÁ FEZ check-in, e é visível
-- a qualquer verificado. Perfil oculto (hidden) não entra: quem escolheu sumir
-- do app continua fora — o admin ainda vê tudo pela lista de presença dele.

begin;

create or replace function event_present_now(p_event_id uuid)
returns table (
  user_id uuid,
  name text,
  verification_badge_id text,
  checked_in_at timestamptz
)
language sql
security definer
stable
set search_path = public
as $$
  select r.user_id, u.name, u.verification_badge_id, r.checked_in_at
    from event_registrations r
    join users u on u.id = r.user_id
   where r.event_id = p_event_id
     and r.checked_in_at is not null
     and r.status is distinct from 'cancelled'  -- 'is distinct from' não some com status nulo/vazio
     and coalesce(u.hidden, false) = false
     and is_verified(auth.uid())
   order by r.checked_in_at desc;
$$;

revoke execute on function event_present_now(uuid) from public, anon;
grant execute on function event_present_now(uuid) to authenticated;

commit;

-- Prova:
-- select proname from pg_proc where proname = 'event_present_now';  -- 1
