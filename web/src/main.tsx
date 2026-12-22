import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { RouterProvider, createBrowserRouter } from "react-router"
import { QueryClientProvider } from "@tanstack/react-query"

import "./index.css"
import { routes } from "./routes/router"
import { queryClient } from "./lib/queryClient"
import { AuthProvider } from "./features/auth/useAuth"
import { LanguageProvider } from "./i18n/useLanguage"
import { Toaster } from "./components/ui/sonner"

const router = createBrowserRouter(routes)

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      {/* Inside the query client: switching language clears the cache, so
          server-rendered strings do not survive the switch. */}
      <LanguageProvider>
        <AuthProvider>
          <RouterProvider router={router} />
          <Toaster />
        </AuthProvider>
      </LanguageProvider>
    </QueryClientProvider>
  </StrictMode>,
)
