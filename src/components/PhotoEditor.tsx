"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Cropper, { type Area } from "react-easy-crop";

// Retângulo de borrão, em pixels da imagem JÁ cortada.
type Rect = { x: number; y: number; w: number; h: number };

const PRESETS: { label: string; value: number }[] = [
  { label: "3:4", value: 3 / 4 },
  { label: "1:1", value: 1 },
  { label: "4:3", value: 4 / 3 },
  { label: "9:16", value: 9 / 16 },
];

async function loadImage(url: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}

/** Recorta a área escolhida e devolve uma URL da imagem cortada. */
async function cropToUrl(imageUrl: string, area: Area): Promise<string> {
  const img = await loadImage(imageUrl);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(area.width));
  canvas.height = Math.max(1, Math.round(area.height));
  const ctx = canvas.getContext("2d");
  if (!ctx) return imageUrl;
  ctx.drawImage(
    img,
    area.x, area.y, area.width, area.height,
    0, 0, canvas.width, canvas.height,
  );
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.92));
  return blob ? URL.createObjectURL(blob) : imageUrl;
}

/**
 * Aplica o borrão nos retângulos marcados e devolve o arquivo final. O borrão
 * é "queimado" na imagem aqui, no navegador — o que sobe já vai borrado, então
 * não existe original sem borrão em lugar nenhum do servidor.
 */
async function burnBlurs(croppedUrl: string, rects: Rect[], fileName: string): Promise<File> {
  const img = await loadImage(croppedUrl);
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(img, 0, 0);

  for (const r of rects) {
    // Recorta o retângulo aos limites da imagem (um arraste na borda pode
    // passar do tamanho) e usa inteiros — canvas não gosta de fração aqui.
    const x = Math.max(0, Math.round(r.x));
    const y = Math.max(0, Math.round(r.y));
    const w = Math.min(canvas.width - x, Math.round(r.w));
    const h = Math.min(canvas.height - y, Math.round(r.h));
    if (w <= 0 || h <= 0) continue;

    // Borrão SEM ctx.filter (de propósito): o filtro de canvas é ignorado no
    // Safari/iOS mais antigo e em alguns WebViews — ali a foto subia NÍTIDA.
    // Em vez disso, encolhe muito a região e reamplia com suavização: o
    // resultado é um borrão forte que funciona em qualquer navegador. Quanto
    // menor o intermediário, mais forte o borrão; mira ~12px no menor lado.
    const minDim = Math.min(w, h);
    const factor = Math.min(0.5, 12 / minDim);
    const tw = Math.max(1, Math.round(w * factor));
    const th = Math.max(1, Math.round(h * factor));

    const tmp = document.createElement("canvas");
    tmp.width = tw;
    tmp.height = th;
    const tctx = tmp.getContext("2d")!;
    tctx.imageSmoothingEnabled = true;
    tctx.drawImage(canvas, x, y, w, h, 0, 0, tw, th); // região -> pequena

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(tmp, 0, 0, tw, th, x, y, w, h); // pequena -> de volta, borrada
    ctx.restore();
  }

  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.92));
  const base = fileName.replace(/\.[^./\\]+$/, "") || "foto";
  return new File([blob!], `${base}.jpg`, { type: "image/jpeg" });
}

export function PhotoEditor({
  file,
  aspect,
  onConfirm,
  onCancel,
}: {
  file: File;
  /** Proporção travada (ex.: 1 pro avatar, 9/16 pro story). Sem isso, a pessoa escolhe. */
  aspect?: number;
  /// `borroes` é quantas áreas a pessoa marcou. O feed usa isso pra exigir
  /// o borrão do rosto; quem não liga, ignora o segundo argumento.
  onConfirm: (edited: File, borroes: number) => void;
  onCancel: () => void;
}) {
  const [srcUrl] = useState(() => URL.createObjectURL(file));
  const [step, setStep] = useState<"crop" | "blur">("crop");
  const [ratio, setRatio] = useState(aspect ?? 3 / 4);
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [area, setArea] = useState<Area | null>(null);
  const [croppedUrl, setCroppedUrl] = useState<string | null>(null);
  const [rects, setRects] = useState<Rect[]>([]);
  const [drawing, setDrawing] = useState<Rect | null>(null);
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  // Ponto onde o dedo encostou. Precisa ficar fora do state do retângulo: o
  // retângulo é normalizado (vira min/abs) a cada movimento, então ele mesmo
  // não serve de âncora — senão arrastar pra cima/esquerda dá caixa errada.
  const anchorRef = useRef<{ x: number; y: number } | null>(null);

  // NÃO revogar as object URLs em cleanup de useEffect: em modo estrito o
  // React roda o cleanup num remount simulado, matando a srcUrl ainda em uso
  // (o decode() rejeitava e o editor travava em "Processando…"). Revogamos ao
  // fechar o editor — que é quando de fato acabou.
  const urlsRef = useRef<string[]>([]);
  useEffect(() => {
    urlsRef.current.push(srcUrl);
  }, [srcUrl]);

  function revokeAll() {
    for (const u of urlsRef.current) URL.revokeObjectURL(u);
    urlsRef.current = [];
  }

  const onCropComplete = useCallback((_: Area, px: Area) => setArea(px), []);

  async function goToBlur() {
    setBusy(true);
    setErro(null);
    try {
      // Sem área calculada (ex.: a pessoa não encostou na foto), segue com a
      // imagem inteira — botão que não faz nada é pior que botão óbvio.
      const url = area ? await cropToUrl(srcUrl, area) : srcUrl;
      if (url !== srcUrl) urlsRef.current.push(url);
      setCroppedUrl(url);
      setStep("blur");
    } catch {
      setErro("Não consegui preparar a foto. Tente escolher de novo.");
    } finally {
      // finally é o que garante que o botão nunca fica preso em "Processando…"
      setBusy(false);
    }
  }

  async function confirm() {
    if (!croppedUrl) return;
    setBusy(true);
    setErro(null);
    try {
      const out = await burnBlurs(croppedUrl, rects, file.name);
      revokeAll();
      onConfirm(out, rects.length);
    } catch {
      setErro("Não consegui aplicar as edições. Tente de novo.");
      setBusy(false);
    }
  }

  function handleCancel() {
    revokeAll();
    onCancel();
  }

  // Converte coordenada do dedo/mouse pra pixel da imagem cortada.
  function toImageCoords(e: React.PointerEvent) {
    const el = imgRef.current!;
    const box = el.getBoundingClientRect();
    const scale = el.naturalWidth / box.width;
    return {
      x: (e.clientX - box.left) * scale,
      y: (e.clientY - box.top) * scale,
    };
  }

  return (
    // h-[100dvh] em vez de inset-0 puro: no celular (iOS principalmente) a
    // barra do navegador cobre o topo/rodapé de um overlay fixo, escondendo
    // justamente os botões. Somado ao safe-area, garante que a barra apareça.
    <div className="fixed inset-0 z-50 flex h-[100dvh] flex-col bg-black/95">
      <div className="flex items-center justify-between gap-3 px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] text-sm">
        <button type="button" onClick={handleCancel} className="text-muted">
          Cancelar
        </button>
        <span className="font-medium text-white">
          {step === "crop" ? "Enquadre a foto" : "Marque o que quer borrar"}
        </span>
        <span className="w-14" aria-hidden />
      </div>

      <div className="relative flex-1 overflow-hidden">
        {step === "crop" ? (
          <Cropper
            image={srcUrl}
            crop={crop}
            zoom={zoom}
            aspect={ratio}
            onCropChange={setCrop}
            onZoomChange={setZoom}
            onCropComplete={onCropComplete}
          />
        ) : (
          <div className="flex h-full items-center justify-center p-3">
            <div className="relative touch-none">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                ref={imgRef}
                src={croppedUrl!}
                alt=""
                className="max-h-[60vh] w-auto select-none"
                draggable={false}
                onPointerDown={(e) => {
                  // setPointerCapture lança se o pointerId não for de um
                  // ponteiro ativo — não pode derrubar o início do arraste.
                  try {
                    (e.target as HTMLElement).setPointerCapture(e.pointerId);
                  } catch {
                    /* segue sem captura */
                  }
                  const p = toImageCoords(e);
                  anchorRef.current = p;
                  setDrawing({ x: p.x, y: p.y, w: 0, h: 0 });
                }}
                onPointerMove={(e) => {
                  const a = anchorRef.current;
                  if (!a) return;
                  const p = toImageCoords(e);
                  setDrawing({
                    x: Math.min(a.x, p.x),
                    y: Math.min(a.y, p.y),
                    w: Math.abs(p.x - a.x),
                    h: Math.abs(p.y - a.y),
                  });
                }}
                onPointerUp={() => {
                  anchorRef.current = null;
                  if (drawing && drawing.w > 8 && drawing.h > 8) setRects((r) => [...r, drawing]);
                  setDrawing(null);
                }}
                onPointerCancel={() => {
                  anchorRef.current = null;
                  setDrawing(null);
                }}
              />
              {[...rects, ...(drawing ? [drawing] : [])].map((r, i) => {
                const el = imgRef.current;
                const s = el ? el.getBoundingClientRect().width / el.naturalWidth : 1;
                return (
                  <div
                    key={i}
                    className="pointer-events-none absolute border border-accent/70 bg-black/10 backdrop-blur-md"
                    style={{ left: r.x * s, top: r.y * s, width: r.w * s, height: r.h * s }}
                  />
                );
              })}
            </div>
          </div>
        )}
      </div>

      <div className="px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
        <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
          {step === "crop" ? (
            <>
              {!aspect &&
                PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => setRatio(p.value)}
                    className={`rounded-full border px-3 py-1.5 ${
                      ratio === p.value ? "border-accent text-accent" : "border-line text-muted"
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              <span className="w-full text-center text-muted">
                Arraste e use dois dedos pra dar zoom.
              </span>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setRects((r) => r.slice(0, -1))}
                disabled={rects.length === 0}
                className="rounded-full border border-line px-3 py-1.5 text-muted disabled:opacity-40"
              >
                Desfazer
              </button>
              <button
                type="button"
                onClick={() => setRects([])}
                disabled={rects.length === 0}
                className="rounded-full border border-line px-3 py-1.5 text-muted disabled:opacity-40"
              >
                Limpar
              </button>
              <span className="w-full text-center text-muted">
                Arraste sobre o que quer esconder. Pode marcar vários. Se não quiser borrar nada, é
                só confirmar.
              </span>
            </>
          )}
        </div>

        {/* Ação principal: botão cheio, no rodapé (polegar alcança) e sempre
            habilitado — antes ficava só como texto no topo e desabilitado até
            o corte ser calculado, e o usuário simplesmente não achava. */}
        {erro && <p className="mt-2 text-center text-xs text-red-400">{erro}</p>}

        <button
          type="button"
          disabled={busy}
          onClick={step === "crop" ? goToBlur : confirm}
          className="btn-primary mt-3 w-full disabled:opacity-60"
        >
          {busy ? "Processando…" : step === "crop" ? "Avançar" : "Confirmar e usar esta foto"}
        </button>
      </div>
    </div>
  );
}
