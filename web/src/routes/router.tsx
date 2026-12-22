import { Navigate, type RouteObject } from "react-router"

import { AppShell } from "./AppShell"
import { Login } from "./Login"
import { NotFound, RouteError } from "./RouteError"

/**
 * Management pages are lazy so they stay out of the initial chunk, which the
 * constitution caps at 500KB gzip.
 */
// The table only. main.tsx builds the browser router from it; a test builds a
// memory router from the same table, so what it exercises is what ships.
export const routes: RouteObject[] = [
  { path: "/login", Component: Login, errorElement: <RouteError /> },
  {
    path: "/",
    Component: AppShell,
    // For a failure in the shell itself. Everything below is caught one level
    // down, inside the shell, so the navigation stays on screen.
    errorElement: <RouteError />,
    children: [
      {
        // Pathless: it only catches (W-6, 033 decision 264). A page that
        // throws, or whose chunk is gone after a redeploy, shows a sentence
        // and a reload button in the content column, not React Router's
        // developer screen in place of the whole app.
        errorElement: <RouteError />,
        children: [
      { index: true, lazy: async () => ({ Component: (await import("./Overview")).Overview }) },
      {
        path: "assets",
        lazy: async () => ({ Component: (await import("./Assets")).Assets }),
      },
      {
        // A page, not a child rendering as a dialog over the list (022 replaces
        // decision 89). The dialog existed to keep the list -- and therefore
        // its filters -- alive behind it; the filters live in the address bar
        // instead, and the detail carries them so it can hand them back. What
        // the dialog cost was the whole timeline: forty events do not fit in a
        // box, so they needed a second page. A page has room, so that page is
        // gone too.
        path: "assets/:id",
        lazy: async () => ({ Component: (await import("./AssetDetail")).AssetDetail }),
      },
      // Two paths, one component. Not a parent with an <Outlet />: the tree
      // has to stay put while the right pane changes, and splitting it across
      // a route boundary would mean the search term, the category list and the
      // selection all live above a child that needs all three -- the shape 016
      // decision 107 warns about.
      { path: "categories", lazy: async () => ({ Component: (await import("./Categories")).Categories }) },
      { path: "categories/:id", lazy: async () => ({ Component: (await import("./Categories")).Categories }) },
      // Fields and their groups on one page, models under their vendors on
      // another (025). Both were two tabs; both are one thing seen from two
      // sides, and the tab hid the side you were not on.
      { path: "fields", lazy: async () => ({ Component: (await import("./Fields")).Fields }) },
      { path: "fields/:id", lazy: async () => ({ Component: (await import("./Fields")).Fields }) },
      { path: "models", lazy: async () => ({ Component: (await import("./Models")).Models }) },
      { path: "models/:id", lazy: async () => ({ Component: (await import("./Models")).Models }) },
      // Redirects, not pages. 025 merged both pairs into one master-detail
      // page each; these two addresses are in people's bookmarks and in the
      // internal notes, and a 404 there teaches nothing.
      { path: "models/vendors", element: <Navigate to="/models" replace /> },
      { path: "fields/groups", element: <Navigate to="/fields" replace /> },
      { path: "statuses", lazy: async () => ({ Component: (await import("./Statuses")).Statuses }) },
      { path: "holders", lazy: async () => ({ Component: (await import("./Holders")).Holders }) },
      // Same component as /holders, not a child route: the rail has to stay on
      // screen, and splitting the two panes across a route boundary would mean
      // sharing the search term, the list and the selection across it (016
      // decision 107).
      { path: "holders/:id", lazy: async () => ({ Component: (await import("./Holders")).Holders }) },
      { path: "roles", lazy: async () => ({ Component: (await import("./Roles")).Roles }) },
      { path: "audit", lazy: async () => ({ Component: (await import("./Audit")).Audit }) },
      {
        // Its own route, not a tab over /audit: both lists filter and both
        // page, and two of those behind one address trample each other's
        // query string (016, decision 107).
        path: "audit/transfers",
        lazy: async () => ({ Component: (await import("./TransferAudit")).TransferAudit }),
      },
      { path: "users", lazy: async () => ({ Component: (await import("./Users")).Users }) },
          // Anything else is a page that is not there -- said inside the app,
          // with a way back to the overview.
          { path: "*", Component: NotFound },
        ],
      },
    ],
  },
]
