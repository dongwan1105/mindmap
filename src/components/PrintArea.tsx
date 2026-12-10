import { useEffect, useRef, useState } from "react";
import { useReactFlow } from "@xyflow/react";
import { useMapStore } from "../store/useMapStore";

type Rect = { x0: number; y0: number; x1: number; y1: number };

/**
 * 고른 영역(캔버스 좌표)을 실제 화면 요소 그대로 인쇄한다.
 * 그림으로 뜨면 웹 글꼴이 빠져 줄바꿈이 깨지므로, 인쇄용 CSS로
 * 캔버스만 남기고 그 영역이 용지에 꽉 차도록 확대·이동시킨 뒤 브라우저 인쇄를 부른다.
 */
function printRegion(x: number, y: number, fw: number, fh: number) {
  const landscape = fw > fh;
  // A4, 여백 10mm 를 뺀 인쇄 가능 크기 (CSS px, 1in = 96px)
  const mm = 96 / 25.4;
  const pageW = (landscape ? 277 : 190) * mm - 4;
  const pageH = (landscape ? 190 : 277) * mm - 4;
  const k = Math.min(pageW / fw, pageH / fh);
  const w = Math.floor(fw * k);
  const h = Math.floor(fh * k);

  const style = document.createElement("style");
  style.id = "print-region";
  style.textContent = `
@media print {
  @page { size: A4 ${landscape ? "landscape" : "portrait"}; margin: 10mm; }
  html, body, #root {
    width: ${Math.floor(pageW)}px !important; height: ${h}px !important;
    overflow: hidden !important; margin: 0 !important; background: #fff !important;
  }
  body * { visibility: hidden !important; }
  .react-flow, .react-flow * { visibility: visible !important; }
  .react-flow {
    position: fixed !important; left: ${Math.floor((pageW - w) / 2)}px !important; top: 0 !important;
    width: ${w}px !important; height: ${h}px !important; overflow: hidden !important;
    background: var(--bg-canvas) !important;
    -webkit-print-color-adjust: exact; print-color-adjust: exact;
  }
  .react-flow * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .react-flow__viewport {
    transform: translate(${-x * k}px, ${-y * k}px) scale(${k}) !important;
  }
  .react-flow__controls, .react-flow__handle, .mind-node__toggle, .mind-node__add,
  .canvas-wash, .stylebar, .print-area { display: none !important; }
}`;
  document.head.appendChild(style);

  let removed = false;
  const cleanup = () => {
    if (removed) return;
    removed = true;
    style.remove();
    window.removeEventListener("afterprint", cleanup);
  };
  window.addEventListener("afterprint", cleanup);
  // 레이아웃이 반영된 다음 인쇄 창을 연다
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      window.print();
      // afterprint 가 오지 않는 브라우저 대비
      setTimeout(cleanup, 1500);
    }),
  );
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

    setBusy(true);
    // 선택 표시·편집 바가 같이 찍히지 않게
    useMapStore.getState().selectNode(null);
    useMapStore.getState().startEditing(null);
    await new Promise((res) => setTimeout(res, 60));
    onDone();
    printRegion(a.x, a.y, fw, fh);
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
