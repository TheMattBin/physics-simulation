import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, RotateCw } from 'lucide-react';

interface Props {
  title: string;
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * Catches a lab that fails to load or crashes while rendering, so one broken lab shows a
 * recoverable message instead of blanking the whole app. The usual load failure is a
 * stale tab after a redeploy: GitHub Pages drops the old hashed chunks, and reloading
 * fetches the new ones.
 */
export class LabErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error(`Lab "${this.props.title}" failed:`, error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="mx-auto flex min-h-[60vh] max-w-xl flex-col items-center justify-center px-4 text-center">
        <p className="font-mono text-xs uppercase tracking-widest text-rose-400/80">Lab failed to start</p>
        <h1 className="mt-2 text-2xl font-bold text-white">{this.props.title}</h1>
        <p className="mt-2 text-sm text-slate-400">
          If PhysLab was updated since this tab opened, reloading fetches the new version.
        </p>
        <p className="mt-3 max-w-full break-words rounded-md border border-slate-800 bg-[#0b101d] px-3 py-2 font-mono text-[11px] text-slate-500">
          {error.message}
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center gap-2 rounded-lg border border-sky-500/40 bg-sky-500/15 px-4 py-2 text-xs font-semibold text-sky-300 hover:bg-sky-500/25"
          >
            <RotateCw className="h-3.5 w-3.5" /> Reload
          </button>
          <Link
            to="/"
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800/40 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-800"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Lab Catalog
          </Link>
        </div>
      </div>
    );
  }
}
