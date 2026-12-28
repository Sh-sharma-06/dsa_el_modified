import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import 'leaflet/dist/leaflet.css';
import './styles.css';
import BengaluruRoutes from './components/BengaluruRoutes';
import { BusTimeline } from './components/BusTimeline';
import { ControlPanel } from './components/ControlPanel';
import { DispatchReplay } from './components/DispatchReplay';
import { DsView } from './components/DsView';
import { MapView } from './components/MapView';
import { BlockDialog } from './components/BlockDialog';
import { PassengerCsvImport } from './components/PassengerCsvImport';
import { AppStateProvider, useAppState } from './state/AppState';

function FleetWorkspace() {
  const { blockDialogEdge, closeBlockDialog } = useAppState();
  return <>
    <div className="fleet-workspace">
      <section className="fleet-map" aria-label="Fleet map"><MapView /></section>
      <div>
        <ControlPanel fleetOnly />
        <DispatchReplay />
        <BusTimeline />
      </div>
    </div>
    {blockDialogEdge && <BlockDialog edge={blockDialogEdge} onClose={closeBlockDialog} />}
  </>;
}

function Workspace() {
  const [tab, setTab] = useState<'crowd' | 'fleet' | 'ds'>('crowd');
  return <>
    <nav aria-label="Workspace" className="fleet-navigation">
      <button aria-pressed={tab === 'crowd'} onClick={() => setTab('crowd')}>Crowd planner</button>
      <button aria-pressed={tab === 'fleet'} onClick={() => setTab('fleet')}>Fleet optimization</button>
      <button aria-pressed={tab === 'ds'} onClick={() => setTab('ds')}>Data structures</button>
    </nav>
    <div hidden={tab !== 'crowd'}>
      <BengaluruRoutes />
      <PassengerCsvImport />
    </div>
    {tab === 'fleet' && <main className="bmtc-view"><h1>Fleet optimization</h1>
      <AppStateProvider><FleetWorkspace /></AppStateProvider>
    </main>}
    {tab === 'ds' && <main className="bmtc-view"><h1>Data structures</h1>
      <AppStateProvider><DsView /></AppStateProvider>
    </main>}
  </>;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Workspace />
  </StrictMode>,
);

