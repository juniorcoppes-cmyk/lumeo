import Link from "next/link";
import { EventMeta } from "./EventMeta";

// O cartão de evento, usado na lista dos próximos e na dos que já
// aconteceram. Num evento passado não faz sentido anunciar vaga: ninguém
// mais vai se inscrever, e "Esgotado" num baile de três meses atrás confunde
// em vez de informar.
export type EventoNoCartao = {
  id: string;
  title: string;
  event_date: string;
  location: string;
  address: string | null;
  capacity: number;
  price: number;
  confirmed_count: number;
  thumbUrl?: string;
};

export function CardEvento({
  evento,
  passado = false,
}: {
  evento: EventoNoCartao;
  passado?: boolean;
}) {
  const vagas = evento.capacity - Number(evento.confirmed_count);
  const preco =
    Number(evento.price) > 0 ? `R$ ${Number(evento.price).toFixed(2)}` : "Gratuito";

  return (
    <li
      className={`overflow-hidden rounded-2xl border border-line bg-surface shadow-[0_8px_24px_-12px_rgba(214,82,79,0.25)] transition-colors hover:border-accent ${
        passado ? "opacity-75" : ""
      }`}
    >
      {/* O CARD INTEIRO é o link (antes só o título era, e ninguém percebia
          que dava pra clicar). O botão embaixo deixa a ação óbvia. */}
      <Link href={`/eventos/${evento.id}`} className="block no-underline">
        {evento.thumbUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={evento.thumbUrl} alt="" className="aspect-[16/9] w-full object-cover" />
        )}
        <div className="p-4">
          <h3 className="text-lg font-medium text-foreground">{evento.title}</h3>
          <EventMeta
            eventDate={evento.event_date}
            location={evento.location}
            address={evento.address}
            className="mt-2"
          />
          <p className="mt-2 text-sm text-muted">
            {passado
              ? `${preco} · ${Number(evento.confirmed_count)} ${
                  Number(evento.confirmed_count) === 1 ? "pessoa foi" : "pessoas foram"
                }`
              : `${preco} · ${vagas > 0 ? `${vagas} vagas restantes` : "Esgotado"}`}
          </p>
          <span
            className={`mt-4 block w-full text-center ${passado ? "btn-secondary" : "btn-primary"}`}
          >
            {passado ? "Ver detalhes" : "Ver evento e confirmar presença →"}
          </span>
        </div>
      </Link>
    </li>
  );
}
