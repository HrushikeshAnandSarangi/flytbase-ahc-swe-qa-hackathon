import { Link, useParams, useSearchParams } from 'react-router-dom';

export function ReviewPage() {
  const { incidentId = '' } = useParams<{ incidentId: string }>();
  const [params] = useSearchParams();
  const rk = params.get('rk');

  return (
    <main className="lir-form-page">
      <div className="lir-form-card">
        <h1 style={{ margin: 0, fontSize: 22 }}>Incident Review</h1>
        <p className="muted" style={{ margin: 0 }}>
          Incident ID: <code>{incidentId}</code> {rk ? '(review key present)' : ''}
        </p>
        <p className="muted" style={{ margin: 0 }}>
          Full timeline scrubber and audit review UI will be completed in Phase 9.
        </p>
        <Link to="/" className="btn lir-touch-btn" style={{ textDecoration: 'none' }}>
          Home
        </Link>
      </div>
    </main>
  );
}
