import { CircleNotch } from "@phosphor-icons/react"

import { cn } from "cn"
import { t } from "@/i18n"

function Spinner({ className, ...props }: React.ComponentProps<"svg">) {
  return (
    <CircleNotch
      role="status"
      // Read at render, not import: the catalogue follows the language (W-12).
      aria-label={t.common.loading}
      className={cn("size-4 animate-spin", className)}
      {...props}
    />
  )
}

export { Spinner }
