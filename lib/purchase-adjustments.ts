export type AdjustmentAction = "CREATE" | "UPDATE" | "VOID";

type CurrentPurchaseState = {
  version: number;
  status: "ACTIVE" | "VOIDED";
};

export type AdjustmentStaleReason = "MISSING_PURCHASE" | "VOIDED_PURCHASE" | "VERSION_CHANGED";

export function adjustmentSnapshotVersion(snapshot: unknown) {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return null;
  const version = (snapshot as { version?: unknown }).version;
  return typeof version === "number" && Number.isInteger(version) && version > 0 ? version : null;
}

export function adjustmentSnapshotStatus(snapshot: unknown) {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return null;
  const status = (snapshot as { status?: unknown }).status;
  return status === "ACTIVE" || status === "VOIDED" ? status : null;
}

export function adjustmentStaleReason(
  snapshot: unknown,
  current: CurrentPurchaseState | null,
  action: AdjustmentAction,
): AdjustmentStaleReason | null {
  if (!current) return "MISSING_PURCHASE";
  const snapshotStatus = adjustmentSnapshotStatus(snapshot);
  if (action !== "VOID" && current.status === "VOIDED" && snapshotStatus !== "VOIDED") return "VOIDED_PURCHASE";
  const snapshotVersion = adjustmentSnapshotVersion(snapshot);
  if (snapshotVersion !== null && current.version !== snapshotVersion) return "VERSION_CHANGED";
  return null;
}
