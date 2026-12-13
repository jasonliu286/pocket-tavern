import { useEffect, useMemo, useRef, useState } from 'react';
import { buildSandboxSrcDoc, type SandboxSnapshot } from '../lib/sandboxBridge';

export interface SandboxActionEvent {
  action: string;
  payload: Record<string, unknown>;
}

interface SandboxFrameProps {
  html: string;
  snapshot: SandboxSnapshot;
  onAction: (event: SandboxActionEvent) => void;
}

export function SandboxFrame({ html, snapshot, onAction }: SandboxFrameProps) {
  const frameId = useMemo(() => crypto.randomUUID(), []);
  const [height, setHeight] = useState<number>(180);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const actionRef = useRef(onAction);
  actionRef.current = onAction;

  const srcDoc = useMemo(
    () => buildSandboxSrcDoc(html, snapshot, frameId),
    // 仅当 html 或消息数量/当前消息ID/swipeId 变化时重绘，避免流式输出抖动
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [html, snapshot.currentMessageId, snapshot.messages.length, snapshot.messages[snapshot.currentMessageId]?.swipeId, snapshot.messages[snapshot.currentMessageId]?.mvuData]
  );

  useEffect(() => {
    const handler = (e: MessageEvent) => {
      const data = e.data;
      if (!data || !data.__pocketTavern || data.frameId !== frameId) return;
      if (data.action === 'resize' && typeof data.payload?.height === 'number') {
        const nextH = Math.max(60, Math.min(2600, Math.ceil(data.payload.height) + 8));
        setHeight(nextH);
        return;
      }
      actionRef.current({ action: data.action, payload: data.payload || {} });
    };
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, [frameId]);

  return (
    <div className="my-2 w-full overflow-hidden rounded-xl border border-slate-700/60 bg-slate-950/50">
      <iframe
        ref={iframeRef}
        title={`card-sandbox-${frameId}`}
        srcDoc={srcDoc}
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals"
        style={{ height: `${height}px` }}
        className="w-full border-0 bg-transparent transition-[height] duration-150"
      />
    </div>
  );
}
