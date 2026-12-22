import { ArrowClockwise, Compass, WarningCircle } from "@phosphor-icons/react"
import { Link, isRouteErrorResponse, useRouteError } from "react-router"

import { t } from "@/i18n"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"

/**
 * A page's code could not be loaded. After a redeploy the chunk names an open
 * tab knows are gone from the server, so the next page it opens fails to
 * import -- each browser words that differently, and none of them helpfully.
 */
function isLostChunk(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "")
  return /dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError|Loading chunk/i.test(
    message,
  )
}

/** The way out of a page that is not there: the overview. */
export function NotFound() {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Compass />
        </EmptyMedia>
        <EmptyTitle>
          <h1>{t.routeError.notFound}</h1>
        </EmptyTitle>
        <EmptyDescription>{t.routeError.notFoundHint}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button asChild variant="outline">
          <Link to="/">{t.routeError.home}</Link>
        </Button>
      </EmptyContent>
    </Empty>
  )
}

/**
 * What a route shows when it throws (W-6, 033 decision 264), instead of React
 * Router's developer screen.
 *
 * Three cases, because they ask three different things of the reader: a page
 * that is not there (go elsewhere), a page whose code was replaced by a
 * redeploy (reload -- nothing is wrong), and anything else (reload, and if it
 * persists it is a bug; the message is shown small, for the report).
 */
export function RouteError() {
  const error = useRouteError()

  if (isRouteErrorResponse(error) && error.status === 404) return <NotFound />

  const lost = isLostChunk(error)
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          {lost ? <ArrowClockwise /> : <WarningCircle />}
        </EmptyMedia>
        <EmptyTitle>
          <h1>{lost ? t.routeError.updated : t.routeError.broken}</h1>
        </EmptyTitle>
        <EmptyDescription>
          {lost ? t.routeError.updatedHint : t.routeError.brokenHint}
        </EmptyDescription>
        {!lost && error instanceof Error && (
          <p className="text-neutral-500 font-mono text-xs break-all">{error.message}</p>
        )}
      </EmptyHeader>
      <EmptyContent>
        <Button onClick={() => window.location.reload()}>
          <ArrowClockwise />
          {t.routeError.reload}
        </Button>
      </EmptyContent>
    </Empty>
  )
}
