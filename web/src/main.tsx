import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router";
import "./index.css";
import { RepoProvider } from "./lib/repo";
import { Home } from "./pages/Home";
import { AllTools, CategoryPage, NotFound, SavedList, ToolPage } from "./pages/Pages";

import { resolvedTheme } from "./lib/prefs";
import { About, Contact, Privacy, Settings } from "./pages/Info";

// Apply the saved theme before first paint ("system" follows the OS).
document.documentElement.classList.add(resolvedTheme() === "light" ? "light" : "dark");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RepoProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/tools" element={<AllTools />} />
          <Route path="/tools/:toolId" element={<ToolPage />} />
          <Route path="/favorites" element={<SavedList kind="favorites" />} />
          <Route path="/recent" element={<SavedList kind="recent" />} />
          <Route path="/about" element={<About />} />
          <Route path="/contact" element={<Contact />} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/:categoryId" element={<CategoryPage />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </BrowserRouter>
    </RepoProvider>
  </StrictMode>,
);
