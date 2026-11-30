-- AVISO DE PEDIDO DE VER FOTOS (pedido do fundador, 29/11/2026).
--
-- O pedido pra ver as fotos de rosto (photo_access_requests) só aparecia,
-- meio escondido, na página de Perfil do dono. Agora vira notificação: o dono
-- é avisado quando alguém pede, e quem pediu é avisado quando o dono libera.
--
-- O pedido é criado por UPSERT (onConflict requester_id,owner_id) — então um
-- RE-pedido chega como UPDATE, não INSERT. Por isso o gatilho roda em INSERT E
-- UPDATE, e dá dedupe pra um aviso não lido não virar enxurrada.

begin;

alter table notifications drop constraint if exists notifications_type_check;
alter table notifications add constraint notifications_type_check
  check (type in (
    'photo_comment','photo_like','post_comment','post_like','comment_reply',
    'photo_request',           -- alguém pediu pra ver suas fotos (avisa o dono)
    'photo_request_approved'   -- o dono liberou (avisa quem pediu)
  ));

create or replace function notify_photo_request()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_name text;
begin
  -- Pedido novo (ou re-pedido que volta pra 'pending') → avisa o dono.
  if new.status = 'pending'
     and (tg_op = 'INSERT' or old.status is distinct from 'pending') then
    select coalesce(nullif(trim(name),''),'Alguém') into v_name from users where id = new.requester_id;
    if not exists (
      select 1 from notifications
      where user_id = new.owner_id and type = 'photo_request'
        and related_user_id = new.requester_id and read_at is null
    ) then
      insert into notifications (user_id, type, content, related_user_id)
      values (new.owner_id, 'photo_request', v_name || ' pediu pra ver suas fotos', new.requester_id);
    end if;
  end if;

  -- Liberado → avisa quem pediu.
  if new.status = 'approved'
     and (tg_op = 'INSERT' or old.status is distinct from 'approved') then
    select coalesce(nullif(trim(name),''),'Alguém') into v_name from users where id = new.owner_id;
    insert into notifications (user_id, type, content, related_user_id)
    values (new.requester_id, 'photo_request_approved', v_name || ' liberou as fotos pra você', new.owner_id);
  end if;

  return new;
end; $$;

drop trigger if exists notify_photo_request_trigger on photo_access_requests;
create trigger notify_photo_request_trigger
  after insert or update on photo_access_requests
  for each row execute function notify_photo_request();

commit;

-- Prova:
-- select tgname from pg_trigger where tgname = 'notify_photo_request_trigger';  -- 1
