import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getUser } from "@/lib/supabase/get-user";
import { ExperienceBadge } from "@/components/ExperienceBadge";
import { ComunidadeSearch } from "@/components/ComunidadeSearch";
import { EXPERIENCE_LEVEL_LABELS, EXPERIENCE_LEVELS } from "@/lib/experience-level";
import { startGeneralConversation } from "./actions";

export default async function ComunidadePage({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string;
    max_distance_km?: string;
    profile_filter?: string;
    experience_level?: string;
    q?: string;
  }>;
}) {
  const { error, max_distance_km, profile_filter, experience_level, q } = await searchParams;
  const supabase = await createClient();

  const {
    data: { user },
  } = await getUser();
  if (!user) redirect("/login");

  const { data: viewerProfile } = await supabase
    .from("users")
    .select("verification_badge_id, latitude, is_admin, is_support_channel")
    .eq("id", user.id)
    .single();

  const viewerCanBrowse =
    !!viewerProfile?.verification_badge_id ||
    !!viewerProfile?.is_admin ||
    !!viewerProfile?.is_support_channel;

  if (!viewerCanBrowse) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-16">
        <h1 className="text-2xl">Comunidade</h1>
        <p className="mt-2 text-muted">
          A comunidade abre assim que seu padrinho aceitar seu apadrinhamento.
          Enquanto isso, você já pode explorar a página inicial e os eventos.
        </p>
      </main>
    );
  }

  // Total de participantes — só pra admin. A própria função no banco barra
  // quem não é admin (devolve null), então chamar aqui não vaza nada; só
  // chamamos pra admin pra poupar uma consulta pros demais.
  let totalMembros: number | null = null;
  if (viewerProfile?.is_admin) {
    const { data: total } = await supabase.rpc("community_member_count");
    totalMembros = typeof total === "number" ? total : null;
  }

  const { data: people } = await supabase.rpc("browse_verified_users", {
    p_max_distance_km: max_distance_km ? Number(max_distance_km) : null,
    p_profile_filter: profile_filter || null,
    p_experience_level: experience_level || null,
    p_name_query: q || null,
  });

  const peopleWithAvatars = await Promise.all(
    (people ?? []).map(async (p: { id: string; avatar_path: string | null }) => {
      if (!p.avatar_path) return { ...p, avatarUrl: undefined };
      const { data } = await supabase.storage
        .from("profile-photos")
        .createSignedUrl(p.avatar_path, 300);
      return { ...p, avatarUrl: data?.signedUrl };
    }),
  );

  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <h1 className="text-2xl">Comunidade</h1>
      <p className="mt-2 text-muted">
        Outros usuários verificados da plataforma. Quem ativa o modo de
        navegação discreta no perfil não aparece aqui.
      </p>

      {totalMembros !== null && (
        <div className="mt-4 rounded-2xl border border-accent/40 bg-accent-soft/40 p-3 text-sm text-foreground">
          <strong className="text-foreground">{totalMembros}</strong>{" "}
          {totalMembros === 1 ? "participante" : "participantes"} na comunidade.{" "}
          <span className="text-muted">(visível só para a administração)</span>
        </div>
      )}

      <Link href="/comunidade/combinam" className="btn-primary mt-4 inline-block">
        ✨ Quem combina com vocês
      </Link>

      <form method="get" className="card mt-4 flex flex-col gap-3 text-sm">
        <ComunidadeSearch initialQuery={q ?? ""} />

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:items-end">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted">Perfil</span>
          <select
            name="profile_filter"
            defaultValue={profile_filter ?? ""}
            className="input"
          >
            <option value="">Todos</option>
            <option value="casais">Casais</option>
            <option value="homens">Homens</option>
            <option value="mulheres">Mulheres</option>
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted">Experiência</span>
          <select
            name="experience_level"
            defaultValue={experience_level ?? ""}
            className="input"
          >
            <option value="">Todas</option>
            {EXPERIENCE_LEVELS.map((level) => (
              <option key={level} value={level}>
                {EXPERIENCE_LEVEL_LABELS[level]}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted">Distância</span>
          <select
            name="max_distance_km"
            defaultValue={max_distance_km ?? ""}
            className="input"
          >
            <option value="">Qualquer</option>
            <option value="5">Até 5 km</option>
            <option value="25">Até 25 km</option>
            <option value="100">Até 100 km</option>
          </select>
        </label>

        <button type="submit" className="btn-primary">
          Filtrar
        </button>
        </div>
      </form>
      {!viewerProfile.latitude && (
        <p className="mt-2 text-xs text-muted">
          Compartilhe sua localização em{" "}
          <Link href="/perfil">
            /perfil
          </Link>{" "}
          para usar o filtro de distância.
        </p>
      )}

      {/* Recusa de conversa não é erro de sistema: quando o outro perfil só
          fala com quem ele chamou, a mensagem é informação, não falha — e em
          vermelho pareceria que o app quebrou. */}
      {error &&
        (error.startsWith("Esse perfil") ? (
          <p className="mt-4 rounded-xl border border-on-accent-soft/40 bg-on-accent-soft/10 p-3 text-sm text-foreground/90">
            {error}
          </p>
        ) : (
          <p className="mt-4 text-sm text-red-400">{error}</p>
        ))}

      <ul className="mt-6 flex flex-col gap-2">
        {peopleWithAvatars.map(
          (p: {
            id: string;
            name: string;
            profile_type: string;
            verification_badge_id: string;
            experience_level: string | null;
            distance_bucket: string | null;
            avatarUrl?: string;
          }) => (
            <li key={p.id} className="card flex flex-wrap items-center gap-3">
              {p.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={p.avatarUrl}
                  alt=""
                  className="h-10 w-10 shrink-0 rounded-full object-cover"
                />
              ) : (
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[10px] text-muted">
                  Sem foto
                </div>
              )}
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                <Link
                  href={`/perfil/${p.id}`}
                  className="min-w-0 max-w-full truncate font-medium no-underline text-foreground hover:text-accent"
                >
                  {p.name}
                </Link>
                <span className="text-sm text-muted">{p.profile_type}</span>
                <ExperienceBadge level={p.experience_level} />
                {p.distance_bucket && <span className="tag">{p.distance_bucket}</span>}
              </div>
              <form action={startGeneralConversation} className="shrink-0">
                <input type="hidden" name="other_user_id" value={p.id} />
                <button type="submit" className="btn-secondary">
                  Conversar
                </button>
              </form>
            </li>
          ),
        )}
        {peopleWithAvatars.length === 0 && (
          <p className="text-muted">Nenhum outro usuário verificado ainda.</p>
        )}
      </ul>
    </main>
  );
}
