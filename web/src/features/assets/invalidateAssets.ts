import type { QueryClient } from "@tanstack/react-query"

/**
 * Everything that counts or lists devices, after a write that adds, removes
 * or moves any (review W-3).
 *
 * The list and the overview are kept fresh for 30 s and do not refetch on
 * window focus, so whichever of them a write forgot stayed wrong for that long:
 * an import left the asset list without the devices just imported, and every
 * create, delete and transfer left the overview's numbers and the rails'
 * counts where they were. One list, the way invalidateSchema is one list for
 * the schema, so the next write cannot forget a different one.
 */
export function invalidateAssets(queryClient: QueryClient) {
  return Promise.all(
    [
      "assets", "asset", "transfers", "timeline", "overview",
      "category-counts", "holder-counts", "model-counts",
    ].map((key) => queryClient.invalidateQueries({ queryKey: [key] })),
  )
}
