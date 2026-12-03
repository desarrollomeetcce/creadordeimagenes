import type { CampaignConfig } from "./campaign-policy";
type Audience = CampaignConfig["audiences"][number];
/** Broad means no detailed/saved/custom audience; country and demographic controls remain explicit. */
export function hasAudienceSegmentation(a: Audience) {
  return !!(a.savedAudienceId || a.platformPresetId || a.interests?.length || a.detailedTargeting?.length || a.customAudiences?.length || a.excludedCustomAudiences?.length);
}
export function openAudience(a: Audience): Audience {
  const { interests: _i, detailedTargeting: _d, customAudiences: _c, excludedCustomAudiences: _e,
    savedAudienceId: _s, platformPresetId: _p, selectionProofs: proofs, ...controls } = a;
  return { ...controls, interestSource: "MANUAL", selectionProofs: a.locations?.length || a.locales?.length ? proofs ?? [] : [] };
}
