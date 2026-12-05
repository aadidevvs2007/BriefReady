import * as React from "react";
import { cn } from "@/lib/utils";

export function Alert({
  className,
  variant = "info",
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  variant?: "info" | "warning" | "error" | "success";
}) {
  const styles = {
    info: "border-indigo-200 bg-indigo-50 text-indigo-950",
    warning: "border-amber-200 bg-amber-50 text-amber-950",
    error: "border-red-200 bg-red-50 text-red-950",
    success: "border-emerald-200 bg-emerald-50 text-emerald-950",
  }[variant];

  return (
    <div
      role="alert"
      className={cn("rounded-lg border p-4 text-sm", styles, className)}
      {...props}
    />
  );
}
