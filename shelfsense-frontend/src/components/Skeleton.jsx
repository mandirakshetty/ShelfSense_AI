export function SkeletonBlock({ width = "100%", height = 16, radius = 8, style = {} }) {
  return (
    <div
      className="skeleton-shimmer"
      style={{ width, height, borderRadius: radius, ...style }}
      aria-hidden="true"
    />
  );
}

export function SkeletonStatGrid({ count = 4 }) {
  return (
    <div className={`stat-grid ${count === 3 ? "three" : ""}`} aria-hidden="true">
      {Array.from({ length: count }).map((_, i) => (
        <div className="stat-card" key={i}>
          <div className="stat-top">
            <SkeletonBlock width="48%" height={12} />
            <SkeletonBlock width={34} height={34} radius={10} />
          </div>
          <SkeletonBlock width="58%" height={28} style={{ margin: "14px 0 10px" }} />
          <SkeletonBlock width="72%" height={10} />
        </div>
      ))}
    </div>
  );
}

export function SkeletonTable({ rows = 5 }) {
  return (
    <div className="skeleton-table" aria-hidden="true">
      <div className="skeleton-row header">
        <SkeletonBlock width="22%" height={11} />
        <SkeletonBlock width="16%" height={11} />
        <SkeletonBlock width="14%" height={11} />
        <SkeletonBlock width="18%" height={11} />
        <SkeletonBlock width="14%" height={11} />
      </div>
      {Array.from({ length: rows }).map((_, i) => (
        <div className="skeleton-row" key={i}>
          <SkeletonBlock width="24%" height={14} />
          <SkeletonBlock width="14%" height={14} />
          <SkeletonBlock width="12%" height={14} />
          <SkeletonBlock width="20%" height={14} />
          <SkeletonBlock width="14%" height={20} radius={99} />
        </div>
      ))}
    </div>
  );
}
