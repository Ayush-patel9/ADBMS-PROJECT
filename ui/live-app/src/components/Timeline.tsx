import { useEffect, useMemo, useState } from 'react';
import type { ReplayPoint } from '../types';

const speeds = [1, 2, 4, 8, 12, 16, 20];

export function useReplay(points: ReplayPoint[], running: boolean) {
  const [position, setPosition] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [scope, setScope] = useState<string | null>(null);
  const [speed, setSpeed] = useState(1);
  const frames = useMemo(() => scope ? points.filter(point => point.focus === scope) : points, [points, scope]);
  const step = running ? frames.length : position ?? frames.length + 1;
  const final = !running && step > frames.length;
  const frame = frames[step - 1];
  const max = frames.length + 1;

  useEffect(() => {
    if (!playing || final || running) return;
    const timer = setTimeout(() => {
      const next = step + 1;
      setPosition(next);
      if (next === max) setPlaying(false);
    }, 640 / speed);
    return () => clearTimeout(timer);
  }, [playing, final, running, speed, step, max]);

  function seek(next: number) {
    setPlaying(false);
    setPosition(Math.max(0, Math.min(max, next)));
  }

  return {
    step, final, frame, playing, scope, max, seek, running, speed, setSpeed,
    toggle() {
      if (playing) setPlaying(false);
      else {
        if (final) setPosition(1);
        setPlaying(true);
      }
    },
    replaySet(id: string | null) {
      setScope(id);
      setPosition(1);
      setPlaying(true);
    },
  };
}

export type Replay = ReturnType<typeof useReplay>;

export default function Timeline({ replay, scopeLabel, planId }: { replay: Replay; scopeLabel?: string; planId: string }) {
  return <div className="timeline">
    <button type="button" className="play-button" onClick={replay.toggle} disabled={replay.running || replay.max === 1}>
      {replay.playing ? 'Ⅱ Pause' : '▶ Play replay'}
    </button>
    <div className="step-controls">
      <button type="button" aria-label="Previous decision" disabled={replay.running || replay.step === 0} onClick={() => replay.seek(replay.step - 1)}>←</button>
      <button type="button" aria-label="Next decision" disabled={replay.running || replay.final} onClick={() => replay.seek(replay.step + 1)}>→</button>
    </div>
    <select aria-label="Replay speed" className="replay-speed" value={replay.speed}
      onChange={event => replay.setSpeed(Number(event.target.value))}>
      {speeds.map(speed => <option key={speed} value={speed}>{speed}×</option>)}
    </select>
    <input type="range" aria-label="Replay position" min="0" max={replay.max} value={replay.step} disabled={replay.running}
      onChange={event => replay.seek(Number(event.target.value))}/>
    {scopeLabel && <button type="button" className="quiet-button" onClick={() => replay.replaySet(null)}>All sets</button>}
    <span className="replay-count">{scopeLabel && scopeLabel + ' · '}{replay.running ? 'Live' : replay.final ? 'Complete' : replay.step + ' / ' + (replay.max - 1)}</span>
    {replay.final ? <a className="quiet-button" href={'#' + planId}>View final plan</a>
      : <button type="button" className="quiet-button" disabled={replay.running} onClick={() => replay.seek(replay.max)}>Final plan</button>}
  </div>;
}
