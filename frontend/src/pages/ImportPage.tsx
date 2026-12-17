import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../api/client';
import type { ImportJob, ImportPreview, ImportResult, ImportRow, Page } from '../api/types';
import { Button, Card, ErrorBanner, Field, formatDateTime, PageHeader, Spinner } from '../components/ui';

const rowStyle: Record<ImportRow['status'], string> = {
  ok: 'bg-emerald-100 text-emerald-800',
  imported: 'bg-emerald-100 text-emerald-800',
  error: 'bg-red-100 text-red-800',
  failed: 'bg-red-100 text-red-800',
};
const rowLabel: Record<ImportRow['status'], string> = { ok: 'Ready', imported: 'Imported', error: 'Error', failed: 'Failed' };

function RowsTable({ rows }: { rows: ImportRow[] }) {
  const [onlyProblems, setOnlyProblems] = useState(true);
  const shown = onlyProblems ? rows.filter((r) => r.errors.length || r.warnings.length) : rows;
  return (
    <>
      <label className="mb-2 flex items-center gap-2 text-sm text-slate-600">
        <input type="checkbox" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} />
        Only rows with errors or warnings
      </label>
      <div className="max-h-[28rem] overflow-auto rounded-md border border-slate-200">
        <table className="min-w-full divide-y divide-slate-200 text-sm">
          <thead className="sticky top-0 bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <tr>
              <th scope="col" className="px-3 py-2">Row</th>
              <th scope="col" className="px-3 py-2">Result</th>
              <th scope="col" className="px-3 py-2">Title</th>
              <th scope="col" className="px-3 py-2">Counterparty</th>
              <th scope="col" className="px-3 py-2">File</th>
              <th scope="col" className="px-3 py-2">Problems</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 align-top">
            {shown.map((r) => (
              <tr key={r.row}>
                <td className="px-3 py-2 font-mono text-xs">{r.row}</td>
                <td className="px-3 py-2">
                  <span className={`rounded-full px-2 py-0.5 text-xs ${rowStyle[r.status]}`}>{rowLabel[r.status]}</span>
                </td>
                <td className="px-3 py-2">{r.contractId ? <Link className="text-indigo-700 hover:underline" to={`/contracts/${r.contractId}`}>{r.title}</Link> : r.title || '—'}</td>
                <td className="px-3 py-2">
                  {r.counterparty || '—'}
                  {r.partyAction === 'create' && <span className="ml-1 text-xs text-amber-700">(new)</span>}
                </td>
                <td className="px-3 py-2 text-xs">{r.fileName ?? '—'}</td>
                <td className="px-3 py-2 text-xs">
                  {r.errors.map((e) => (
                    <p key={e} className="text-red-700">
                      {e}
                    </p>
                  ))}
                  {r.warnings.map((w) => (
                    <p key={w} className="text-amber-700">
                      {w}
                    </p>
                  ))}
                </td>
              </tr>
            ))}
            {!shown.length && (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-slate-500">
                  No problems found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function ImportPage() {
  const queryClient = useQueryClient();
  const csvRef = useRef<HTMLInputElement>(null);
  const zipRef = useRef<HTMLInputElement>(null);
  const [createParties, setCreateParties] = useState(true);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState<'preview' | 'import' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const history = useQuery({ queryKey: ['imports'], queryFn: () => api.get<Page<ImportJob>>('/imports', { pageSize: 10 }) });

  function form() {
    const f = new FormData();
    f.append('createMissingParties', String(createParties));
    f.append('csv', csvRef.current!.files![0]);
    const zip = zipRef.current?.files?.[0];
    if (zip) f.append('zip', zip);
    return f;
  }

  async function runPreview(e: FormEvent) {
    e.preventDefault();
    if (!csvRef.current?.files?.[0]) return;
    setBusy('preview');
    setError(null);
    setResult(null);
    try {
      setPreview(await api.upload<ImportPreview>('/imports/preview', form()));
    } catch (err) {
      setPreview(null);
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function runImport() {
    setBusy('import');
    setError(null);
    try {
      setResult(await api.upload<ImportResult>('/imports', form()));
      setPreview(null);
      queryClient.invalidateQueries({ queryKey: ['imports'] });
      queryClient.invalidateQueries({ queryKey: ['contracts'] });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  const reset = () => {
    setPreview(null);
    setResult(null);
  };

  return (
    <>
      <PageHeader title="Import contracts" subtitle="Load existing contracts from a spreadsheet, with their documents" />
      <ErrorBanner message={error} />

      <Card title="1. Choose files" className="mb-6">
        <form onSubmit={runPreview} className="grid gap-4 lg:grid-cols-3">
          <div className="space-y-2 text-sm text-slate-600 lg:col-span-3">
            <p>
              Fill in the{' '}
              <button type="button" className="text-indigo-600 hover:underline" onClick={() => api.download('/imports/template.csv', 'contract-import-template.csv').catch((e) => setError(errorMessage(e)))}>
                CSV template
              </button>{' '}
              (one row per contract, columns marked * are required, dates as YYYY-MM-DD). To attach documents, put the files in a ZIP and give each row the file name in the <code>file_name</code> column. Up to 5,000 rows per import.
            </p>
          </div>
          <Field label="Contract list (.csv)" htmlFor="imp-csv">
            <input id="imp-csv" ref={csvRef} type="file" accept=".csv,text/csv" required onChange={reset} className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-indigo-600 file:px-3 file:py-2 file:text-white" />
          </Field>
          <Field label="Documents (.zip, optional)" htmlFor="imp-zip">
            <input id="imp-zip" ref={zipRef} type="file" accept=".zip,application/zip" onChange={reset} className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-slate-600 file:px-3 file:py-2 file:text-white" />
          </Field>
          <div className="flex flex-col justify-end gap-3">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={createParties} onChange={(e) => { setCreateParties(e.target.checked); reset(); }} />
              Create counterparties that do not exist yet
            </label>
            <Button type="submit" disabled={busy !== null}>
              {busy === 'preview' ? 'Checking…' : 'Check file'}
            </Button>
          </div>
        </form>
      </Card>

      {preview && (
        <Card title="2. Review" className="mb-6">
          <div className="mb-4 flex flex-wrap gap-6 text-sm">
            <p>
              <strong>{preview.totalRows}</strong> rows
            </p>
            <p className="text-emerald-700">
              <strong>{preview.validRows}</strong> ready to import
            </p>
            <p className={preview.errorRows ? 'text-red-700' : 'text-slate-500'}>
              <strong>{preview.errorRows}</strong> with errors (will be skipped)
            </p>
          </div>
          {preview.newCounterparties.length > 0 && (
            <p className="mb-3 text-sm text-amber-800">
              {preview.newCounterparties.length} new counterpart{preview.newCounterparties.length === 1 ? 'y' : 'ies'} will be created: {preview.newCounterparties.slice(0, 8).join(', ')}
              {preview.newCounterparties.length > 8 ? '…' : ''}
            </p>
          )}
          {preview.unusedZipFiles.length > 0 && (
            <p className="mb-3 text-sm text-slate-600">
              {preview.unusedZipFiles.length} file{preview.unusedZipFiles.length === 1 ? ' in the ZIP is' : 's in the ZIP are'} not referenced by any row and will be ignored.
            </p>
          )}
          <RowsTable rows={preview.rows} />
          <div className="mt-4 flex gap-2">
            <Button onClick={runImport} disabled={busy !== null || preview.validRows === 0}>
              {busy === 'import' ? 'Importing…' : `Import ${preview.validRows} contract${preview.validRows === 1 ? '' : 's'}`}
            </Button>
            <Button variant="secondary" onClick={reset}>
              Cancel
            </Button>
          </div>
        </Card>
      )}

      {result && (
        <Card title="3. Result" className="mb-6">
          <p role="status" className="mb-4 text-sm">
            Imported <strong>{result.importedRows}</strong> of {result.totalRows} rows
            {result.filesAttached ? `, with ${result.filesAttached} document${result.filesAttached === 1 ? '' : 's'}` : ''}.{' '}
            {result.failedRows > 0 && <span className="text-red-700">{result.failedRows} rows were not imported.</span>}
          </p>
          <RowsTable rows={result.rows} />
          <div className="mt-4">
            <Button variant="secondary" onClick={() => api.download(`/imports/${result.id}/report.csv`, `import-${result.id}-report.csv`).catch((e) => setError(errorMessage(e)))}>
              Download full report (CSV)
            </Button>
          </div>
        </Card>
      )}

      <Card title="Recent imports">
        {history.isLoading ? (
          <Spinner />
        ) : !history.data?.items.length ? (
          <p className="text-sm text-slate-500">No imports yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100 text-sm">
            {history.data.items.map((j) => (
              <li key={j.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  <strong>{j.fileName}</strong> · {j.importedRows}/{j.totalRows} imported{j.filesAttached ? `, ${j.filesAttached} files` : ''} · {j.createdByName} · {formatDateTime(j.createdAt)}
                </span>
                <button type="button" className="text-xs text-indigo-600 hover:underline" onClick={() => api.download(`/imports/${j.id}/report.csv`, `import-${j.id}-report.csv`).catch((e) => setError(errorMessage(e)))}>
                  Report
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
