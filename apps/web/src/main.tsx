import React from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router-dom";

import {
  App,
  InstructionNavigationProvider,
  RouteErrorPage,
} from "@openfox/app";

import "@openfox/app/styles.css";

const router = createBrowserRouter([
  {
    path: "*",
    errorElement: <RouteErrorPage />,
    element: (
      <InstructionNavigationProvider>
        <App />
      </InstructionNavigationProvider>
    ),
  },
]);

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {/* 禁用路由切换默认的 startTransition 延迟，避免切换会话后立即输入时草稿错写回旧会话 */}
    <RouterProvider router={router} useTransitions={false} />
  </React.StrictMode>,
);
