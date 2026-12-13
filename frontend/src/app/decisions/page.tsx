import { ProtectedRouteGate } from "@/components/auth/ProtectedRouteGate";
import { DecisionLedgerView } from "@/components/ledger/DecisionLedgerView";

export default function DecisionsPage() {
  return (
    <ProtectedRouteGate>
      <DecisionLedgerView />
    </ProtectedRouteGate>
  );
}
