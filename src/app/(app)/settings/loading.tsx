import { Skeleton, SkeletonGroup } from "@/components/ui";

export default function Loading() {
  return (
    <main id="main" className="page py-8 sm:py-10">
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Settings</h1>
      <SkeletonGroup label="Loading your settings" className="max-w-3xl">
        {["profile", "billing", "data"].map((section) => (
          <div key={section} className="mt-8 grid gap-4 border-t border-line pt-6">
            <Skeleton className="h-5 w-28" />
            <Skeleton className="w-full max-w-md" />
            <Skeleton className="w-2/3 max-w-sm" />
            <Skeleton className="h-10 w-40" />
          </div>
        ))}
      </SkeletonGroup>
    </main>
  );
}
