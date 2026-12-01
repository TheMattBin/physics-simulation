import { Download } from 'lucide-react';
import { useParams } from 'react-router-dom';
import { slugify, toCsv, type Table } from '../engine/csv';

interface CsvButtonProps {
  /** The chart's title; with the lab id it names the file. */
  title: string;
  /** Builds the table when clicked, so it holds the data on screen at that moment. */
  table: () => Table;
  disabled?: boolean;
}

/** Saves a chart's data as `<lab-id>-<chart-title>.csv`. */
export function CsvButton({ title, table, disabled = false }: CsvButtonProps) {
  const { id } = useParams<{ id: string }>();

  const save = () => {
    // The byte-order mark makes Excel read the file as UTF-8 (θ, ₀, ², ⟨x⟩ in the headers).
    const blob = new Blob(['﻿', toCsv(table())], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${id ? `${id}-` : ''}${slugify(title)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <button
      type="button"
      onClick={save}
      disabled={disabled}
      title="Download this chart's data as a CSV file (opens in Excel, Sheets, Python…)"
      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-800 bg-slate-900/80 px-1.5 py-0.5 font-mono text-[10px] text-slate-400 transition-colors hover:border-slate-700 hover:text-slate-200 disabled:cursor-not-allowed disabled:opacity-40"
    >
      <Download className="h-3 w-3" aria-hidden="true" />
      CSV
    </button>
  );
}
