import { useState, type ReactNode } from 'react';

interface DrawerSheetProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
}

export function DrawerSheet({ title, onClose, children }: DrawerSheetProps) {
  const [snap, setSnap] = useState<'peek' | 'half' | 'full'>('half');

  const cycleSnap = () => {
    setSnap((prev) => (prev === 'peek' ? 'half' : prev === 'half' ? 'full' : 'peek'));
  };

  return (
    <div className={`lir-sheet lir-sheet-${snap}`} role="dialog" aria-label={title}>
      <div className="lir-sheet-handle" onClick={cycleSnap}>
        <strong style={{ fontSize: 14 }}>{title}</strong>
        <div className="lir-sheet-grip" aria-hidden="true" />
        <button
          type="button"
          className="btn btn-small"
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
        >
          Close
        </button>
      </div>
      <div className="lir-sheet-body">{children}</div>
    </div>
  );
}
