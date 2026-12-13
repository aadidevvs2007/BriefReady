import { ProtectedRouteGate } from "@/components/auth/ProtectedRouteGate";
import { RiskReadinessView } from "@/components/readiness/RiskReadinessView";

export default function ReadinessPage() {
  return (
    <ProtectedRouteGate>
      <RiskReadinessView />
    </ProtectedRouteGate>
  );
}
