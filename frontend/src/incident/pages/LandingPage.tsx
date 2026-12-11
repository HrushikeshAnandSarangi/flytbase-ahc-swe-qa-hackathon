import { Link } from 'react-router-dom';

export function LandingPage() {
  return (
    <main className="lir-landing">
      <div className="lir-landing-card">
        <div>
          <h1>FlytBase Live Incident Response</h1>
          <p className="muted" style={{ margin: '8px 0 0' }}>
            Coordinate responders, live drone telemetry, shared ground context, and post-incident review.
          </p>
        </div>
        <div className="lir-landing-actions">
          <Link to="/start" className="btn btn-primary lir-btn-xl" data-testid="landing-start">
            Start an incident
          </Link>
          <Link to="/cockpit" className="btn lir-btn-xl" data-testid="landing-cockpit">
            Open drone cockpit
          </Link>
        </div>
      </div>
    </main>
  );
}
