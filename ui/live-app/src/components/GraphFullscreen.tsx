import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const zoomStep = 1.25;
const maxZoom = 3;

export default function GraphFullscreen({ open, onClose, controls, width, height, children }: {
  open: boolean;
  onClose: () => void;
  controls: ReactNode;
  width: number;
  height: number;
  children: (scale: number) => ReactNode;
}) {
  const title = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const exit = useRef<HTMLButtonElement>(null);
  const [space, setSpace] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState<number | null>(null);

  useLayoutEffect(() => {
    const element = dialog.current;
    const area = viewport.current;
    if (!open || !element || !area) return;
    if (!element.open) element.showModal();
    exit.current?.focus();
    const observer = new ResizeObserver(([entry]) => {
      setSpace({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(area);
    return () => observer.disconnect();
  }, [open]);

  const fit = space.width && space.height ? Math.min(2, Math.floor(space.width) / width, Math.floor(space.height) / height) : 1;
  const scale = Math.max(fit, zoom ?? fit);

  function close() {
    setZoom(null);
    onClose();
  }

  return createPortal(<dialog ref={dialog} className="graph-dialog" aria-labelledby={title} onClose={close}>
    {open && <>
      <header className="graph-dialog-header">
        <div><h2 id={title}>RelSet graph</h2><p className="graph-edge-key">Dashed arrows connect sets in the same column.</p></div>
        <div className="graph-controls">
          {controls}
          <button type="button" className="quiet-button" onClick={() => {
            setZoom(null);
            viewport.current?.scrollTo(0, 0);
          }}>Fit graph</button>
          <button type="button" className="quiet-button" aria-label="Zoom out" disabled={scale <= fit}
            onClick={() => setZoom(Math.max(fit, scale / zoomStep))}>−</button>
          <button type="button" className="quiet-button" aria-label="Zoom in" disabled={scale >= maxZoom}
            onClick={() => setZoom(Math.min(maxZoom, scale * zoomStep))}>+</button>
          <button type="button" className="quiet-button" ref={exit} onClick={() => dialog.current?.close()}>Exit fullscreen</button>
        </div>
      </header>
      <div ref={viewport} className="graph-scroll graph-dialog-viewport" tabIndex={0} aria-label="Fullscreen RelSet dependencies">
        {children(scale)}
      </div>
    </>}
  </dialog>, document.body);
}
