import { useState } from 'react';
import { modeLabels, replayId, runLabel, workloadLabel } from '../state/studio';
import type { Example, PlannerMode, RunMetadata } from '../types';

export default function ExperimentLibrary({ examples, runs, busy, error, onLoad }: {
  examples: Example[]; runs: RunMetadata[]; busy: boolean; error: string;
  onLoad: (id: string, asBaseline: boolean) => void;
}) {
  const [choice, setChoice] = useState('');
  const replays = examples.filter(example => example.replay_modes.length);
  const replay = replays.find(item => item.id === choice) ?? replays[0];
  const [mode, setMode] = useState<PlannerMode>('bottomup');
  const activeMode = replay?.replay_modes.includes(mode) ? mode : replay?.replay_modes[0];
  const [savedRun, setSavedRun] = useState('');
  const activeRun = runs.some(run => run.run_id === savedRun) ? savedRun : runs[0]?.run_id;
  return <section className="query-card experiment-library" aria-labelledby="library-title">
    <div className="comparison-heading"><div>
      <h2 id="library-title">Experiment library</h2>
      <p className="comparison-note">Replay checked-in traces or reopen a live run. Set any capture as a baseline to compare it with the current plan.</p>
    </div></div>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="library-grid">
      <div><h3>Archived captures</h3>
        {replay && activeMode ? <>
          <div className="library-fields">
            <label>Workload query<select aria-label="Archived query" value={replay.id} onChange={event => setChoice(event.target.value)}>
              {replays.map(item => <option key={item.id} value={item.id}>{workloadLabel(item.workload)} · {item.label}</option>)}
            </select></label>
            <label>Calcite search<select aria-label="Archived Calcite search" value={activeMode} onChange={event => setMode(event.target.value as PlannerMode)}>
              {replay.replay_modes.map(item => <option key={item} value={item}>{modeLabels[item]}</option>)}
            </select></label>
          </div>
          <div className="library-actions">
            <button className="quiet-button" type="button" disabled={busy} onClick={() => onLoad(replayId(replay, activeMode), false)}>Replay capture</button>
            <button className="quiet-button" type="button" disabled={busy} onClick={() => onLoad(replayId(replay, activeMode), true)}>Use capture as baseline</button>
          </div>
        </> : <p className="comparison-note">No completed captures were found on disk.</p>}
      </div>
      <div><h3>Saved live runs</h3>
        {activeRun ? <>
          <div className="library-fields"><label>Completed run<select aria-label="Saved live run" value={activeRun}
            onChange={event => setSavedRun(event.target.value)}>
            {runs.map(run => <option key={run.run_id} value={run.run_id}>{runLabel(run)}</option>)}
          </select></label></div>
          <div className="library-actions">
            <button className="quiet-button" type="button" disabled={busy} onClick={() => onLoad(activeRun, false)}>Open saved run</button>
            <button className="quiet-button" type="button" disabled={busy} onClick={() => onLoad(activeRun, true)}>Use saved run as baseline</button>
          </div>
        </> : <p className="comparison-note">Completed live runs will appear here.</p>}
      </div>
    </div>
  </section>;
}
