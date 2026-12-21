import { useEffect, useRef, useState } from 'react';
import { Pause } from 'lucide-react';
import { NullspaceEngine } from './engine/NullspaceEngine';

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [paused, setPaused] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let engine: NullspaceEngine;
    try {
      engine = new NullspaceEngine({
        container,
        onError: (msg) => setErrorMsg(msg),
        onPauseChange: (isPaused) => setPaused(isPaused),
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      return;
    }

    return () => {
      engine.dispose();
    };
  }, []);

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#010206]">
      <div ref={mountRef} className="fixed inset-0 h-full w-full" />

      {paused && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-20 flex items-center justify-center bg-black/30"
        >
          <Pause className="h-10 w-10 text-white/55" strokeWidth={1.5} />
        </div>
      )}

      {errorMsg && (
        <div className="fixed inset-0 z-50 overflow-auto bg-[#02040a] p-6 font-mono text-xs text-[#ffb4a8]">
          {errorMsg}
        </div>
      )}
    </div>
  );
}
