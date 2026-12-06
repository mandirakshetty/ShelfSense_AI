import { statusTone } from "../services/format";

export default function StatusBadge({ status }) {
  return (
    <span className={`status-badge ${statusTone(status)}`}>
      <i aria-hidden="true" />
      {status || "Not available"}
    </span>
  );
}
