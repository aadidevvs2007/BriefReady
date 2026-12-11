import { ProtectedRouteGate } from "@/components/auth/ProtectedRouteGate";
import { IntelligenceDashboard } from "@/components/analysis/IntelligenceDashboard";

export default function DashboardPage() {
  return (
    <ProtectedRouteGate>
      <IntelligenceDashboard />
    </ProtectedRouteGate>
  );
}
