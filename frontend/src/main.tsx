import {PlannedDispatch,type DispatchPlan} from './components/PlannedDispatch';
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
  const [plan,setPlan]=useState<DispatchPlan|null>(null);
  const [version,setVersion]=useState(0);
  const [fleet, setFleet] = useState(false);
  return <>
    <nav aria-label="Workspace" className="fleet-navigation">
      <button aria-pressed={!fleet} onClick={() => setFleet(false)}>Crowd planner</button>
      <button aria-pressed={fleet} onClick={() => setFleet(true)}>Fleet optimization</button>
    </nav>
    <div hidden={fleet}><BengaluruRoutes onApply={next=>{setPlan(next);setVersion(v=>v+1);setFleet(true);}} /></div>
    {(fleet || plan) && <main hidden={!fleet} className="bmtc-view"><h1>Fleet optimization</h1>
      <AppStateProvider>{plan?<PlannedDispatch key={version} plan={plan} onClose={()=>setPlan(null)}/>:<FleetWorkspace />}</AppStateProvider>
    </main>}
  </>;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Workspace />
  </StrictMode>,
);

