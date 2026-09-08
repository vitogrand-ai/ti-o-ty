import {
  MutationCache,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AppErrorBoundary } from "./components/AppErrorBoundary";
import { Toaster } from "./components/Toaster";
import { ApiError } from "./lib/api";
import { AuthProvider, useAuth } from "./lib/auth";
import { installDemoApi } from "./lib/demo";
import { toast } from "./lib/toast";
import { LoginPage } from "./pages/LoginPage";
import { router } from "./router";
import "./styles.css";

// Демо-сборка для статического хостинга: /api/* отвечает из снапшота
if (import.meta.env.VITE_DEMO === "1") installDemoApi();

const queryClient = new QueryClient({
  // Любая упавшая мутация показывает тост — ошибки действий не молчат.
  mutationCache: new MutationCache({
    onError: (err) => {
      const msg =
        err instanceof ApiError
          ? err.message
          : "Не удалось выполнить действие. Попробуйте ещё раз.";
      toast(msg, "error");
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

// Гейт: без авторизации показываем экран входа, иначе — приложение.
function AuthGate() {
  const { user } = useAuth();
  if (!user) return <LoginPage />;
  return <RouterProvider router={router} />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <AuthGate />
        </AuthProvider>
        <Toaster />
      </QueryClientProvider>
    </AppErrorBoundary>
  </StrictMode>,
);
