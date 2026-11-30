-- CONVIDAR A COMUNIDADE PARA UM EVENTO (pedido do fundador, 29/11/2026).
--
-- O admin, na página do evento, convida a comunidade: um botão manda pra todos
-- que ainda não foram convidados, ou convida/desconvida perfis específicos. O
-- convite vira NOTIFICAÇÃO; quem recebe confirma ("eu vou", RSVP) ou ignora pelo
-- fluxo que já existe (respond_invite → aceito/recusado, verde no Início).
--
-- "Todos" = membros verificados (quem ainda aguarda padrinho nem se inscreve em
-- evento). Convidar duas vezes não acontece: as funções pulam quem já tem
-- convite. Desconvidar remove o convite (e o perfil volta a poder ser convidado).

begin;

-- Notificação precisa saber a qual EVENTO levar.
alter table notifications add column if not exists related_event_id uuid
  references events (id) on delete cascade;

alter table notifications drop constraint if exists notifications_type_check;
alter table notifications add constraint notifications_type_check
  check (type in (
    'photo_comment','photo_like','post_comment','post_like','comment_reply',
    'photo_request','photo_request_approved',
    'event_invite'   -- convidado para um evento
  ));

-- Aviso de convite: dispara pra qualquer convite com destinatário (invitee_id),
-- seja do admin ("convidar comunidade") ou da indicação por selo. Convite por
-- LINK (invitee_id nulo) não notifica ninguém.
create or replace function notify_event_invite()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_title text;
begin
  if new.invitee_id is not null and new.invitee_id <> new.inviter_id then
    select title into v_title from events where id = new.event_id;
    insert into notifications (user_id, type, content, related_user_id, related_event_id)
    values (new.invitee_id, 'event_invite',
            'Você foi convidado para ' || coalesce(v_title, 'um evento'),
            new.inviter_id, new.event_id);
  end if;
  return new;
end; $$;

drop trigger if exists notify_event_invite_trigger on event_invites;
create trigger notify_event_invite_trigger
  after insert on event_invites
  for each row execute function notify_event_invite();

-- Backstop contra convite em dobro (clique duplo): ninguém é convidado duas
-- vezes pro mesmo evento. Só vale pra convite com destinatário — convite por
-- LINK (invitee_id nulo) pode ter vários. Entra limpo (ainda não há convites).
create unique index if not exists event_invites_evento_convidado_uniq
  on event_invites (event_id, invitee_id)
  where invitee_id is not null;

-- Lista pro painel do admin: toda a comunidade verificada com o status do
-- convite neste evento (sem convite = convidável; com convite = dá pra
-- desconvidar). Newcomers aparecem sozinhos: são verificados sem convite.
create or replace function event_community_invites(p_event_id uuid)
returns table (user_id uuid, name text, invite_id uuid, invite_status text)
language sql security definer stable set search_path = public as $$
  select u.id, u.name, i.id, i.status
    from users u
    left join event_invites i
      on i.event_id = p_event_id and i.invitee_id = u.id
   where coalesce((select is_admin from users where id = auth.uid()), false)
     and u.verification_badge_id is not null
     and coalesce(u.is_support_channel, false) = false
     and u.id <> auth.uid()
   order by (i.id is not null), u.name;
$$;

-- Convidar TODOS que ainda não foram convidados. Retorna quantos foram.
create or replace function invite_community_to_event(p_event_id uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare v_count integer;
begin
  if not coalesce((select is_admin from users where id = auth.uid()), false) then
    raise exception 'Só admin pode convidar a comunidade';
  end if;
  with ins as (
    insert into event_invites (event_id, inviter_id, invitee_id)
    select p_event_id, auth.uid(), u.id
      from users u
     where u.verification_badge_id is not null
       and coalesce(u.is_support_channel, false) = false
       and u.id <> auth.uid()
       and not exists (
         select 1 from event_invites i
          where i.event_id = p_event_id and i.invitee_id = u.id
       )
    on conflict do nothing
    returning 1
  )
  select count(*) into v_count from ins;
  return v_count;
end; $$;

-- Convidar um perfil específico (idempotente).
create or replace function invite_profile_to_event(p_event_id uuid, p_user_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not coalesce((select is_admin from users where id = auth.uid()), false) then
    raise exception 'Só admin pode convidar';
  end if;
  insert into event_invites (event_id, inviter_id, invitee_id)
  select p_event_id, auth.uid(), p_user_id
   where not exists (
     select 1 from event_invites i
      where i.event_id = p_event_id and i.invitee_id = p_user_id
   )
  on conflict do nothing;
end; $$;

-- Desconvidar (remove o convite; o perfil volta a ser convidável).
create or replace function uninvite_profile_from_event(p_event_id uuid, p_user_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not coalesce((select is_admin from users where id = auth.uid()), false) then
    raise exception 'Só admin pode desconvidar';
  end if;
  delete from event_invites
   where event_id = p_event_id and invitee_id = p_user_id;

  -- apaga também o aviso "Você foi convidado…", pra não ficar órfão na caixa.
  delete from notifications
   where user_id = p_user_id and type = 'event_invite' and related_event_id = p_event_id;
end; $$;

revoke execute on function event_community_invites(uuid) from public, anon;
grant execute on function event_community_invites(uuid) to authenticated;
revoke execute on function invite_community_to_event(uuid) from public, anon;
grant execute on function invite_community_to_event(uuid) to authenticated;
revoke execute on function invite_profile_to_event(uuid, uuid) from public, anon;
grant execute on function invite_profile_to_event(uuid, uuid) to authenticated;
revoke execute on function uninvite_profile_from_event(uuid, uuid) from public, anon;
grant execute on function uninvite_profile_from_event(uuid, uuid) to authenticated;

commit;

-- Provas:
-- select tgname from pg_trigger where tgname = 'notify_event_invite_trigger';  -- 1
-- select proname from pg_proc where proname in
--  ('event_community_invites','invite_community_to_event','invite_profile_to_event','uninvite_profile_from_event');  -- 4
