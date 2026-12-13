import { ProtectedRouteGate } from "@/components/auth/ProtectedRouteGate";
import { ClarificationWorkspace } from "@/components/clarification/ClarificationWorkspace";

export default function ClarificationsPage() {
  return (
    <ProtectedRouteGate>
      <ClarificationWorkspace />
    </ProtectedRouteGate>
  );
}
