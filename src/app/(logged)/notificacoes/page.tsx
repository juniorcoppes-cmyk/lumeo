import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getUser } from "@/lib/supabase/get-user";
import { formatarDataHora } from "@/lib/datas";

export default async function NotificacoesPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await getUser();
  if (!user) redirect("/login");

  const { data: notifications } = await supabase
    .from("notifications")
    .select("id, type, content, related_user_id, related_post_id, related_event_id, read_at, created_at")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });

  // Pra onde cada aviso leva ao ser tocado:
  // - se é de um POST (tem related_post_id), vai pro feed já rolando até ele;
  // - senão, se há alguém relacionado, vai pro perfil de quem interagiu;
  // - senão, não vira link.
  function destino(n: {
    type: string;
    related_post_id: string | null;
    related_user_id: string | null;
    related_event_id: string | null;
  }): string | null {
    // Pedido pra ver fotos: leva pra MINHA página de Perfil, onde eu aprovo.
    if (n.type === "photo_request") return "/perfil";
    // Convite de evento: leva ao evento, onde confirma presença ou ignora.
    if (n.related_event_id) return `/eventos/${n.related_event_id}`;
    if (n.related_post_id) return `/feed#post-${n.related_post_id}`;
    if (n.related_user_id) return `/perfil/${n.related_user_id}`;
    return null;
  }

  // Mesmo padrão de /chat/[id]: marca como lida ao abrir a página, direto
  // no carregamento (não precisa de botão separado).
  await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("user_id", user.id)
    .is("read_at", null);

  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <h1 className="text-2xl">Notificações</h1>

      <ul className="mt-6 flex flex-col gap-2">
        {notifications?.map((n) => {
          const href = destino(n);
          return (
          <li
            key={n.id}
            className={`card text-sm ${!n.read_at ? "font-bold" : ""}`}
          >
            {href ? (
              <Link href={href}>
                {n.content}
              </Link>
            ) : (
              <span>{n.content}</span>
            )}
            <span className="ml-2 text-xs font-normal text-muted">
              {formatarDataHora(n.created_at)}
            </span>
          </li>
          );
        })}
        {notifications?.length === 0 && (
          <p className="text-muted">Nenhuma notificação ainda.</p>
        )}
      </ul>
    </main>
  );
}
