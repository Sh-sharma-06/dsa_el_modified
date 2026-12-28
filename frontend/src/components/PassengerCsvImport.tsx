import { useState, type ChangeEvent } from 'react';
import peakCrowds from '../peakCrowds.json';
import {
  parsePassengerCsv,
  type PassengerCsvResult,
  type SyntheticDemandTable,
} from '../lib/passengerCsv';
import './enhancements.css';

const SYNTHETIC_DEMAND: SyntheticDemandTable = peakCrowds;

/** Imports observed passenger-count CSVs and compares them against read-only synthetic demand. */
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
      setResult({ rows: [], errors: [`Could not read file "${file.name}".`] });
    };
    reader.readAsText(file);
  };

  return (
    <section className="bmtc-view" aria-label="Passenger-count CSV import" data-testid="csv-import-panel">
      <div className="panel-card">
        <h2>Import passenger-count CSV</h2>
        <p className="spare-eta-note">
          Expected columns: <code>stop, direction, time, boardings</code> (time as <code>HH:MM</code> or{' '}
          <code>morning</code>/<code>offpeak</code>/<code>evening</code>). Observed counts are compared
          against synthetic demand without overwriting it.
        </p>
        <div className="csv-upload-row">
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
              className="action-btn"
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

        {result && result.rows.length > 0 && (
          <div className="csv-table-wrap">
            <table className="data-table" aria-label="Observed vs synthetic passenger counts">
              <thead>
                <tr>
                  <th>Stop</th>
                  <th>Direction</th>
                  <th>Time</th>
                  <th>Period</th>
                  <th>Observed boardings</th>
                  <th>Synthetic demand</th>
                  <th>Observed - synthetic</th>
                </tr>
              </thead>
              <tbody>
                {result.rows.map((row) => (
                  <tr key={`${row.line}-${row.stop}-${row.time}`}>
                    <th scope="row">{row.stop}</th>
                    <td>{row.direction}</td>
                    <td>{row.time}</td>
                    <td>{row.period ?? 'outside windows'}</td>
                    <td>{row.boardings}</td>
                    <td>{row.synthetic !== null ? row.synthetic : 'Not in synthetic table'}</td>
                    <td>
                      {row.delta !== null
                        ? `${row.delta > 0 ? '+' : ''}${row.delta}`
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
