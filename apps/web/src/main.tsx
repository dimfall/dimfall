import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { watchConnection } from "./app/connection.ts";
import { queryClient, restoreCache } from "./app/query.ts";
import { router } from "./app/router.tsx";
import { registerMutationDefaults } from "./features/tracking/mutations.ts";
import { getLocale } from "./i18n.ts";
import { applyMotionPreference } from "./platform/index.ts";
import "./styles/app.css";

const root = document.getElementById("root");
if (!root) throw new Error("#root is missing");
document.documentElement.lang = getLocale();
// Reduced motion chosen in the app itself (Settings), on top of the device's setting.
applyMotionPreference();

// The functions behind queued writes must exist before the saved queue is restored.
registerMutationDefaults(queryClient);
watchConnection();
void restoreCache(queryClient);

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
