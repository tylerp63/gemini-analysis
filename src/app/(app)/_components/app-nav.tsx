"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn, LinkButton } from "@/components/ui";

const LINKS = [
  { href: "/matches", label: "Matches" },
  { href: "/trends", label: "Trends" },
  { href: "/settings", label: "Settings" },
];

/** On phones the links sit in their own row under the name. */
export function AppNav() {
  const pathname = usePathname();
  return (
    <>
      <nav aria-label="Main" className="order-last flex w-full gap-6 sm:order-none sm:w-auto sm:flex-1">
        {LINKS.map(({ href, label }) => {
          const current = pathname === href || pathname.startsWith(`${href}/`);
          return (
            <Link
              key={href}
              href={href}
              aria-current={current ? "page" : undefined}
              className={cn(
                "flex h-11 items-center border-b-2 text-sm font-medium sm:h-14",
                current ? "border-ink" : "border-transparent text-muted hover:text-ink",
              )}
            >
              {label}
            </Link>
          );
        })}
      </nav>
      {pathname !== "/matches/new" && (
        <LinkButton href="/matches/new" size="sm" className="ml-auto sm:ml-0">
          New match
        </LinkButton>
      )}
    </>
  );
}
