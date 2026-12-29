import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import 'leaflet/dist/leaflet.css';
import './styles.css';
import './layoutRedesign.css';
import BengaluruRoutes from './components/BengaluruRoutes';
import { BunchingAlert } from './components/BunchingAlert';
import { BusTimeline } from './components/BusTimeline';
import { CompareView } from './components/CompareView';
import { ControlPanel } from './components/ControlPanel';
import { DemoModeButton } from './components/DemoModeButton';
import { DispatchReplay } from './components/DispatchReplay';
import { DsView } from './components/DsView';
import { FleetBusTable, FleetHowItWorks, FleetTiles } from './components/FleetLayoutParts';
import { MapView } from './components/MapView';
import { MultiBusAssignment } from './components/MultiBusAssignment';
import { BlockDialog } from './components/BlockDialog';
import { PassengerCsvImport } from './components/PassengerCsvImport';
import { SpareBusRecommendation } from './components/SpareBusRecommendation';
import { AppStateProvider, useAppState } from './state/AppState';

function FleetWorkspace() {
  const { blockDialogEdge, closeBlockDialog } = useAppState();
  return (
    <main className="lr-page">
      <header className="lr-question-bar">
        <div>
          <h1>Do we need to send an extra bus right now?</h1>
          <p className="lr-question-help">
            Compare live simulated queues against free seats on running buses to decide if a reserve bus should be dispatched.
          </p>
        </div>
        <ol className="lr-steps" aria-label="Steps">
          <li><span className="lr-step-num">1</span>Check the fleet</li>
          <li><span className="lr-step-num">2</span>Read the answer</li>
          <li><span className="lr-step-num">3</span>Move a bus</li>
        </ol>
      </header>

      <div className="lr-grid lr-grid--with-below">
        <aside className="lr-col-inputs" aria-label="Fleet inputs">
          <DemoModeButton />
          <FleetTiles />
          <ControlPanel fleetOnly hideRecommendation hideBusTable />
        </aside>

        <section className="lr-col-map" aria-label="Fleet map">
          <div className="lr-map-frame">
            <MapView />
          </div>
        </section>

        <aside className="lr-col-answer" aria-label="Fleet recommendation">
          <SpareBusRecommendation />
          <MultiBusAssignment />
          <BunchingAlert />
        </aside>

        <div className="lr-below">
          <FleetBusTable />
          <DispatchReplay />
          <BusTimeline />
          <CompareView />
        </div>

        <div className="lr-how-area">
          <FleetHowItWorks />
        </div>
      </div>

      {blockDialogEdge && <BlockDialog edge={blockDialogEdge} onClose={closeBlockDialog} />}
    </main>
  );
}

function Workspace() {
  const [tab, setTab] = useState<'crowd' | 'fleet' | 'ds'>('crowd');
  return (
    <>
      <header className="lr-header">
        <div className="lr-brand">
          <span className="lr-brand-mark" aria-hidden="true">B</span>
          <div>
            <div className="lr-brand-name">Bengaluru Bus Planner</div>
            <div className="lr-brand-sub">Crowd routing &amp; fleet dispatch</div>
          </div>
        </div>
        <nav aria-label="Workspace" className="lr-nav">
          <button aria-pressed={tab === 'crowd'} onClick={() => setTab('crowd')}>
            Crowd planner
          </button>
          <button aria-pressed={tab === 'fleet'} onClick={() => setTab('fleet')}>
            Fleet optimization
          </button>
          <button aria-pressed={tab === 'ds'} onClick={() => setTab('ds')}>
            Data structures
          </button>
        </nav>
      </header>
      <div hidden={tab !== 'crowd'}>
        <BengaluruRoutes />
        <PassengerCsvImport />
      </div>
      {tab === 'fleet' && (
        <AppStateProvider>
          <FleetWorkspace />
        </AppStateProvider>
      )}
      {tab === 'ds' && (
        <main className="lr-page">
          <header className="lr-question-bar">
            <div>
              <h1>Data structures</h1>
              <p className="lr-question-help">
                Inspect the AVL schedule, undo history stack, bus journey linked list, fleet tree, and shortest-path optimizer.
              </p>
            </div>
          </header>
          <AppStateProvider>
            <DsView />
          </AppStateProvider>
        </main>
      )}
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Workspace />
  </StrictMode>,
);
