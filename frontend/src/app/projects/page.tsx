import { ProtectedRouteGate } from "@/components/auth/ProtectedRouteGate";
import { ProjectsOverview } from "@/components/projects/ProjectsOverview";

export default function ProjectsPage() {
  return (
    <ProtectedRouteGate>
      <ProjectsOverview />
    </ProtectedRouteGate>
  );
}
