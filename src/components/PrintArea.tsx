import { useEffect, useRef, useState } from "react";
import { useReactFlow } from "@xyflow/react";
import { toPng } from "html-to-image";
import { useMapStore } from "../store/useMapStore";

type Rect = { x0: number; y0: number; x1: number; y1: number };

/** 그림을 숨은 iframe에 넣어 인쇄 창을 띄운다. 가로로 긴 영역은 가로 방향 용지로. */
function printImage(dataUrl: string, w: number, h: number) {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
  document.body.appendChild(frame);
  const doc = frame.contentDocument!;
  const landscape = w > h;
  doc.open();
  doc.write(`<!doctype html><html><head><title>마인드맵</title><style>
    @page { size: ${landscape ? "landscape" : "portrait"}; margin: 10mm; }
    html, body { margin: 0; height: 100%; }
    body { display: flex; align-items: center; justify-content: center; }
    img { max-width: 100%; max-height: 100vh; object-fit: contain; }
  </style></head><body><img src="${dataUrl}" /></body></html>`);
  doc.close();
  const img = doc.querySelector("img")!;
  const go = () => {
    frame.contentWindow!.focus();
    frame.contentWindow!.print();
    setTimeout(() => frame.remove(), 1000);
  };
  if (img.complete) go();
  else img.onload = go;
}

/**
 * 인쇄할 영역 고르기. 켜져 있는 동안 캔버스 위에 막을 덮고,
 * 끌어서 사각형을 그리면 그 부분만 그림으로 떠서 인쇄한다.
 */
export default function PrintArea({ onDone }: { onDone: () => void }) {
  const { screenToFlowPosition } = useReactFlow();
  const [rect, setRect] = useState<Rect | null>(null);
  const [busy, setBusy] = useState(false);
  const start = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onDone();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onDone]);

  const capture = async (r: Rect) => {
    const left = Math.min(r.x0, r.x1);
    const top = Math.min(r.y0, r.y1);
    const right = Math.max(r.x0, r.x1);
    const bottom = Math.max(r.y0, r.y1);
    if (right - left < 20 || bottom - top < 20) {
      setRect(null);
      return;
    }
    const a = screenToFlowPosition({ x: left, y: top });
    const b = screenToFlowPosition({ x: right, y: bottom });
    const fw = b.x - a.x;
    const fh = b.y - a.y;
    // 인쇄용이라 화면 확대 정도와 상관없이 선명하게 (긴 변 2400px 정도)
    const k = Math.min(4, Math.max(1, 2400 / Math.max(fw, fh)));
    const viewport = document.querySelector<HTMLElement>(".react-flow__viewport");
    if (!viewport) return;

    setBusy(true);
    // 선택 표시·편집 바가 같이 찍히지 않게
    useMapStore.getState().selectNode(null);
    useMapStore.getState().startEditing(null);
    await new Promise((res) => setTimeout(res, 60));
    try {
      const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg-canvas").trim();
      const url = await toPng(viewport, {
        backgroundColor: bg || "#ffffff",
        width: Math.round(fw * k),
        height: Math.round(fh * k),
        pixelRatio: 1,
        style: {
          width: `${Math.round(fw * k)}px`,
          height: `${Math.round(fh * k)}px`,
          transform: `translate(${-a.x * k}px, ${-a.y * k}px) scale(${k})`,
          transformOrigin: "0 0",
        },
        // 접기 버튼·연결 점은 종이에 필요 없다
        filter: (el) =>
          !(el instanceof HTMLElement) ||
          !(
            el.classList.contains("mind-node__toggle") ||
            el.classList.contains("react-flow__handle") ||
            el.classList.contains("mind-node__add")
          ),
      });
      printImage(url, fw, fh);
    } catch (err) {
      console.error(err);
      alert("인쇄용 그림을 만들지 못했습니다. 다시 시도해 주세요.");
    } finally {
      setBusy(false);
      onDone();
    }
  };

  const box = rect && {
    left: Math.min(rect.x0, rect.x1),
    top: Math.min(rect.y0, rect.y1),
    width: Math.abs(rect.x1 - rect.x0),
    height: Math.abs(rect.y1 - rect.y0),
  };

  return (
    <div
      className="print-area"
      onPointerDown={(e) => {
        if (busy) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, y: e.clientY };
        setRect({ x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY });
      }}
      onPointerMove={(e) => {
        if (!start.current) return;
        setRect({ x0: start.current.x, y0: start.current.y, x1: e.clientX, y1: e.clientY });
      }}
      onPointerUp={(e) => {
        if (!start.current) return;
        const r = { x0: start.current.x, y0: start.current.y, x1: e.clientX, y1: e.clientY };
        start.current = null;
        void capture(r);
      }}
    >
      <div className="print-area__hint">
        {busy ? "인쇄 준비 중…" : "인쇄할 영역을 끌어서 고르세요"}
        {!busy && (
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={onDone}
          >
            취소
          </button>
        )}
      </div>
      {box && <div className="print-area__box" style={box} />}
    </div>
  );
}
