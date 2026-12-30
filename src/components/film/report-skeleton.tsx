import { Skeleton, SkeletonGroup } from "@/components/ui";

/** The outline of the report while it loads. */
export function ReportSkeleton() {
  return (
    <SkeletonGroup label="Loading the match" className="page grid gap-6 pt-6 pb-16 sm:pt-8">
      <div className="grid gap-3">
        <Skeleton className="h-7 w-72 max-w-full" />
        <Skeleton className="w-40" />
        <Skeleton className="mt-3 h-20 max-w-xl" />
      </div>
      <Skeleton className="h-11 max-w-md" />
      <div className="grid gap-x-8 gap-y-4 lg:grid-cols-[minmax(0,1fr)_23rem]">
        <Skeleton className="aspect-video h-auto w-full rounded-lg" />
        <div className="grid content-start gap-3">
          {Array.from({ length: 8 }, (_, index) => (
            <Skeleton key={index} className="h-10" />
          ))}
        </div>
      </div>
    </SkeletonGroup>
  );
}
