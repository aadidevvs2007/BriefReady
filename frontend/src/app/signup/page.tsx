import { Suspense } from "react";
import { SignUpForm } from "@/components/auth/AuthForms";

export default function SignUpPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-md px-4 py-12 text-center text-sm text-slate-500">
          Loading sign-up form...
        </div>
      }
    >
      <SignUpForm />
    </Suspense>
  );
}
