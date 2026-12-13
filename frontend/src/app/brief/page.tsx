import { ProtectedRouteGate } from "@/components/auth/ProtectedRouteGate";
import { EditableBriefView } from "@/components/brief/EditableBriefView";

export default function BriefPage() {
  return (
    <ProtectedRouteGate>
      <EditableBriefView />
    </ProtectedRouteGate>
  );
}
