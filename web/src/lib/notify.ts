import { toast } from "sonner"

import { ApiError } from "@/lib/api"
import { t } from "@/i18n"

/**
 * What a write says when it is done (033 decision 253, review C-1).
 *
 * Success is a toast. Failure is a toast too, unless it belongs to one field of
 * a form -- that one stays beside the field, where the person is looking. The
 * message of a refusal is the server's, already in the reader's language; an
 * error with no message of its own (a dropped connection, a bug) gets the
 * generic one rather than whatever English the runtime put in it.
 */
export function errorText(e: unknown): string {
  return e instanceof ApiError ? e.message : t.common.error
}

export const notify = {
  success: (message: string) => {
    toast.success(message)
  },
  error: (e: unknown) => {
    toast.error(errorText(e))
  },
}
