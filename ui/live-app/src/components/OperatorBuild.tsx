import type { DisplayTree } from '../types';
import TreeGraph from './TreeGraph';

export default function OperatorBuild({ branches, status }: { branches: DisplayTree[]; status?: string }) {
  return <section className="operator-build" aria-label="Operator tree build">
    <div className="plan-heading"><h3>Operator tree build</h3>{status && <span>{status}</span>}</div>
    {branches.length ? <TreeGraph branches={branches}/>
      : <p className="tree-empty">The tree appears as scans and other operators are recorded.</p>}
  </section>;
}
