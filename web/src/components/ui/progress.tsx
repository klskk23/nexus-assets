import * as React from "react"
import { Progress as ProgressPrimitive } from "radix-ui"

import { cn } from "cn"

function Progress({
  className,
  value,
  ...props
}: React.ComponentProps<typeof ProgressPrimitive.Root>) {
  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      // Upstream takes `value` for the indicator and never hands it to the
      // root, so Radix announced every bar as indeterminate, with no
      // aria-valuenow. Passed through.
      value={value}
      className={cn(
        "relative h-1 w-full overflow-hidden rounded-sm bg-neutral-900",
        className
      )}
      {...props}
    >
      <ProgressPrimitive.Indicator
        data-slot="progress-indicator"
        className="h-full w-full flex-1 bg-primary"
        style={{ transform: `translateX(-${100 - (value || 0)}%)` }}
      />
    </ProgressPrimitive.Root>
  )
}

export { Progress }
