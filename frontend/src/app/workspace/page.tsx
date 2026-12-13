import { ProtectedRouteGate } from "@/components/auth/ProtectedRouteGate";
import { RequestWorkspace } from "@/components/intake/RequestWorkspace";

export default function WorkspacePage() {
  return (
    <ProtectedRouteGate>
      <RequestWorkspace />
    </ProtectedRouteGate>
  );
}
