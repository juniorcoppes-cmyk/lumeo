-- VALOR ESPECIAL (DESCONTO) no convite manual de evento (pedido do fundador,
-- 01/12/2026).
--
-- Quando o admin convida UMA pessoa específica, pode definir um valor especial
-- só pra ela (ex.: R$ 30 em vez de R$ 40). Pelo LINK e no "convidar todos", o
-- valor é o normal do evento. Como o app não cobra, o valor é informativo — a
-- pessoa vê "seu valor" e paga no local.
--
-- Revisão da extensão (01/12): corrigidos dois bugs reais — (1) o valor saía em
-- formato americano ("150.00") porque to_char com 'D' usa a região do servidor;
-- agora força o padrão brasileiro "1.500,00"; (2) reconvidar não atualizava o
-- preço (o "não existe" ignorava em silêncio) — agora, se já há convite e um
-- valor é informado, o preço é atualizado. Verifiquei no código do banco que
-- (3) convidado não tem caminho de UPDATE pro próprio preço (só respond_invite,
-- que mexe só no status) e (4) a policy de SELECT só deixa cada um ver o
-- próprio convite, então preço diferenciado não vaza. A trava abaixo é seguro
-- extra pra quando houver pagamento.

begin;

alter table event_invites add column if not exists custom_price numeric;

-- Não aceita valor negativo.
alter table event_invites drop constraint if exists event_invites_custom_price_chk;
alter table event_invites add constraint event_invites_custom_price_chk
  check (custom_price is null or custom_price >= 0);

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

  -- Já convidado: só atualiza o preço se um valor foi informado (antes
  -- ignorava em silêncio e o admin não via o novo valor pegar).
  if exists (
    select 1 from event_invites where event_id = p_event_id and invitee_id = p_user_id
  ) then
    if p_custom_price is not null then
      update event_invites set custom_price = p_custom_price
       where event_id = p_event_id and invitee_id = p_user_id;
    end if;
    return;
  end if;

  insert into event_invites (event_id, inviter_id, invitee_id, custom_price)
  values (p_event_id, auth.uid(), p_user_id, p_custom_price)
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

-- O aviso de convite menciona o valor especial, quando houver. Formato BR:
-- to_char dá "1,500.00" (vírgula de milhar, ponto decimal) e o translate troca
-- os separadores pra "1.500,00".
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
                then ' — seu valor: R$ ' ||
                     translate(to_char(new.custom_price, 'FM999,999,990.00'), ',.', '.,')
                else '' end,
      new.inviter_id, new.event_id
    );
  end if;
  return new;
end; $$;

-- Seguro: só admin define o valor de um convite — tanto ao CRIAR quanto ao
-- alterar. A policy "invites insert own" deixa qualquer logado inserir convite
-- direto na tabela (via API), então sem cobrir o INSERT alguém poderia se
-- autoconvidar com custom_price = 0. Não atrapalha o respond_invite (muda só o
-- status), o convite via função acima (roda como admin), nem o link/selo (que
-- inserem sem preço). Vale pra quando houver pagamento ligado.
create or replace function guard_invite_price()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null
     and not coalesce((select is_admin from users where id = auth.uid()), false)
     and ((tg_op = 'INSERT' and new.custom_price is not null)
       or (tg_op = 'UPDATE' and new.custom_price is distinct from old.custom_price)) then
    raise exception 'Só admin pode definir o valor do convite';
  end if;
  return new;
end; $$;

drop trigger if exists trg_guard_invite_price on event_invites;
create trigger trg_guard_invite_price
  before insert or update on event_invites
  for each row execute function guard_invite_price();

revoke execute on function invite_profile_to_event(uuid, uuid, numeric) from public, anon;
grant execute on function invite_profile_to_event(uuid, uuid, numeric) to authenticated;
revoke execute on function event_community_invites(uuid) from public, anon;
grant execute on function event_community_invites(uuid) to authenticated;

commit;

-- Prova:
-- select column_name from information_schema.columns where table_name='event_invites' and column_name='custom_price';  -- 1
