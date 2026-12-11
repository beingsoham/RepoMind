import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router";
import "./index.css";
import { RepoProvider } from "./lib/repo";
import { Home } from "./pages/Home";
import { AllTools, CategoryPage, NotFound, SavedList, ToolPage } from "./pages/Pages";

if (localStorage.getItem("repomind:theme") === "light") document.documentElement.classList.add("light");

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
          <Route path="/:categoryId" element={<CategoryPage />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </BrowserRouter>
    </RepoProvider>
  </StrictMode>,
);
