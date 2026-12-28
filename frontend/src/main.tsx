import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import 'leaflet/dist/leaflet.css';
import './styles.css';
import BengaluruRoutes from './components/BengaluruRoutes';
import { ControlPanel } from './components/ControlPanel';
import { MapView } from './components/MapView';
import { BlockDialog } from './components/BlockDialog';
import { AppStateProvider, useAppState } from './state/AppState';

function FleetWorkspace() {
  const { blockDialogEdge, closeBlockDialog } = useAppState();
  return <>
    <div className="fleet-workspace">
      <section className="fleet-map" aria-label="Fleet map"><MapView /></section>
      <ControlPanel fleetOnly />
    </div>
    {blockDialogEdge && <BlockDialog edge={blockDialogEdge} onClose={closeBlockDialog} />}
  </>;
}

function Workspace() {
  const [fleet, setFleet] = useState(false);
  return <>
    <nav aria-label="Workspace" className="fleet-navigation">
      <button aria-pressed={!fleet} onClick={() => setFleet(false)}>Crowd planner</button>
      <button aria-pressed={fleet} onClick={() => setFleet(true)}>Fleet optimization</button>
    </nav>
    <div hidden={fleet}><BengaluruRoutes /></div>
    {fleet && <main className="bmtc-view"><h1>Fleet optimization</h1>
      <AppStateProvider><FleetWorkspace /></AppStateProvider>
    </main>}
  </>;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Workspace />
  </StrictMode>,
);

