import { useState, type ChangeEvent } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import peakCrowds from '../peakCrowds.json';
import {
  parsePassengerCsv,
  SAMPLE_PASSENGER_CSV,
  type PassengerCsvResult,
  type SyntheticDemandTable,
} from '../lib/passengerCsv';
import './enhancements.css';
import '../layoutRedesign.css';

const SYNTHETIC_DEMAND: SyntheticDemandTable = peakCrowds;

/** Collapsible CSV comparison card comparing observed counts against read-only synthetic demand. */
export function PassengerCsvImport() {
  const [fileName, setFileName] = useState<string | null>(null);
  const [result, setResult] = useState<PassengerCsvResult | null>(null);

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      setResult(parsePassengerCsv(text, SYNTHETIC_DEMAND));
    };
    reader.onerror = () => {
      setResult({ rows: [], aggregated: [], unmatchedStops: [], errors: [`Could not read file "${file.name}".`] });
    };
    reader.readAsText(file);
  };

  const handleDownloadSample = () => {
    const blob = new Blob([SAMPLE_PASSENGER_CSV], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'sample_passenger_counts.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const chartData = (result?.aggregated ?? []).map((row) => ({
    label: `${row.stop} (${row.period ?? 'other'})`,
    Observed: row.observed,
    Simulated: row.synthetic ?? 0,
  }));

  return (
    <section className="lr-page" style={{ minHeight: 0, paddingTop: 0 }} aria-label="Compare real passenger counts with our simulation" data-testid="csv-import-panel">
      <details className="lr-card">
        <summary style={{ cursor: 'pointer', fontWeight: 700, fontSize: '0.98rem', color: '#0f172a' }}>
          Compare real passenger counts with our simulation
        </summary>
        <p className="lr-help" style={{ marginTop: '0.5rem' }}>
          This tool <strong>only compares</strong> observed counts against our synthetic demand — it does{' '}
          <strong>not</strong> change the recommended route or overwrite synthetic data. Header:{' '}
          <code>stop,direction,time,boardings</code> (time as <code>HH:MM</code> or{' '}
          <code>morning</code>, <code>offpeak</code>, <code>evening</code>).
        </p>
        <div className="csv-upload-row">
          <button type="button" className="lr-btn" onClick={handleDownloadSample}>
            Download sample CSV
          </button>
          <label htmlFor="passenger-csv-file">Choose CSV file</label>
          <input
            id="passenger-csv-file"
            type="file"
            accept=".csv,text/csv"
            onChange={handleFileChange}
          />
          {fileName && <span>Loaded: <strong>{fileName}</strong></span>}
          {result && (
            <button
              type="button"
              className="lr-btn"
              onClick={() => {
                setResult(null);
                setFileName(null);
              }}
            >
              Clear
            </button>
          )}
        </div>

        {result && result.errors.length > 0 && (
          <div className="csv-errors" role="alert" data-testid="csv-errors">
            <strong>Validation errors ({result.errors.length})</strong>
            <ul>
              {result.errors.map((err, i) => (
                <li key={`${i}-${err}`}>{err}</li>
              ))}
            </ul>
          </div>
        )}

        {result && result.unmatchedStops.length > 0 && (
          <div className="lr-note-warn" role="status" style={{ marginTop: '0.5rem' }}>
            <strong>Unmatched stop name(s):</strong> {result.unmatchedStops.join(', ')} (not found in the synthetic demand table).
          </div>
        )}

        {result && result.aggregated.length > 0 && (
          <>
            <p className="lr-help" style={{ marginTop: '0.6rem' }}>
              Rows sharing the same stop, direction, and period are summed before comparing.
            </p>
            <div style={{ width: '100%', height: 240, marginTop: '0.35rem' }}>
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={chartData} margin={{ top: 8, right: 16, left: 0, bottom: 40 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="label" interval={0} angle={-18} textAnchor="end" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="Observed" fill="#095db3" isAnimationActive={false} />
                  <Bar dataKey="Simulated" fill="#94a3b8" isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <details className="lr-details">
              <summary>Show details</summary>
              <div className="csv-table-wrap">
                <table className="lr-table" aria-label="Observed vs synthetic passenger counts">
                  <thead>
                    <tr>
                      <th>Stop</th>
                      <th>Direction</th>
                      <th>Period</th>
                      <th>Rows</th>
                      <th>Observed (sum)</th>
                      <th>Simulated demand</th>
                      <th>Difference</th>
                      <th>Match</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.aggregated.map((row) => (
                      <tr key={`${row.stop}-${row.direction}-${row.period ?? 'none'}`}>
                        <th scope="row">{row.stop}</th>
                        <td>{row.direction}</td>
                        <td>{row.period ?? 'outside windows'}</td>
                        <td>{row.rowCount}</td>
                        <td>{row.observed}</td>
                        <td>{row.synthetic !== null ? row.synthetic : 'Not in synthetic table'}</td>
                        <td>
                          {row.delta !== null
                            ? `${row.delta > 0 ? '+' : ''}${row.delta}`
                            : '—'}
                        </td>
                        <td>
                          <span className={`lr-status ${row.unmatchedStop ? 'lr-status--tight' : 'lr-status--ok'}`}>
                            {row.unmatchedStop ? 'No match' : 'Matched'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </>
        )}
      </details>
    </section>
  );
}
