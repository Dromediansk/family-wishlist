"use client";

import * as React from "react";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import { LoaderCircleIcon } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * On or off, for a setting that applies the moment it is moved.
 *
 * The track is 32px tall; the `after` pad brings the target to 44px. While
 * `loading` the thumb stays where it was and spins —
 * docs/decisions/ui-patterns.md#a-busy-button-keeps-its-label
 */
function Switch({
  className,
  loading = false,
  disabled,
  ...props
}: Omit<React.ComponentProps<typeof SwitchPrimitive.Root>, "children"> & {
  loading?: boolean;
}) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        "data-[state=checked]:bg-primary data-[state=unchecked]:bg-muted-foreground/70 relative inline-flex h-8 w-14 shrink-0 cursor-pointer items-center rounded-full p-1 transition-colors after:absolute after:-inset-1.5 disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none",
        loading && "disabled:opacity-75",
        className,
      )}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      <SwitchPrimitive.Thumb className="bg-background text-foreground pointer-events-none flex size-6 items-center justify-center rounded-full shadow-sm transition-transform data-[state=checked]:translate-x-6 data-[state=unchecked]:translate-x-0 motion-reduce:transition-none">
        {loading ? (
          <LoaderCircleIcon className="size-4 animate-spin motion-reduce:animate-pulse" />
        ) : null}
      </SwitchPrimitive.Thumb>
    </SwitchPrimitive.Root>
  );
}

export { Switch };
