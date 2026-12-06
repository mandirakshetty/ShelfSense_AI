import { ArrowUpRight } from "lucide-react";

export default function StatCard({ label, value, detail, icon: Icon, tone = "blue" }) {
  return (
    <div className={`stat-card tone-${tone}`}>
      <div className="stat-top">
        <span>{label}</span>
        <div className="stat-icon">
          <Icon size={18} strokeWidth={2.1} />
        </div>
      </div>
      <div className="stat-value tabular">{value}</div>
      <div className="stat-detail">
        <span>{detail}</span>
        <ArrowUpRight size={13} className="stat-arrow" />
      </div>
    </div>
  );
}
