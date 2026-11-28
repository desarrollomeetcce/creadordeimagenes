import { useSyncExternalStore } from "react";
function subscribeMobile(update: () => void) {
  const query = window.matchMedia("(max-width:700px)");
  query.addEventListener("change", update);
  return () => query.removeEventListener("change", update);
}
const mobileSnapshot = () => window.matchMedia("(max-width:700px)").matches;
const noSubscription = () => () => undefined;
const captureSnapshot = () =>
  typeof navigator.mediaDevices?.getDisplayMedia === "function" &&
  window.isSecureContext;
export function useStudioDevice() {
  return {
    mobile: useSyncExternalStore(subscribeMobile, mobileSnapshot, () => false),
    canCapture: useSyncExternalStore(
      noSubscription,
      captureSnapshot,
      () => false,
    ),
  };
}
