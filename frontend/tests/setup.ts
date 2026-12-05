import React, { type AnchorHTMLAttributes, type ReactNode } from "react";
import "@testing-library/jest-dom/vitest";
import { vi } from "vitest";

// Mock next/navigation for component tests
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => "/workspace",
}));

// Mock next/link without JSX so setup.ts remains valid TypeScript under strict tsc
vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...props
  }: {
    href: string;
    children?: ReactNode;
  } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href">) =>
    React.createElement("a", { href, ...props }, children),
}));
