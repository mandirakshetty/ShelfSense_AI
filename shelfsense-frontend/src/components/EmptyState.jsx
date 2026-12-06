import { ScanLine } from "lucide-react";

export default function EmptyState({
  icon: Icon = ScanLine,
  title = "No shelf audit yet",
  text = "Upload a shelf image to start identifying products and reviewing shelf availability.",
  action,
}) {
  return (
    <div className="empty-state">
      <div className="empty-icon">
        <Icon size={24} strokeWidth={1.9} />
      </div>
      <h3>{title}</h3>
      <p>{text}</p>
      {action && <div className="empty-action">{action}</div>}
    </div>
  );
}
