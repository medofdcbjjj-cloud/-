function SkeletonBlock({ className = '', style }) {
  return <span className={`skeleton ${className}`} style={style} aria-hidden="true" />;
}

export function TableSkeleton({ rows = 6, columns = 5 }) {
  return (
    <div className="skeleton-table" aria-hidden="true">
      {Array.from({ length: rows }, (_, row) => (
        <div className="skeleton-table__row" style={{ gridTemplateColumns: `1.5fr repeat(${Math.max(columns - 1, 1)}, 1fr)` }} key={row}>
          {Array.from({ length: columns }, (_, column) => (
            <SkeletonBlock key={column} style={{ width: `${column === 0 ? 30 : 14 + ((row + column) % 4) * 7}%` }} />
          ))}
        </div>
      ))}
    </div>
  );
}

export function CardGridSkeleton({ count = 4 }) {
  return (
    <div className="summary-grid skeleton-card-grid" aria-hidden="true">
      {Array.from({ length: count }, (_, index) => <SkeletonBlock className="skeleton--card" key={index} />)}
    </div>
  );
}

export function FormSkeleton({ fields = 3 }) {
  return (
    <div className="skeleton-form" aria-hidden="true">
      {Array.from({ length: fields }, (_, index) => (
        <div className="skeleton-form__field" key={index}>
          <SkeletonBlock className="skeleton--text" style={{ width: `${90 + (index % 2) * 35}px` }} />
          <SkeletonBlock style={{ height: 42, borderRadius: 'var(--r-md)' }} />
        </div>
      ))}
    </div>
  );
}
