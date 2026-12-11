import { Suspense } from "react";
import { LoginForm } from "@/components/auth/AuthForms";

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-md px-4 py-12 text-center text-sm text-slate-500">
          Loading sign-in form...
        </div>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
