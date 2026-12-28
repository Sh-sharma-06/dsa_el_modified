import '../layoutRedesign.css';

export type HowTag = 'REAL' | 'SIMULATED' | 'LOGIC' | 'OUTPUT';

export interface HowStep {
  tag: HowTag;
  title: string;
  body: string;
}

/** Four-box bottom strip explaining the data flow and assumptions on each screen. */
export function HowItWorksStrip({ steps }: { steps: readonly HowStep[] }) {
  return (
    <section className="lr-how" aria-label="How it works">
      <h2 className="lr-how-title">How it works</h2>
      <div className="lr-how-grid">
        {steps.map((step, i) => (
          <div key={step.title} style={{ display: 'contents' }}>
            <div className="lr-how-box">
              <span className={`lr-tag lr-tag--${step.tag}`}>{step.tag}</span>
              <h3>{step.title}</h3>
              <p>{step.body}</p>
            </div>
            {i < steps.length - 1 && (
              <span className="lr-how-arrow" aria-hidden="true">
                →
              </span>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
