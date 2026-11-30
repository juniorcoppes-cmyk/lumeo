-- AVISOS (curtida + comentário + resposta) e CONTAGEM DA COMUNIDADE (só adm).
--
-- Pedidos do fundador (29/11/2026):
--   1. Avisar a pessoa quando alguém mexe no que é dela — curtida/comentário na
--      foto do álbum E no post do feed, além da resposta a um comentário. Até
--      aqui só havia aviso de comentário em foto do álbum.
--   2. O aviso leva ao PERFIL de quem curtiu/comentou (related_user_id) — é por
--      ali que se "vê quem curtiu".
--   3. Admin poder ver quantas pessoas há na comunidade.
--
-- Endurecimentos desta versão (revisão 29/11):
--   - `coalesce(nome,'Alguém')`: nome vazio NÃO pode derrubar a curtida/comentário
--     (o insert do aviso roda dentro do trigger; content é NOT NULL).
--   - Anti-spam: descurtir e curtir de novo não empilha avisos — só gera um novo
--     se não houver um aviso NÃO LIDO da mesma pessoa no mesmo item.
--   - Coluna `related_post_id`: guarda qual post é (parelha de related_photo_id);
--     serve ao anti-spam de post e a um futuro link direto pro post.
--
-- Só TRIGGER (security definer) cria notificação — nunca o usuário; não há (nem
-- pode haver) policy de insert pra usuário comum.

begin;

-- Coluna pra identificar o post do aviso (nullable; sem backfill). Cascade:
-- post apagado leva junto os avisos que apontam pra ele (nada de aviso órfão).
alter table notifications add column if not exists related_post_id uuid
  references timeline_posts (id) on delete cascade;

-- Abrir os tipos. A constraint ANTIGA já limitava a 'photo_comment', então a
-- tabela só contém esse tipo — trocar pela lista ampliada não falha.
alter table notifications drop constraint if exists notifications_type_check;
alter table notifications add constraint notifications_type_check
  check (type in (
    'photo_comment',   -- comentário em foto do álbum (já existia)
    'photo_like',      -- curtida em foto do álbum
    'post_comment',    -- comentário em post do feed
    'post_like',       -- curtida em post do feed
    'comment_reply'    -- resposta a um comentário (álbum ou feed)
  ));

-- ─── Comentário/resposta em FOTO do álbum ─────────────────────────────────
-- Mantém o trigger antigo (notify_photo_comment_trigger, de julho) e só troca o
-- corpo da função: aviso pro dono + aviso de resposta pra quem foi respondido.
create or replace function notify_photo_comment()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_owner_id uuid; v_author_name text; v_reply_to_author uuid;
begin
  select user_id into v_owner_id from profile_photos where id = new.photo_id;
  select coalesce(nullif(trim(name),''),'Alguém') into v_author_name from users where id = new.author_id;

  if v_owner_id is not null and v_owner_id <> new.author_id then
    insert into notifications (user_id, type, content, related_photo_id, related_user_id)
    values (v_owner_id, 'photo_comment', v_author_name || ' comentou na sua foto',
            new.photo_id, new.author_id);
  end if;

  if new.reply_to is not null then
    select author_id into v_reply_to_author from photo_comments where id = new.reply_to;
    if v_reply_to_author is not null
       and v_reply_to_author <> new.author_id
       and v_reply_to_author <> coalesce(v_owner_id, '00000000-0000-0000-0000-000000000000'::uuid) then
      insert into notifications (user_id, type, content, related_photo_id, related_user_id)
      values (v_reply_to_author, 'comment_reply', v_author_name || ' respondeu seu comentário',
              new.photo_id, new.author_id);
    end if;
  end if;

  return new;
end; $$;

-- ─── Curtida em FOTO do álbum ─────────────────────────────────────────────
create or replace function notify_photo_like()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_owner_id uuid; v_author_name text;
begin
  select user_id into v_owner_id from profile_photos where id = new.photo_id;
  if v_owner_id is not null and v_owner_id <> new.user_id
     and not exists (
       select 1 from notifications
       where user_id = v_owner_id and type = 'photo_like'
         and related_user_id = new.user_id and related_photo_id = new.photo_id
         and read_at is null
     ) then
    select coalesce(nullif(trim(name),''),'Alguém') into v_author_name from users where id = new.user_id;
    insert into notifications (user_id, type, content, related_photo_id, related_user_id)
    values (v_owner_id, 'photo_like', v_author_name || ' curtiu sua foto',
            new.photo_id, new.user_id);
  end if;
  return new;
end; $$;

drop trigger if exists notify_photo_like_trigger on photo_likes;
create trigger notify_photo_like_trigger after insert on photo_likes
  for each row execute function notify_photo_like();

-- ─── Comentário/resposta em POST do feed ──────────────────────────────────
create or replace function notify_post_comment()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_owner_id uuid; v_author_name text; v_reply_to_author uuid;
begin
  select user_id into v_owner_id from timeline_posts where id = new.post_id;
  select coalesce(nullif(trim(name),''),'Alguém') into v_author_name from users where id = new.author_id;

  if v_owner_id is not null and v_owner_id <> new.author_id then
    insert into notifications (user_id, type, content, related_user_id, related_post_id)
    values (v_owner_id, 'post_comment', v_author_name || ' comentou no seu post',
            new.author_id, new.post_id);
  end if;

  if new.reply_to is not null then
    select author_id into v_reply_to_author from post_comments where id = new.reply_to;
    if v_reply_to_author is not null
       and v_reply_to_author <> new.author_id
       and v_reply_to_author <> coalesce(v_owner_id, '00000000-0000-0000-0000-000000000000'::uuid) then
      insert into notifications (user_id, type, content, related_user_id, related_post_id)
      values (v_reply_to_author, 'comment_reply', v_author_name || ' respondeu seu comentário',
              new.author_id, new.post_id);
    end if;
  end if;

  return new;
end; $$;

drop trigger if exists notify_post_comment_trigger on post_comments;
create trigger notify_post_comment_trigger after insert on post_comments
  for each row execute function notify_post_comment();

-- ─── Curtida em POST do feed ──────────────────────────────────────────────
create or replace function notify_post_like()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_owner_id uuid; v_author_name text;
begin
  select user_id into v_owner_id from timeline_posts where id = new.post_id;
  if v_owner_id is not null and v_owner_id <> new.user_id
     and not exists (
       select 1 from notifications
       where user_id = v_owner_id and type = 'post_like'
         and related_user_id = new.user_id and related_post_id = new.post_id
         and read_at is null
     ) then
    select coalesce(nullif(trim(name),''),'Alguém') into v_author_name from users where id = new.user_id;
    insert into notifications (user_id, type, content, related_user_id, related_post_id)
    values (v_owner_id, 'post_like', v_author_name || ' curtiu seu post',
            new.user_id, new.post_id);
  end if;
  return new;
end; $$;

drop trigger if exists notify_post_like_trigger on post_likes;
create trigger notify_post_like_trigger after insert on post_likes
  for each row execute function notify_post_like();

-- ─── Contagem de participantes da comunidade (só admin) ───────────────────
create or replace function community_member_count()
returns integer language sql security definer set search_path = public stable as $$
  select case
    when (select is_admin from users where id = auth.uid())
      then (select count(*)::int from users
            where verification_badge_id is not null
              and coalesce(is_support_channel, false) = false)
    else null
  end;
$$;

revoke execute on function public.community_member_count() from public, anon;
grant execute on function public.community_member_count() to authenticated;

commit;

-- Provas:
-- select tgname from pg_trigger where tgname in
--   ('notify_photo_like_trigger','notify_post_comment_trigger','notify_post_like_trigger');  -- 3
-- select proname from pg_proc where proname = 'community_member_count';  -- 1
