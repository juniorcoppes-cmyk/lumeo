import { createClient } from "@/lib/supabase/server";
import { formatarDataHora } from "@/lib/datas";
import { CopyLinkButton } from "@/components/CopyLinkButton";
import { WhatsAppInviteButton } from "@/components/WhatsAppInviteButton";
import { aprovarELiberar, updateRequestStatus } from "./actions";

type AccessRequest = {
  id: string;
  apelido: string;
  contact_type: string;
  contact_value: string;
  cidade: string | null;
  profile_type: string;
  reason: string | null;
  status: string;
  created_at: string;
  invite_id: string | null;
  invite: { invite_code: string; used_at: string | null } | null;
};

const STATUS_LABEL: Record<string, string> = {
  novo: "Novo",
  conversando: "Conversando",
  aprovado: "Aprovado",
  recusado: "Recusado",
};

export default async function AdminSolicitacoesPage() {
  const supabase = await createClient();
  const { data: requests } = await supabase
    .from("access_requests")
    .select(
      "id, apelido, contact_type, contact_value, cidade, profile_type, reason, status, created_at, invite_id, invite:platform_invites(invite_code, used_at)",
    )
    .order("created_at", { ascending: false });

  // O join vem como array quando o PostgREST não sabe que é 1-pra-1.
  const lista = ((requests ?? []) as unknown[]).map((r) => {
    const row = r as AccessRequest & { invite: unknown };
    const convite = Array.isArray(row.invite) ? row.invite[0] : row.invite;
    return { ...row, invite: (convite ?? null) as AccessRequest["invite"] };
  });

  // Separa em grupos pra lista principal não ficar entupida. "A resolver" é o
  // que pede decisão sua; o resto vai pra seções recolhidas embaixo.
  const aResolver = lista.filter((r) => !r.invite && r.status !== "recusado");
  const aguardando = lista.filter((r) => r.invite && !r.invite.used_at);
  const jaEntraram = lista.filter((r) => r.invite?.used_at);
  const recusados = lista.filter((r) => !r.invite && r.status === "recusado");

  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <h1 className="text-2xl">Solicitações de ingresso</h1>
      <p className="mt-2 text-sm text-muted">
        Pessoas que pediram para entrar sem convite. Converse pelo contato que
        elas deixaram e, quando decidir aceitar, use “Aprovar e gerar convite”:
        o link sai pronto, dá pra mandar no WhatsApp num clique, e quem aprovou
        vira o padrinho. Depois de enviado, o pedido vai pra “Aguardando
        ingresso” aqui embaixo e sai da frente.
      </p>

      <h2 className="mt-8 text-lg">A resolver</h2>
      <ul className="mt-3 flex flex-col gap-3">
        {aResolver.map((r) => (
          <SolicitacaoItem key={r.id} r={r} />
        ))}
        {aResolver.length === 0 && (
          <p className="text-sm text-muted">Nada pendente de decisão. 🎉</p>
        )}
      </ul>

      {aguardando.length > 0 && (
        <details className="mt-8" open>
          <summary className="cursor-pointer text-lg">
            Aguardando ingresso{" "}
            <span className="text-sm font-normal text-muted">({aguardando.length})</span>
          </summary>
          <p className="mt-1 text-xs text-muted">
            Convite gerado, esperando a pessoa se cadastrar. Mande o link por aqui.
          </p>
          <ul className="mt-3 flex flex-col gap-3">
            {aguardando.map((r) => (
              <SolicitacaoItem key={r.id} r={r} />
            ))}
          </ul>
        </details>
      )}

      {jaEntraram.length > 0 && (
        <details className="mt-6">
          <summary className="cursor-pointer text-lg">
            Já entraram{" "}
            <span className="text-sm font-normal text-muted">({jaEntraram.length})</span>
          </summary>
          <ul className="mt-3 flex flex-col gap-3">
            {jaEntraram.map((r) => (
              <SolicitacaoItem key={r.id} r={r} />
            ))}
          </ul>
        </details>
      )}

      {recusados.length > 0 && (
        <details className="mt-6">
          <summary className="cursor-pointer text-lg text-muted">
            Recusados{" "}
            <span className="text-sm font-normal text-muted">({recusados.length})</span>
          </summary>
          <ul className="mt-3 flex flex-col gap-3">
            {recusados.map((r) => (
              <SolicitacaoItem key={r.id} r={r} />
            ))}
          </ul>
        </details>
      )}

      {lista.length === 0 && (
        <p className="mt-6 text-muted">Nenhuma solicitação ainda.</p>
      )}
    </main>
  );
}

function SolicitacaoItem({ r }: { r: AccessRequest }) {
  return (
    <li className="card flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-foreground">
          {r.apelido}{" "}
          <span className="text-sm font-normal text-muted">
            · {r.profile_type === "casal" ? "Casal" : "Solteiro(a)"}
            {r.cidade ? ` · ${r.cidade}` : ""}
          </span>
        </span>
        <span className="text-xs text-muted">{formatarDataHora(r.created_at)}</span>
      </div>

      <div className="text-sm">
        <span className="text-muted">
          {r.contact_type === "whatsapp" ? "WhatsApp" : "E-mail"}:{" "}
        </span>
        <span className="text-foreground">{r.contact_value}</span>
      </div>

      {r.reason && <p className="text-sm text-foreground/90">“{r.reason}”</p>}

      {r.invite?.invite_code ? (
        <div className="rounded-xl border border-green-700/40 bg-green-900/20 p-3 text-sm">
          <p className="text-green-200">
            {r.invite.used_at
              ? "Convite já usado — a pessoa se cadastrou."
              : "Convite gerado. Mande este link pra ela:"}
          </p>
          {!r.invite.used_at && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <code className="break-all rounded-lg bg-background/40 px-2 py-1 text-xs text-muted">
                /cadastro/dados?code={r.invite.invite_code}
              </code>
              <CopyLinkButton path={`/cadastro/dados?code=${r.invite.invite_code}`} />
              {r.contact_type === "whatsapp" && (
                <WhatsAppInviteButton
                  phone={r.contact_value}
                  path={`/cadastro/dados?code=${r.invite.invite_code}`}
                />
              )}
            </div>
          )}
        </div>
      ) : (
        r.status !== "recusado" && (
          <form action={aprovarELiberar}>
            <input type="hidden" name="id" value={r.id} />
            <button type="submit" className="btn-primary !px-3 !py-1.5 !text-sm">
              Aprovar e gerar convite
            </button>
          </form>
        )
      )}

      <form action={updateRequestStatus} className="mt-1 flex items-center gap-2">
        <input type="hidden" name="id" value={r.id} />
        <select name="status" defaultValue={r.status} className="input !py-1 !text-sm">
          {Object.entries(STATUS_LABEL).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <button type="submit" className="btn-secondary !px-3 !py-1 !text-xs">
          Salvar
        </button>
      </form>
    </li>
  );
}
