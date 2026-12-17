// Moved out of index.html so the page works under a CSP that allows scripts
// from this origin only (decision 239).
// The page is served from the application's own origin, so it can read
// the session token the app stored and sign every "Try it out" with it.
// Without this, every call from here would be a 401 and the button would
// be decoration.
window.ui = SwaggerUIBundle({
  url: "/api/openapi.yaml",
  dom_id: "#swagger-ui",
  presets: [SwaggerUIBundle.presets.apis, SwaggerUIStandalonePreset],
  layout: "BaseLayout",
  deepLinking: true,
  persistAuthorization: true,
  requestInterceptor: function (req) {
    try {
      var token = localStorage.getItem("nexus.token")
      if (token && !req.headers.Authorization) {
        req.headers.Authorization = "Bearer " + JSON.parse(token === null ? "null" : '"' + token + '"')
      }
    } catch (e) {
      // A browser with no storage: the Authorize button still works.
    }
    return req
  },
})
