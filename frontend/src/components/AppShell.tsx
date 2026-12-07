"use client";

import React from "react";
import { Navbar } from "@/components/Navbar";
import { StartupGate } from "@/components/status/StartupGate";

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <StartupGate>
      <Navbar />
      {children}
    </StartupGate>
  );
}
