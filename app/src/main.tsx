import "./polyfills";
import { StrictMode, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Toaster } from "sonner";
import { MotionProvider } from "@/components/fallon/motion-provider";
import Landing from "@/pages/Landing";
import "./styles.css";
import "./app.css";

const ZaraApp = lazy(() => import("@/pages/zara/ZaraApp"));
const Sponsor = lazy(() => import("@/pages/sponsor/Sponsor"));
const Demo = lazy(() => import("@/pages/Demo"));
const Verify = lazy(() => import("@/pages/Verify"));
const SignIn = lazy(() => import("@/pages/SignIn"));
const Styleguide = lazy(() => import("@/pages/Styleguide"));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MotionProvider>
      <BrowserRouter>
        <Suspense fallback={<div className="app-bg" />}>
          <Routes>
            <Route path="/" element={<Landing />} />
            <Route path="/app/*" element={<ZaraApp />} />
            <Route path="/sponsor/*" element={<Sponsor />} />
            <Route path="/demo" element={<Demo />} />
            <Route path="/verify" element={<Verify />} />
            <Route path="/sign-in" element={<SignIn />} />
            <Route path="/styleguide" element={<Styleguide />} />
            <Route path="*" element={<Landing />} />
          </Routes>
        </Suspense>
        <Toaster position="top-center" richColors />
      </BrowserRouter>
    </MotionProvider>
  </StrictMode>,
);
