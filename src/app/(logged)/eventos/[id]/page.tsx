import Link from "next/link";
import { redirect } from "next/navigation";
import { ExperienceBadge } from "@/components/ExperienceBadge";
import { CopyLinkButton } from "@/components/CopyLinkButton";
import { EventMeta } from "@/components/EventMeta";
import { createClient } from "@/lib/supabase/server";
import { getUser } from "@/lib/supabase/get-user";
import { effectiveSubscriptionStatus } from "@/lib/subscription";
import {
  cancelarPresenca,
  convidarComunidade,
  convidarPerfil,
  convidarPorSelo,
  desconvidarPerfil,
  fazerCheckin,
  gerarLinkConvite,
  inscrever,
  responderConvite,
} from "./actions";

export default async function EventoDetalhePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { id } = await params;
  const { error } = await searchParams;
  const supabase = await createClient();

  const {
    data: { user },
  } = await getUser();
  if (!user) redirect("/login");

  const { data: event } = await supabase
    .from("events")
    .select(
      "id, title, event_date, location, address, capacity, price, plus_price, description, photo_story_path, photo_landscape_path",
    )
    .eq("id", id)
    .single();

  if (!event) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-16">
        <h1 className="text-2xl">Evento não encontrado</h1>
      </main>
    );
  }

  const [storyUrl, landscapeUrl] = await Promise.all([
    event.photo_story_path
      ? supabase.storage.from("event-photos").createSignedUrl(event.photo_story_path, 300)
      : Promise.resolve({ data: undefined }),
    event.photo_landscape_path
      ? supabase.storage.from("event-photos").createSignedUrl(event.photo_landscape_path, 300)
      : Promise.resolve({ data: undefined }),
  ]);

  // Nenhuma dessas 6 consultas depende do resultado de outra — rodar em
  // paralelo em vez de sequencial corta a maior parte do tempo de resposta
  // desta página (era o gargalo de performance percebido pelo fundador).
  const [
    { data: profile },
    { data: registration },
    { count: confirmedCount },
    { data: subscription },
    { data: myInvites },
    { count: invitedCount },
  ] = await Promise.all([
    supabase
      .from("users")
      .select("verification_badge_id, is_admin, is_support_channel")
      .eq("id", user.id)
      .single(),
    supabase
      .from("event_registrations")
      .select("status, payment_status, payment_url, checked_in_at")
      .eq("event_id", id)
      .eq("user_id", user.id)
      .maybeSingle(),
    supabase
      .from("event_registrations")
      .select("id", { count: "exact", head: true })
      .eq("event_id", id)
      .eq("status", "confirmed"),
    supabase
      .from("subscriptions")
      .select("plan, status, overdue_since")
      .eq("user_id", user.id)
      .maybeSingle(),
    supabase
      .from("event_invites")
      .select("id, invite_code, status, invitee_id")
      .eq("event_id", id)
      .eq("inviter_id", user.id)
      .order("created_at", { ascending: false }),
    supabase
      .from("event_invites")
      .select("id", { count: "exact", head: true })
      .eq("event_id", id)
      .eq("invitee_id", user.id),
  ]);

  const canRegister =
    !!profile?.verification_badge_id || !!profile?.is_admin || !!profile?.is_support_channel;

  const isFull = (confirmedCount ?? 0) >= event.capacity;

  const isPlusActive =
    subscription?.plan === "plus" &&
    ["active", "overdue"].includes(
      effectiveSubscriptionStatus(subscription.status, subscription.overdue_since),
    );

  // Membro do grupo do evento = inscrito (não cancelado) ou indicado por selo.
  const isEventMember =
    (!!registration && registration.status !== "cancelled") || (invitedCount ?? 0) > 0;

  // Check-in só no dia do evento — mesma janela da função no banco
  // (de 12h antes a 8h depois do início).
  const eventStartMs = new Date(event.event_date).getTime();
  const nowMs = Date.now();
  const checkinOpen =
    nowMs >= eventStartMs - 12 * 3_600_000 && nowMs <= eventStartMs + 8 * 3_600_000;
  const canCheckIn = !!registration && registration.status !== "cancelled";

  // A RPC já restringe a lista a quem também está confirmado no mesmo
  // evento (ver confirmed_attendees_for_event) — não expõe presença pra
  // quem só está navegando/não confirmou.
  // Lista de confirmados visível a QUALQUER verificado (conta + nomes).
  const { data: confirmadosRaw } = canRegister
    ? await supabase.rpc("event_confirmed_attendees", { p_event_id: id })
    : { data: [] };
  const confirmados = (confirmadosRaw ?? []) as {
    user_id: string;
    name: string;
    verification_badge_id: string | null;
  }[];
  const confirmado = registration?.status === "confirmed";

  // Presença AO VIVO: quem já fez check-in, visível a qualquer verificado, só
  // durante a janela do evento. A RPC pode não existir ainda (antes da
  // migração); nesse caso vem vazio e a seção simplesmente não aparece.
  const { data: presentesAgora } =
    canRegister && checkinOpen
      ? await supabase.rpc("event_present_now", { p_event_id: id })
      : { data: [] };
  const presentes = (presentesAgora ?? []) as {
    user_id: string;
    name: string;
    verification_badge_id: string | null;
    checked_in_at: string;
  }[];

  // Convite que ESTE usuário recebeu pra este evento (pra confirmar/ignorar).
  const { data: receivedInvite } = await supabase
    .from("event_invites")
    .select("id, status, custom_price")
    .eq("event_id", id)
    .eq("invitee_id", user.id)
    .maybeSingle();

  // Painel do admin: comunidade com status de convite neste evento.
  const { data: communityInvites } = profile?.is_admin
    ? await supabase.rpc("event_community_invites", { p_event_id: id })
    : { data: [] };
  const convidaveis = (communityInvites ?? []) as {
    user_id: string;
    name: string;
    invite_id: string | null;
    invite_status: string | null;
    custom_price: number | null;
  }[];
  const naoConvidados = convidaveis.filter((c) => !c.invite_id).length;

  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      {storyUrl.data?.signedUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={storyUrl.data.signedUrl}
          alt=""
          className="block aspect-[9/16] w-full max-w-xs rounded-2xl object-cover md:hidden"
        />
      )}
      {landscapeUrl.data?.signedUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={landscapeUrl.data.signedUrl}
          alt=""
          className="hidden aspect-[16/9] w-full rounded-2xl object-cover md:block"
        />
      )}

      <h1 className="mt-4 text-2xl">{event.title}</h1>
      <EventMeta
        eventDate={event.event_date}
        location={event.location}
        address={event.address}
        className="mt-3"
      />
      <p className="mt-2 text-sm text-muted">
        {Number(event.price) > 0 ? `R$ ${Number(event.price).toFixed(2)}` : "Gratuito"}
      </p>
      {event.plus_price !== null && (
        <p className={`text-sm ${isPlusActive ? "font-medium text-foreground" : "text-muted"}`}>
          Preço especial pra assinantes Plus: R$ {Number(event.plus_price).toFixed(2)}
          {!isPlusActive && (
            <>
              {" "}
              ·{" "}
              <Link href="/assinatura">
                Assine o Plus
              </Link>
            </>
          )}
        </p>
      )}
      {event.description && (
        // whitespace-pre-line: preserva as quebras de linha/parágrafos exatamente
        // como foram digitados (o <p> normal juntaria tudo numa linha só).
        <p className="mt-2 whitespace-pre-line text-foreground/90">{event.description}</p>
      )}

      {error && <p className="mt-4 text-sm text-red-400">{error}</p>}

      {/* UM lugar só pra confirmar presença — antes havia blocos sobrepostos
          (convite + status + "confirmar vaga") e a pessoa não sabia onde clicar. */}
      {canRegister ? (
        confirmado ? (
          <div className="mt-6 rounded-2xl border border-green-700/50 bg-green-900/20 p-4">
            <p className="text-sm font-medium text-green-300">
              ✓ Presença confirmada! Você está na lista deste evento.
            </p>
            {receivedInvite?.custom_price !== null && receivedInvite?.custom_price !== undefined && (
              <p className="mt-1 text-sm text-foreground">
                Seu valor especial: <strong className="text-accent">R$ {Number(receivedInvite.custom_price).toFixed(2)}</strong>
              </p>
            )}
            <form action={cancelarPresenca} className="mt-2">
              <input type="hidden" name="event_id" value={event.id} />
              <button type="submit" className="text-xs text-red-400 hover:underline">
                Cancelar presença
              </button>
            </form>
          </div>
        ) : (
          <div className="mt-6 rounded-2xl border border-accent/40 bg-accent-soft/40 p-4">
            {receivedInvite && receivedInvite.status !== "declined" && (
              <p className="text-sm text-foreground">
                Você foi convidado para este evento. 🎉
                {receivedInvite.custom_price !== null && (
                  <>
                    {" "}
                    <strong className="text-accent">
                      Seu valor especial: R$ {Number(receivedInvite.custom_price).toFixed(2)}
                    </strong>
                  </>
                )}
              </p>
            )}
            {isFull && (
              <p className="mt-1 text-sm text-on-accent-soft">
                Evento lotado — sua confirmação entra na lista de espera.
              </p>
            )}
            <div className="mt-2 flex flex-wrap gap-2">
              <form action={inscrever}>
                <input type="hidden" name="event_id" value={event.id} />
                <button type="submit" className="btn-primary">
                  {isFull ? "Entrar na lista de espera" : "Confirmar presença"}
                </button>
              </form>
              {receivedInvite && receivedInvite.status === "sent" && (
                <form action={responderConvite}>
                  <input type="hidden" name="event_id" value={event.id} />
                  <input type="hidden" name="invite_id" value={receivedInvite.id} />
                  <input type="hidden" name="status" value="declined" />
                  <button type="submit" className="btn-secondary">Ignorar convite</button>
                </form>
              )}
            </div>
          </div>
        )
      ) : (
        <p className="mt-6 text-sm text-muted">
          Sua verificação de identidade ainda não foi aprovada — isso é
          necessário antes de confirmar presença em um evento.
        </p>
      )}

      {canCheckIn && (
        <div className="mt-6">
          {registration!.checked_in_at ? (
            <p className="text-sm font-medium text-green-400">
              ✓ Check-in feito — presença confirmada.
            </p>
          ) : checkinOpen ? (
            <form action={fazerCheckin}>
              <input type="hidden" name="event_id" value={event.id} />
              <button type="submit" className="btn-primary">
                Fazer check-in
              </button>
            </form>
          ) : (
            <p className="text-sm text-muted">
              O check-in pra confirmar sua presença abre no dia do evento.
            </p>
          )}
        </div>
      )}

      {(isEventMember || profile?.is_admin) && (
        <div className="mt-6 flex flex-wrap items-center gap-4">
          {isEventMember && (
            <Link href={`/eventos/${event.id}/grupo`} className="btn-secondary inline-block">
              💬 Chat do grupo
            </Link>
          )}
          {profile?.is_admin && (
            <Link href={`/eventos/${event.id}/presenca`} className="text-sm">
              Ver lista de presença
            </Link>
          )}
        </div>
      )}

      {checkinOpen && presentes.length > 0 && (
        <div className="mt-10 border-t border-line pt-6">
          <h2 className="text-lg text-green-400">No local agora</h2>
          <p className="mt-1 text-sm text-muted">
            Quem já fez check-in neste evento.
          </p>
          <ul className="mt-3 flex flex-col gap-2">
            {presentes.map((p) => (
              <li key={p.user_id} className="flex items-center justify-between gap-2">
                <Link
                  href={`/perfil/${p.user_id}`}
                  className="text-sm font-medium text-foreground no-underline hover:text-accent"
                >
                  {p.name}
                </Link>
                <span className="text-xs text-green-400">✓ presente</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-10 border-t border-line pt-6">
        <h2 className="text-lg">
          Confirmados{" "}
          <span className="text-base font-normal text-muted">({confirmados.length})</span>
        </h2>
        {confirmados.length > 0 ? (
          <ul className="mt-3 flex flex-col gap-2">
            {confirmados.map((c) => (
              <li key={c.user_id} className="flex items-center gap-2">
                <Link
                  href={`/perfil/${c.user_id}`}
                  className="text-sm font-medium no-underline text-foreground hover:text-accent"
                >
                  {c.name}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-muted">Ninguém confirmou presença ainda.</p>
        )}
      </div>

      {profile?.is_admin && (
        <div className="mt-10 border-t border-line pt-6">
          <h2 className="text-lg">Convidar a comunidade</h2>
          <p className="mt-1 text-sm text-muted">
            O convite chega como notificação, e a pessoa confirma presença ou
            ignora. Quem já foi convidado não recebe de novo; dá pra desconvidar.
            Quem entrar depois aparece aqui pra você convidar. No convite
            individual, dá pra pôr um <strong className="text-foreground">valor especial</strong>{" "}
            (desconto) só pra aquela pessoa — em branco, vale o preço normal
            (R$ {Number(event.price).toFixed(2)}).
          </p>
          <form action={convidarComunidade} className="mt-3">
            <input type="hidden" name="event_id" value={event.id} />
            <button
              type="submit"
              disabled={naoConvidados === 0}
              className="btn-primary disabled:opacity-50"
            >
              {naoConvidados > 0
                ? `Convidar todos que faltam (${naoConvidados})`
                : "Todos já foram convidados"}
            </button>
          </form>

          <ul className="mt-4 flex flex-col divide-y divide-line">
            {convidaveis.map((c) => (
              <li key={c.user_id} className="flex items-center justify-between gap-2 py-2">
                <Link
                  href={`/perfil/${c.user_id}`}
                  className="text-sm font-medium text-foreground no-underline hover:text-accent"
                >
                  {c.name}
                </Link>
                {c.invite_id ? (
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-muted">
                      {c.invite_status === "accepted"
                        ? "✓ confirmou"
                        : c.invite_status === "declined"
                          ? "ignorou"
                          : "convidado"}
                      {c.custom_price !== null && ` · R$ ${Number(c.custom_price).toFixed(2)}`}
                    </span>
                    <form action={desconvidarPerfil}>
                      <input type="hidden" name="event_id" value={event.id} />
                      <input type="hidden" name="user_id" value={c.user_id} />
                      <button type="submit" className="text-xs text-red-400 hover:underline">
                        Desconvidar
                      </button>
                    </form>
                  </div>
                ) : (
                  <form action={convidarPerfil} className="flex items-center gap-1">
                    <input type="hidden" name="event_id" value={event.id} />
                    <input type="hidden" name="user_id" value={c.user_id} />
                    <input
                      type="number"
                      name="custom_price"
                      min={0}
                      step="0.01"
                      placeholder="R$ (opc.)"
                      className="input !w-24 !px-2 !py-1 !text-xs"
                    />
                    <button type="submit" className="btn-secondary !px-3 !py-1 !text-xs">
                      Convidar
                    </button>
                  </form>
                )}
              </li>
            ))}
            {convidaveis.length === 0 && (
              <li className="py-2 text-sm text-muted">Nenhum membro verificado ainda.</li>
            )}
          </ul>
        </div>
      )}

      <div className="mt-10 border-t border-line pt-6">
        <h2 className="text-lg">Indicar este evento</h2>

        <form action={convidarPorSelo} className="mt-3 flex items-center gap-2">
          <input type="hidden" name="event_id" value={event.id} />
          <input
            type="text"
            name="badge_id"
            placeholder="Selo de quem você quer indicar"
            required
            className="input text-sm"
          />
          <button type="submit" className="btn-secondary">
            Indicar
          </button>
        </form>

        <form action={gerarLinkConvite} className="mt-3">
          <input type="hidden" name="event_id" value={event.id} />
          <button type="submit" className="btn-secondary">
            Gerar link de convite
          </button>
        </form>

        {myInvites && myInvites.length > 0 && (
          <ul className="mt-4 flex flex-col gap-2 text-sm text-muted">
            {myInvites.map((invite) => (
              <li key={invite.id} className="flex items-center gap-2">
                <span>
                  {invite.invitee_id ? "Indicado por selo" : "Link"}: /convite/{invite.invite_code} —{" "}
                  {invite.status}
                </span>
                {!invite.invitee_id && (
                  <CopyLinkButton path={`/convite/${invite.invite_code}`} />
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}
