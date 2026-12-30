import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import 'leaflet/dist/leaflet.css';
import './styles.css';
import './layoutRedesign.css';
import { BackendOfflineBanner } from './components/BackendOfflineBanner';
import BengaluruRoutes from './components/BengaluruRoutes';
import { BunchingAlert } from './components/BunchingAlert';
import { BusTimeline } from './components/BusTimeline';
import { ControlPanel } from './components/ControlPanel';
import { DemoModeButton, type DemoSurgeInfo } from './components/DemoModeButton';
import {
  DispatchPlanPreview,
  type AppliedDispatchPlan,
} from './components/DispatchPlanPreview';
import { DispatchReplay } from './components/DispatchReplay';
import { DsView } from './components/DsView';
import { FleetEvalInsights } from './components/FleetEvalInsights';
import { FleetHowItWorks, FleetTiles } from './components/FleetLayoutParts';
import { FleetPlaybackBar } from './components/FleetPlaybackBar';
import { MapView } from './components/MapView';
import { MultiBusAssignment } from './components/MultiBusAssignment';
import { BlockDialog } from './components/BlockDialog';
import { PassengerCsvImport } from './components/PassengerCsvImport';
import { SpareBusRecommendation } from './components/SpareBusRecommendation';
import { AppStateProvider, useAppState } from './state/AppState';

function FleetWorkspace({
  appliedPlan,
  plannerFingerprint,
  onClearPlan,
}: {
  appliedPlan: AppliedDispatchPlan | null;
  plannerFingerprint: string;
  onClearPlan: () => void;
}) {
  const { blockDialogEdge, closeBlockDialog } = useAppState();
  const [routeFilter, setRouteFilter] = useState<number | null>(null);
  const [demoSurge, setDemoSurge] = useState<DemoSurgeInfo | null>(null);

  return (
    <main className="lr-page">
      <BackendOfflineBanner />
      <header className="lr-question-bar">
        <div>
          <h1>Do we need to send an extra bus right now?</h1>
          <p className="lr-question-help">
            Compare live simulated queues against free seats on running buses, then test with or without one extra bus.
          </p>
        </div>
        <ol className="lr-steps" aria-label="Steps">
          <li><span className="lr-step-num">1</span>Load surge</li>
          <li><span className="lr-step-num">2</span>See the recommendation</li>
          <li><span className="lr-step-num">3</span>Compare without and with</li>
          <li><span className="lr-step-num">4</span>Press Start</li>
        </ol>
      </header>

      <div className="lr-grid lr-grid--with-below">
        <aside className="lr-col-inputs" aria-label="Fleet inputs">
          <DemoModeButton onDemoLoaded={setDemoSurge} />
          <FleetTiles />
          <ControlPanel fleetOnly hideRecommendation hideBusTable />
        </aside>

        <section className="lr-col-map" aria-label="Fleet map">
          <FleetPlaybackBar routeFilter={routeFilter} onRouteFilterChange={setRouteFilter} />
          <div className="lr-map-frame">
            <MapView routeFilter={routeFilter} compactMarkers />
          </div>
        </section>

        <aside className="lr-col-answer" aria-label="Fleet recommendation">
          <SpareBusRecommendation />
          <MultiBusAssignment />
          <BunchingAlert />
        </aside>

        <div className="lr-below">
          <DispatchPlanPreview
            plan={appliedPlan}
            currentFingerprint={plannerFingerprint}
            onClear={onClearPlan}
          />
          <DispatchReplay demoSurge={demoSurge} />
          <BusTimeline />
          <FleetEvalInsights />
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
  const [appliedPlan, setAppliedPlan] = useState<AppliedDispatchPlan | null>(null);
  const [plannerFingerprint, setPlannerFingerprint] = useState<string>('');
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
        <BengaluruRoutes
          onApplyPlan={(plan) => {
            setAppliedPlan(plan);
            setTab('fleet');
          }}
          onFingerprintChange={setPlannerFingerprint}
        />
        <PassengerCsvImport />
      </div>
      {tab === 'fleet' && (
        <AppStateProvider>
          <FleetWorkspace
            appliedPlan={appliedPlan}
            plannerFingerprint={plannerFingerprint}
            onClearPlan={() => setAppliedPlan(null)}
          />
        </AppStateProvider>
      )}
      {tab === 'ds' && (
        <main className="lr-page">
          <AppStateProvider>
            <BackendOfflineBanner />
            <header className="lr-question-bar">
              <div>
                <h1>Data structures</h1>
                <p className="lr-question-help">
                  Inspect the AVL schedule, undo history stack, bus journey linked list, fleet tree, and shortest-path optimizer.
                </p>
              </div>
            </header>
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
