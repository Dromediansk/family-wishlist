import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

export default function SettingsLoading() {
  return (
    <div className="space-y-8">
      <Skeleton className="h-10 w-28" />
      <Skeleton className="h-9 w-56 max-w-full" />
      {/* Language, then notifications. */}
      {Array.from({ length: 2 }, (_, i) => (
        <div key={i} className="space-y-4">
          <Skeleton className="h-7 w-32" />
          <Skeleton className="h-20 w-full rounded-xl" />
        </div>
      ))}
      <div className="space-y-4">
        <Skeleton className="h-7 w-32" />
        <Card className="gap-0 py-2">
          {Array.from({ length: 2 }, (_, i) => (
            <div key={i} className="space-y-2 border-b py-5 last:border-b-0">
              <Skeleton className="h-5 w-48 max-w-full" />
              <Skeleton className="h-4 w-32 max-w-full" />
            </div>
          ))}
        </Card>
      </div>
    </div>
  );
}
