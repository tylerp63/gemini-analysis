import { Skeleton, SkeletonGroup } from "@/components/ui";

export default function Loading() {
  return (
    <main id="main" className="page py-8 sm:py-12">
      <SkeletonGroup label="Loading your matches" className="grid gap-8">
        <Skeleton className="h-10 w-44" />
        <div className="border-t border-line">
          {[0, 1, 2, 3].map((row) => (
            <div key={row} className="flex min-h-20 items-center justify-between gap-8 border-b border-line py-4">
              <div className="grid flex-1 gap-2">
                <Skeleton className="h-5 w-3/5 max-w-72" />
                <Skeleton className="w-28" />
              </div>
              <Skeleton className="h-9 w-32" />
            </div>
          ))}
        </div>
      </SkeletonGroup>
    </main>
  );
}
