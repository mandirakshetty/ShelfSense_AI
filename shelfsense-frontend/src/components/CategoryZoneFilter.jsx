import { Calendar, Layers, MapPin } from "lucide-react";

export function getPeriodRange(preset, customStart, customEnd) {
  const now = new Date();
  if (preset === "today") {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
    return { startDate: start, endDate: now.toISOString() };
  }
  if (preset === "7d") {
    const start = new Date(now.getTime() - 7 * 86400_000).toISOString();
    return { startDate: start, endDate: now.toISOString() };
  }
  if (preset === "30d") {
    const start = new Date(now.getTime() - 30 * 86400_000).toISOString();
    return { startDate: start, endDate: now.toISOString() };
  }
  if (preset === "custom") {
    return { startDate: customStart || "", endDate: customEnd || "" };
  }
  return { startDate: "", endDate: "" };
}

export default function CategoryZoneFilter({
  config,
  category,
  onCategoryChange,
  selectedZones,
  onZonesChange,
  period,
  onPeriodChange,
  customStart,
  onCustomStartChange,
  customEnd,
  onCustomEndChange,
  showPeriod = false,
}) {
  const categories = config?.categories || [{ id: "Juice", name: "Chilled Beverages & Juices", zones: [{ id: "Z1", name: "Zone 1" }] }];
  const activeCatObj = categories.find((c) => c.id === category) || categories[0];
  const availableZones =
    category === "All"
      ? categories.flatMap((c) => c.zones || [])
      : activeCatObj?.zones || [];

  const toggleZone = (zid) => {
    if (selectedZones.includes(zid)) {
      onZonesChange(selectedZones.filter((z) => z !== zid));
    } else {
      onZonesChange([...selectedZones, zid]);
    }
  };

  return (
    <div className="filter-strip">
      <label className="filter-select">
        <Layers size={14} />
        <select
          value={category}
          onChange={(e) => {
            onCategoryChange(e.target.value);
            onZonesChange([]);
          }}
        >
          {categories.length > 1 && <option value="All">All Categories</option>}
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              Category: {c.name}
            </option>
          ))}
        </select>
      </label>

      <div className="zone-multi-pills">
        <span className="zone-label">
          <MapPin size={13} /> Zones:
        </span>
        <button
          type="button"
          className={`pill-tab ${selectedZones.length === 0 ? "active" : ""}`}
          onClick={() => onZonesChange([])}
        >
          All (Sum)
        </button>
        {availableZones.map((z) => (
          <button
            key={z.id}
            type="button"
            className={`pill-tab ${selectedZones.includes(z.id) ? "active" : ""}`}
            onClick={() => toggleZone(z.id)}
          >
            {z.name}
          </button>
        ))}
      </div>

      {showPeriod && (
        <div className="period-controls">
          <label className="filter-select">
            <Calendar size={14} />
            <select value={period} onChange={(e) => onPeriodChange(e.target.value)}>
              <option value="all">Latest / All Time</option>
              <option value="today">Today</option>
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
              <option value="custom">Custom Range</option>
            </select>
          </label>
          {period === "custom" && (
            <>
              <input
                type="date"
                className="date-input"
                value={customStart}
                onChange={(e) => onCustomStartChange(e.target.value)}
              />
              <input
                type="date"
                className="date-input"
                value={customEnd}
                onChange={(e) => onCustomEndChange(e.target.value)}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
}
