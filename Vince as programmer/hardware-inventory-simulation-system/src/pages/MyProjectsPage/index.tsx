import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Home } from "lucide-react";
import { parseSnapshot } from "@/services/projectFileService";
import { useAppStore } from "@/store/useAppStore";
import { formatDate } from "@/utils/date";

export function MyProjectsPage() {
  const navigate = useNavigate();
  const [statusMessage, setStatusMessage] = useState("");
  const [projectSearch, setProjectSearch] = useState("");
  const [showAddProjectModal, setShowAddProjectModal] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [renameProjectName, setRenameProjectName] = useState("");
  const [activeProjectMenuId, setActiveProjectMenuId] = useState<string | null>(null);

  const {
    projects,
    createProject,
    openProject,
    renameProject,
    deleteProject,
    duplicateProject,
    exportSnapshot,
    importSnapshot
  } = useAppStore();

  const filteredProjects = useMemo(() => {
    const keyword = projectSearch.trim().toLowerCase();
    if (!keyword) {
      return projects;
    }
    return projects.filter((project) => project.name.toLowerCase().includes(keyword));
  }, [projects, projectSearch]);

  const onCreateProject = () => {
    const name = newProjectName.trim();
    if (!name) {
      return;
    }

    createProject(name);
    setNewProjectName("");
    setShowAddProjectModal(false);
  };

  const onRenameProject = () => {
    if (!editingProjectId) {
      return;
    }

    const name = renameProjectName.trim();
    if (!name) {
      return;
    }

    renameProject(editingProjectId, name);
    setEditingProjectId(null);
    setRenameProjectName("");
  };

  const openProjectWorkspace = (projectId: string) => {
    openProject(projectId);
    navigate(`/projects/${projectId}`);
  };

  const saveProjectFile = async () => {
    if (!window.desktopApp) {
      setStatusMessage("Desktop bridge unavailable. Run in desktop mode to save project files.");
      return;
    }

    const snapshot = exportSnapshot();
    const result = await window.desktopApp.saveProjectFile(snapshot);

    if (result.canceled) {
      setStatusMessage("Save canceled.");
      return;
    }

    setStatusMessage(`Saved project data to ${result.filePath}`);
  };

  const openProjectFile = async () => {
    if (!window.desktopApp) {
      setStatusMessage("Desktop bridge unavailable. Run in desktop mode to open project files.");
      return;
    }

    const result = await window.desktopApp.openProjectFile();

    if (result.canceled || !result.text) {
      setStatusMessage("Open canceled.");
      return;
    }

    try {
      const snapshot = parseSnapshot(result.text);
      importSnapshot(snapshot);
      setStatusMessage(`Opened project data from ${result.filePath}`);
    } catch {
      setStatusMessage("Failed to open file: invalid project file format.");
    }
  };

  return (
    <main className="min-h-screen p-6 md:p-10 bg-[#e9e9e6]">
      <section className="mx-auto flex max-w-5xl flex-col gap-6 rounded-3xl border-2 border-sdv-darkwood bg-sdv-lightwood p-6 md:p-8" style={{boxShadow: '6px 6px 0 rgba(0, 0, 0, 0.3)'}}>
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-pixel text-2xl text-sdv-darkgrass">My Projects</h1>
            <p className="mt-1 text-sm text-sdv-darkwood font-body">Project list only. Click any project to jump into its dedicated workspace page.</p>
          </div>
          <Link to="/" className="link-button inline-flex items-center gap-2 rounded-xl border-2 border-sdv-darkwood px-4 py-2 text-sm text-sdv-darkwood hover:bg-sdv-lightgrass font-body" style={{backgroundColor: '#9fe7cb', boxShadow: '3px 3px 0 rgba(0, 0, 0, 0.2)'}}><Home size={16} />Back to Home</Link>
        </header>

        <section className="rounded-2xl border-2 border-sdv-darkwood bg-sdv-grass p-5" style={{boxShadow: '4px 4px 0 rgba(0, 0, 0, 0.2)'}}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button type="button" onClick={() => setShowAddProjectModal(true)} className="rounded-xl border-2 border-sdv-darkwood px-4 py-2 text-sm font-pixel text-sdv-darkwood" style={{backgroundColor: '#e4b83e', boxShadow: '3px 3px 0 rgba(0, 0, 0, 0.2)'}}>Add New Project</button>
            <input
              value={projectSearch}
              onChange={(event) => setProjectSearch(event.target.value)}
              placeholder="Search project..."
              className="w-full max-w-xs rounded-xl border-2 border-sdv-darkwood px-3 py-2 text-sm font-body"
              style={{backgroundColor: '#f5f5f0', boxShadow: '2px 2px 0 rgba(0, 0, 0, 0.1)'}}
            />
          </div>

          <div className="mt-4 grid gap-3">
            {filteredProjects.length === 0 && (
              <p className="rounded-xl border-2 border-dashed border-sdv-darkwood p-4 text-sm text-sdv-darkwood font-body">No matching projects.</p>
            )}

            {filteredProjects.map((project) => (
              <article
                key={project.id}
                onClick={() => openProjectWorkspace(project.id)}
                className="cursor-pointer rounded-xl border border-steel-100 bg-white p-4 transition hover:border-steel-300 hover:bg-steel-50"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="font-heading text-lg text-steel-900">{project.name}</h3>
                    <p className="text-xs text-steel-600">Created: {formatDate(new Date(project.createdDate))}</p>
                  </div>
                  <div className="relative">
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        setActiveProjectMenuId(activeProjectMenuId === project.id ? null : project.id);
                      }}
                      className="rounded-lg border border-steel-300 px-3 py-1 text-xs text-steel-700 hover:bg-steel-100"
                    >
                      Edit Project
                    </button>
                    {activeProjectMenuId === project.id && (
                      <div className="absolute right-0 top-9 z-10 min-w-[160px] rounded-lg border border-steel-200 bg-white p-1 shadow-lg">
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            setEditingProjectId(project.id);
                            setRenameProjectName(project.name);
                            setActiveProjectMenuId(null);
                          }}
                          className="block w-full rounded-md px-3 py-2 text-left text-xs text-steel-700 hover:bg-steel-100"
                        >
                          Rename Project
                        </button>
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            duplicateProject(project.id);
                            setActiveProjectMenuId(null);
                          }}
                          className="block w-full rounded-md px-3 py-2 text-left text-xs text-steel-700 hover:bg-steel-100"
                        >
                          Duplicate Project
                        </button>
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            deleteProject(project.id);
                            setActiveProjectMenuId(null);
                          }}
                          className="block w-full rounded-md px-3 py-2 text-left text-xs text-red-700 hover:bg-red-50"
                        >
                          Delete Project
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </article>
            ))}
          </div>
        </section>
      </section>

      {showAddProjectModal && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/30 p-4">
          <div className="w-full max-w-md rounded-2xl border border-steel-100 bg-white p-5 shadow-panel">
            <h3 className="font-heading text-xl text-steel-900">Add New Project</h3>
            <input
              value={newProjectName}
              onChange={(event) => setNewProjectName(event.target.value)}
              placeholder="Project name"
              className="mt-3 w-full rounded-xl border border-steel-200 px-3 py-2 text-sm"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setShowAddProjectModal(false)} className="rounded-lg border border-steel-300 px-4 py-2 text-sm text-steel-700">Cancel</button>
              <button type="button" onClick={onCreateProject} className="rounded-lg bg-steel-700 px-4 py-2 text-sm font-medium text-white">Create</button>
            </div>
          </div>
        </div>
      )}

      {editingProjectId && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/30 p-4">
          <div className="w-full max-w-md rounded-2xl border border-steel-100 bg-white p-5 shadow-panel">
            <h3 className="font-heading text-xl text-steel-900">Rename Project</h3>
            <input
              value={renameProjectName}
              onChange={(event) => setRenameProjectName(event.target.value)}
              placeholder="Project name"
              className="mt-3 w-full rounded-xl border border-steel-200 px-3 py-2 text-sm"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setEditingProjectId(null)} className="rounded-lg border border-steel-300 px-4 py-2 text-sm text-steel-700">Cancel</button>
              <button type="button" onClick={onRenameProject} className="rounded-lg bg-steel-700 px-4 py-2 text-sm font-medium text-white">Save</button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
