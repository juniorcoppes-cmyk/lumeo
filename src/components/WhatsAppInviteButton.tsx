"use client";

// Abre o WhatsApp da pessoa já com o link de convite escrito — o admin clica e
// cai direto na conversa, sem copiar/colar. Usa window.location.origin pra o
// link sair com o domínio certo (igual ao CopyLinkButton), funcione em
// produção ou em preview.
//
// O número vem como texto livre do formulário ("(51) 99999-9999"), então aqui
// a gente tira tudo que não é dígito e garante o código do país (55) pro
// Brasil. Se o número já vier com 55 na frente, respeita.
export function WhatsAppInviteButton({ phone, path }: { phone: string; path: string }) {
  function abrir() {
    let d = phone.replace(/\D/g, "");
    if (d.length === 10 || d.length === 11) d = "55" + d; // sem DDI → Brasil
    const url = `${window.location.origin}${path}`;
    const texto =
      `Oi! Seu acesso ao Secret foi liberado 🤍\n\n` +
      `Faça seu cadastro por este link (ele só funciona uma vez):\n${url}`;
    const wa = `https://wa.me/${d}?text=${encodeURIComponent(texto)}`;
    window.open(wa, "_blank", "noopener,noreferrer");
  }

  return (
    <button
      type="button"
      onClick={abrir}
      className="rounded-full bg-[#25D366] px-3 py-1 text-xs font-semibold text-black no-underline hover:opacity-90"
    >
      Enviar pelo WhatsApp
    </button>
  );
}
