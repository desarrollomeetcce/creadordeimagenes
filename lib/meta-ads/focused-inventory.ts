const pendingCampaignStatuses = ["PENDING_REVIEW", "IN_PROCESS"];

export function focusedEffectiveStatuses(level: string) {
  return level === "campaign" ? ["ACTIVE", ...pendingCampaignStatuses] : ["ACTIVE"];
}

export function includesFocusedInventoryObject(
  level: string,
  status: unknown,
  effectiveStatus: string,
  inventoryAll: boolean,
) {
  if (effectiveStatus === "DELETED" || effectiveStatus === "ARCHIVED") return false;
  return inventoryAll || effectiveStatus === "ACTIVE" ||
    (level === "campaign" && status === "ACTIVE" && pendingCampaignStatuses.includes(effectiveStatus));
}
