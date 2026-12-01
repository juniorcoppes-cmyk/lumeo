-- VALOR ESPECIAL (DESCONTO) no convite manual de evento (pedido do fundador,
-- 01/12/2026).
--
-- Quando o admin convida UMA pessoa específica, pode definir um valor especial
-- só pra ela (ex.: R$ 30 em vez de R$ 40). Pelo LINK e no "convidar todos", o
-- valor é o normal do evento. Como o app não cobra, o valor é informativo — a
-- pessoa vê "seu valor" e paga no local.

begin;

alter table event_invites add column if not exists custom_price numeric;

-- Convidar um perfil com valor especial opcional (null = valor normal).
-- Precisa de drop porque a assinatura muda (novo parâmetro).
drop function if exists invite_profile_to_event(uuid, uuid);
create or replace function invite_profile_to_event(
  p_event_id uuid,
  p_user_id uuid,
  p_custom_price numeric default null
)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not coalesce((select is_admin from users where id = auth.uid()), false) then
    raise exception 'Só admin pode convidar';
  end if;
  insert into event_invites (event_id, inviter_id, invitee_id, custom_price)
  select p_event_id, auth.uid(), p_user_id, p_custom_price
   where not exists (
     select 1 from event_invites i
      where i.event_id = p_event_id and i.invitee_id = p_user_id
   )
  on conflict do nothing;
end; $$;

-- Lista do admin: passa a devolver o valor especial, pra mostrar ao lado de
-- quem já foi convidado.
drop function if exists event_community_invites(uuid);
create or replace function event_community_invites(p_event_id uuid)
returns table (user_id uuid, name text, invite_id uuid, invite_status text, custom_price numeric)
language sql security definer stable set search_path = public as $$
  select u.id, u.name, i.id, i.status, i.custom_price
    from users u
    left join event_invites i on i.event_id = p_event_id and i.invitee_id = u.id
   where coalesce((select is_admin from users where id = auth.uid()), false)
     and u.verification_badge_id is not null
     and coalesce(u.is_support_channel, false) = false
     and u.id <> auth.uid()
   order by (i.id is not null), u.name;
$$;

-- O aviso de convite menciona o valor especial, quando houver.
create or replace function notify_event_invite()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_title text;
begin
  if new.invitee_id is not null and new.invitee_id <> new.inviter_id then
    select title into v_title from events where id = new.event_id;
    insert into notifications (user_id, type, content, related_user_id, related_event_id)
    values (
      new.invitee_id, 'event_invite',
      'Você foi convidado para ' || coalesce(v_title, 'um evento')
        || case when new.custom_price is not null
                then ' — seu valor: R$ ' || to_char(new.custom_price, 'FM999990D00')
                else '' end,
      new.inviter_id, new.event_id
    );
  end if;
  return new;
end; $$;

revoke execute on function invite_profile_to_event(uuid, uuid, numeric) from public, anon;
grant execute on function invite_profile_to_event(uuid, uuid, numeric) to authenticated;
revoke execute on function event_community_invites(uuid) from public, anon;
grant execute on function event_community_invites(uuid) to authenticated;

commit;

-- Prova:
-- select column_name from information_schema.columns where table_name='event_invites' and column_name='custom_price';  -- 1
