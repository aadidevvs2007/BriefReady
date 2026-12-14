export function isFrontendMaintenanceMode(): boolean {
  return process.env.NEXT_PUBLIC_MAINTENANCE_MODE?.trim().toLowerCase() === "true";
}

export const MAINTENANCE_HEADING = "BriefReady is temporarily under maintenance";
export const MAINTENANCE_DESCRIPTION =
  "We are completing a brief scheduled system update. Your saved scoping work remains safe—please check back shortly.";
