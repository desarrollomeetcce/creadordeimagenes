import { hasAiModuleAccess } from "../roles";
/** Local creation tools follow the existing creative workspace roles; menu visibility does not grant roles. */
export function canUseVideoEditor(user: {
  role: string;
  aiAccessEnabled?: boolean;
}) {
  return (
    ["OWNER", "SUPERADMIN", "ADMIN", "USER"].includes(user.role) &&
    hasAiModuleAccess(user)
  );
}
