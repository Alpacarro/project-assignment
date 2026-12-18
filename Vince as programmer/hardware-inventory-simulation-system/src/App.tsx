import { Navigate, Route, Routes } from "react-router-dom";
import { HomePage } from "./pages/HomePage";
import { MyProjectsPage } from "./pages/MyProjectsPage";
import { ProjectWorkspacePage } from "./pages/ProjectWorkspacePage";
import { ProjectTaskPage } from "./pages/ProjectTaskPage";
import { ElementLibraryPage } from "./pages/ElementLibraryPage";

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/projects" element={<MyProjectsPage />} />
      <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
      <Route path="/projects/:projectId/tasks" element={<ProjectTaskPage />} />
      <Route path="/elements" element={<ElementLibraryPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
