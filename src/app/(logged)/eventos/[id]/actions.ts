"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createPayment, findOrCreateCustomer } from "@/lib/asaas";
import { effectiveSubscriptionStatus } from "@/lib/subscription";

export async function inscrever(formData: FormData) {
  const eventId = formData.get("event_id") as string;
  const cpfCnpj = (formData.get("cpf_cnpj") as string)?.replace(/\D/g, "");
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: billing } = await supabase
    .from("billing_profiles")
    .select("asaas_customer_id")
    .eq("user_id", user.id)
    .maybeSingle();

  if (!billing?.asaas_customer_id && !cpfCnpj) {
    redirect(`/eventos/${eventId}?error=${encodeURIComponent("Informe seu CPF para continuar")}`);
  }

  let registrationError: string | null = null;

  try {
    const { data: event } = await supabase
      .from("events")
      .select("title, price, plus_price")
      .eq("id", eventId)
      .single();

    const { data: profile } = await supabase
      .from("users")
      .select("name, email")
      .eq("id", user.id)
      .single();

    const { data: subscription } = await supabase
      .from("subscriptions")
      .select("plan, status, overdue_since")
      .eq("user_id", user.id)
      .maybeSingle();

    const isPlusActive =
      subscription?.plan === "plus" &&
      ["active", "overdue"].includes(
        effectiveSubscriptionStatus(subscription.status, subscription.overdue_since),
      );

    const chargedPrice =
      isPlusActive && event!.plus_price !== null ? Number(event!.plus_price) : Number(event!.price);

    let asaasCustomerId = billing?.asaas_customer_id as string | undefined;

    if (!asaasCustomerId) {
      const customer = await findOrCreateCustomer({
        name: profile!.name,
        cpfCnpj,
        email: profile!.email,
        externalReference: user.id,
      });
      asaasCustomerId = customer.id;

      await supabase
        .from("billing_profiles")
        .upsert({ user_id: user.id, cpf_cnpj: cpfCnpj, asaas_customer_id: asaasCustomerId }, { onConflict: "user_id" });
    }

    let asaasPaymentId: string | null = null;
    let paymentUrl: string | null = null;

    if (chargedPrice > 0) {
      const payment = await createPayment({
        customer: asaasCustomerId,
        billingType: "UNDEFINED",
        value: chargedPrice,
        dueDate: new Date().toISOString().slice(0, 10),
        description: `Secret — inscrição em ${event!.title}`,
        externalReference: `${eventId}:${user.id}`,
      });
      asaasPaymentId = payment.id;
      paymentUrl = payment.invoiceUrl;
    }

    const { error } = await supabase.from("event_registrations").insert({
      event_id: eventId,
      user_id: user.id,
      status: "pending",
      payment_status: asaasPaymentId ? "pending" : "not_required",
      asaas_payment_id: asaasPaymentId,
      payment_url: paymentUrl,
    });

    registrationError = error?.message ?? null;
  } catch (err) {
    registrationError = err instanceof Error ? err.message : "Erro ao processar inscrição";
  }

  if (registrationError) {
    // O detalhe técnico (ex.: erro do Asaas) vai pro log do servidor, não pra
    // tela — o usuário vê só uma mensagem amigável, sem vazar interno.
    console.error("inscrever falhou:", registrationError);
    redirect(
      `/eventos/${eventId}?error=${encodeURIComponent(
        "Não consegui concluir sua inscrição agora. Tente de novo em instantes — se continuar, fale com o suporte.",
      )}`,
    );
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

// Admin: convida um perfil específico.
export async function convidarPerfil(formData: FormData) {
  const eventId = formData.get("event_id") as string;
  const userId = formData.get("user_id") as string;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { error } = await supabase.rpc("invite_profile_to_event", {
    p_event_id: eventId,
    p_user_id: userId,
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
