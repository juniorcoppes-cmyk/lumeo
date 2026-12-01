"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export async function inscrever(formData: FormData) {
  const eventId = formData.get("event_id") as string;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // O app NÃO tem gateway de pagamento. Confirmar vaga é controle de presença
  // (RSVP), sem cobrança e sem CPF — o preço do evento é só informativo (pago
  // no local). Quando houver gateway, aqui volta a lógica de cobrança.
  const { error } = await supabase.from("event_registrations").insert({
    event_id: eventId,
    user_id: user.id,
    status: "confirmed",
    payment_status: "not_required",
  });

  if (error) {
    console.error("inscrever falhou:", error.message);
    redirect(
      `/eventos/${eventId}?error=${encodeURIComponent(
        "Não consegui confirmar sua vaga agora. Tente de novo em instantes.",
      )}`,
    );
  }

  // Se veio de um convite, confirmar presença também aceita o convite (some do
  // Início) e marca o aviso como lido — pra não ficar duas confirmações soltas.
  const { data: inv } = await supabase
    .from("event_invites")
    .select("id, status")
    .eq("event_id", eventId)
    .eq("invitee_id", user.id)
    .maybeSingle();
  if (inv?.id && inv.status !== "accepted") {
    await supabase.rpc("respond_invite", { p_invite_id: inv.id, p_status: "accepted" });
    await supabase
      .from("notifications")
      .update({ read_at: new Date().toISOString() })
      .eq("user_id", user.id)
      .eq("type", "event_invite")
      .eq("related_event_id", eventId)
      .is("read_at", null);
  }

  revalidatePath(`/eventos/${eventId}`);
}

// Cancelar a própria presença (apaga a inscrição; dá pra confirmar de novo).
export async function cancelarPresenca(formData: FormData) {
  const eventId = formData.get("event_id") as string;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { error } = await supabase.rpc("cancelar_presenca", { p_event_id: eventId });
  if (error) {
    console.error("cancelar_presenca falhou:", error.message);
  }
  revalidatePath(`/eventos/${eventId}`);
}

export async function fazerCheckin(formData: FormData) {
  const eventId = formData.get("event_id") as string;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // A função no banco confere a janela (só no dia) e que a pessoa está inscrita.
  const { error } = await supabase.rpc("check_in_event", { p_event_id: eventId });

  if (error) {
    redirect(`/eventos/${eventId}?error=${encodeURIComponent(error.message)}`);
  }

  revalidatePath(`/eventos/${eventId}`);
}

export async function convidarPorSelo(formData: FormData) {
  const eventId = formData.get("event_id") as string;
  const badgeId = (formData.get("badge_id") as string)?.trim();
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: invitee } = await supabase
    .from("users")
    .select("id")
    .eq("verification_badge_id", badgeId)
    .maybeSingle();

  if (!invitee) {
    redirect(`/eventos/${eventId}?error=${encodeURIComponent("Selo não encontrado")}`);
  }

  await supabase.from("event_invites").insert({
    event_id: eventId,
    inviter_id: user.id,
    invitee_id: invitee!.id,
  });

  revalidatePath(`/eventos/${eventId}`);
}

// Admin: convida todos os membros verificados que ainda não têm convite.
export async function convidarComunidade(formData: FormData) {
  const eventId = formData.get("event_id") as string;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { error } = await supabase.rpc("invite_community_to_event", { p_event_id: eventId });
  if (error) {
    redirect(`/eventos/${eventId}?error=${encodeURIComponent(error.message)}`);
  }
  revalidatePath(`/eventos/${eventId}`);
}

// Admin: convida um perfil específico, com valor especial (desconto) opcional.
export async function convidarPerfil(formData: FormData) {
  const eventId = formData.get("event_id") as string;
  const userId = formData.get("user_id") as string;
  const precoRaw = (formData.get("custom_price") as string)?.trim();
  // Aceita "30" ou "30,00"; vazio = valor normal do evento.
  const customPrice = precoRaw ? Number(precoRaw.replace(",", ".")) : null;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { error } = await supabase.rpc("invite_profile_to_event", {
    p_event_id: eventId,
    p_user_id: userId,
    p_custom_price: Number.isFinite(customPrice as number) ? customPrice : null,
  });
  if (error) {
    redirect(`/eventos/${eventId}?error=${encodeURIComponent(error.message)}`);
  }
  revalidatePath(`/eventos/${eventId}`);
}

// Admin: desconvida um perfil (remove o convite; volta a ser convidável).
export async function desconvidarPerfil(formData: FormData) {
  const eventId = formData.get("event_id") as string;
  const userId = formData.get("user_id") as string;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { error } = await supabase.rpc("uninvite_profile_from_event", {
    p_event_id: eventId,
    p_user_id: userId,
  });
  if (error) {
    redirect(`/eventos/${eventId}?error=${encodeURIComponent(error.message)}`);
  }
  revalidatePath(`/eventos/${eventId}`);
}

// Convidado: confirma presença ("eu vou") ou ignora. Reusa respond_invite
// (aceito/recusado) e marca o aviso de convite deste evento como lido.
export async function responderConvite(formData: FormData) {
  const eventId = formData.get("event_id") as string;
  const inviteId = formData.get("invite_id") as string;
  const status = formData.get("status") as string;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { error } = await supabase.rpc("respond_invite", {
    p_invite_id: inviteId,
    p_status: status,
  });
  if (error) {
    redirect(`/eventos/${eventId}?error=${encodeURIComponent(error.message)}`);
  }

  await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("user_id", user.id)
    .eq("type", "event_invite")
    .eq("related_event_id", eventId)
    .is("read_at", null);

  revalidatePath(`/eventos/${eventId}`);
}

export async function gerarLinkConvite(formData: FormData) {
  const eventId = formData.get("event_id") as string;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  await supabase.from("event_invites").insert({
    event_id: eventId,
    inviter_id: user.id,
  });

  revalidatePath(`/eventos/${eventId}`);
}
