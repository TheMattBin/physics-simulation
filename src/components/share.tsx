import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { Check, Link2 } from 'lucide-react';
import { readField, setupQuery, shareUrl, type Field } from '../engine/share';

/**
 * Shareable lab setups (see src/engine/share.ts). A lab declares its setup state with
 * `useShared` / `useSharedObject` instead of `useState`: the state starts from the link's
 * query when there is one, and the Share button in LabShell writes the current values (only
 * those that differ from the defaults) back into a link.
 */
interface Registry {
  /** The query the lab was opened with. */
  initial: URLSearchParams;
  /** Each shared key's current value as link text, or null while it equals the default. */
  entries: Map<string, () => string | null>;
}

const ShareContext = createContext<Registry | null>(null);

/** Wraps one lab (SimulationPage keys it by lab and query, so a new link remounts it). */
export function ShareProvider({ search, children }: { search: string; children: ReactNode }) {
  const [registry] = useState<Registry>(() => ({ initial: new URLSearchParams(search), entries: new Map() }));
  return <ShareContext.Provider value={registry}>{children}</ShareContext.Provider>;
}

function useEntries(registry: Registry | null, readers: [key: string, read: () => string | null][]) {
  const keys = readers.map(([k]) => k).join('&');
  const readersRef = useRef(readers);
  readersRef.current = readers;
  useEffect(() => {
    if (!registry) return;
    const own = readersRef.current.map(([k]) => k);
    for (const k of own) {
      // Two pieces of state under one key would overwrite each other in the link
      if (registry.entries.has(k)) console.error(`Share key "${k}" is used twice in this lab`);
      registry.entries.set(k, () => readersRef.current.find(([key]) => key === k)![1]());
    }
    return () => own.forEach((k) => registry.entries.delete(k));
  }, [registry, keys]);
}

/** `useState` for one shared value, under `key` in the link. */
export function useShared<T>(key: string, fallback: T, field: Field<T>): [T, Dispatch<SetStateAction<T>>] {
  const registry = useContext(ShareContext);
  const [value, setValue] = useState<T>(() => (registry ? readField(registry.initial, key, field, fallback) : fallback));
  const [defaultText] = useState(() => field.format(fallback));
  useEntries(registry, [
    [
      key,
      () => {
        const text = field.format(value);
        return text === defaultText ? null : text;
      },
    ],
  ]);
  return [value, setValue];
}

/**
 * For setup a lab keeps outside React state (in a solver ref): returns the value to start
 * from (the link's, or `fallback`), and calls `current` whenever a link is built.
 */
export function useSharedRef<T>(key: string, fallback: T, field: Field<T>, current: () => T): T {
  const registry = useContext(ShareContext);
  const [initial] = useState<T>(() => (registry ? readField(registry.initial, key, field, fallback) : fallback));
  const [defaultText] = useState(() => field.format(fallback));
  useEntries(registry, [
    [
      key,
      () => {
        const text = field.format(current());
        return text === defaultText ? null : text;
      },
    ],
  ]);
  return initial;
}

export type Fields<T> = { [K in keyof T]?: Field<T[K]> };

/**
 * `useState` for a parameter object, each field listed in `fields` under its own key in the
 * link (`prefix.key` with a prefix, for labs with several objects sharing field names).
 * Fields left out of `fields` are not shared and start from `fallback`.
 */
export function useSharedObject<T extends object>(
  fallback: T,
  fields: Fields<T>,
  prefix = '',
): [T, Dispatch<SetStateAction<T>>] {
  const registry = useContext(ShareContext);
  const keyOf = (k: string) => (prefix ? `${prefix}.${k}` : k);
  const names = Object.keys(fields) as (keyof T & string)[];
  const [value, setValue] = useState<T>(() => {
    if (!registry) return fallback;
    const out = { ...fallback };
    for (const k of names) out[k] = readField(registry.initial, keyOf(k), fields[k]!, fallback[k]);
    return out;
  });
  const [defaults] = useState(() => new Map(names.map((k) => [k, fields[k]!.format(fallback[k])])));
  useEntries(
    registry,
    names.map((k) => [
      keyOf(k),
      () => {
        const text = fields[k]!.format(value[k]);
        return text === defaults.get(k) ? null : text;
      },
    ]),
  );
  return [value, setValue];
}

/** LabShell's Share button: copies a link that reopens this lab with the current setup. */
export function ShareButton({ labId }: { labId: string }) {
  const registry = useContext(ShareContext);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);

  const share = async () => {
    const entries: [string, string][] = [];
    for (const [key, read] of registry?.entries ?? []) {
      const text = read();
      if (text !== null) entries.push([key, text]);
    }
    const url = shareUrl(window.location.href.split('#')[0], labId, setupQuery(entries));
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      // No clipboard (an insecure origin, or permission refused): let the reader copy it by hand
      window.prompt('Copy this link to share the lab with its current setup:', url);
    }
  };

  return (
    <button
      type="button"
      onClick={share}
      title="Copy a link that opens this lab with the current settings"
      className={`inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
        copied
          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
          : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700 hover:bg-slate-800 hover:text-white'
      }`}
    >
      {copied ? <Check className="h-3.5 w-3.5" /> : <Link2 className="h-3.5 w-3.5" />}
      {copied ? 'Link copied' : 'Share'}
    </button>
  );
}
