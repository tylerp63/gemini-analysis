import { Skeleton, SkeletonGroup } from "@/components/ui";

export default function Loading() {
  return (
    <main id="main" className="page py-8 sm:py-12">
      <SkeletonGroup label="Loading your trends" className="grid gap-10">
        <Skeleton className="h-10 w-40" />
        <Skeleton className="h-24" />
        <div className="grid gap-12 lg:grid-cols-2">
          <Skeleton className="h-56" />
          <Skeleton className="h-56" />
          <Skeleton className="h-56" />
          <Skeleton className="h-56" />
        </div>
      </SkeletonGroup>
    </main>
  );
}
