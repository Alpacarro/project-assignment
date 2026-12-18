import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useAppStore } from "@/store/useAppStore";

export function ProjectTaskPage() {
  const { projectId = "" } = useParams();
  const [selectedOperatorId, setSelectedOperatorId] = useState("");
  const [selectedCabinetId, setSelectedCabinetId] = useState("");
  const [selectedShelfId, setSelectedShelfId] = useState("");
  const [selectedHardwareId, setSelectedHardwareId] = useState("");
  const [dropOffDestination, setDropOffDestination] = useState("Exit Point");

  const { projects, selectedProjectId, workspaces, openProject, addTaskStep, deleteTaskStep, clearTaskPlan } = useAppStore();

  useEffect(() => {
    if (projectId && selectedProjectId !== projectId) {
      openProject(projectId);
    }
  }, [openProject, projectId, selectedProjectId]);

  const selectedProject = useMemo(
    () => projects.find((project) => project.id === projectId) ?? null,
    [projectId, projects]
  );
  const selectedWorkspace = useMemo(
    () => (projectId ? workspaces[projectId] ?? null : null),
    [projectId, workspaces]
  );

  const operators = selectedWorkspace?.operators ?? [];
  const cabinets = selectedWorkspace?.cabinets ?? [];
  const taskSteps = [...(selectedWorkspace?.taskPlan.steps ?? [])].sort((a, b) => a.sequence - b.sequence);

  const shelves = useMemo(() => {
    const cabinet = cabinets.find((item) => item.id === selectedCabinetId);
    return cabinet?.shelves ?? [];
  }, [cabinets, selectedCabinetId]);

  const hardwareList = useMemo(() => {
    const shelf = shelves.find((item) => item.id === selectedShelfId);
    return shelf?.hardware ?? [];
  }, [selectedShelfId, shelves]);

  useEffect(() => {
    if (operators.length > 0 && !operators.some((item) => item.id === selectedOperatorId)) {
      setSelectedOperatorId(operators[0].id);
    }
  }, [operators, selectedOperatorId]);

  useEffect(() => {
    if (cabinets.length > 0 && !cabinets.some((item) => item.id === selectedCabinetId)) {
      setSelectedCabinetId(cabinets[0].id);
    }
  }, [cabinets, selectedCabinetId]);

  useEffect(() => {
    if (shelves.length > 0 && !shelves.some((item) => item.id === selectedShelfId)) {
      setSelectedShelfId(shelves[0].id);
    }
  }, [selectedShelfId, shelves]);

  useEffect(() => {
    if (hardwareList.length > 0 && !hardwareList.some((item) => item.id === selectedHardwareId)) {
      setSelectedHardwareId(hardwareList[0].id);
    }
  }, [hardwareList, selectedHardwareId]);

  const addStep = () => {
    if (!projectId || !selectedOperatorId || !selectedCabinetId || !selectedShelfId || !selectedHardwareId) {
      return;
    }

    addTaskStep(projectId, {
      sequence: taskSteps.length + 1,
      operatorId: selectedOperatorId,
      cabinetId: selectedCabinetId,
      shelfId: selectedShelfId,
      hardwareId: selectedHardwareId,
      dropOffDestination: dropOffDestination.trim() || "Exit Point"
    });
  };

  if (!projectId || !selectedProject || !selectedWorkspace) {
    return (
      <main className="min-h-screen p-6 md:p-10 bg-white">
        <section className="mx-auto max-w-3xl rounded-3xl border-0 bg-white p-6 shadow-none backdrop-blur-none md:p-8">
          <h1 className="font-heading text-3xl text-steel-900">Task Page Not Available</h1>
          <p className="mt-2 text-sm text-steel-700">Project was not found.</p>
          <Link to="/projects" className="mt-4 inline-flex rounded-xl border border-steel-300 px-4 py-2 text-sm text-steel-700 hover:bg-steel-50">
            Back to My Projects
          </Link>
        </section>
      </main>
    );
  }

  return (
    <main className="min-h-screen p-6 md:p-10 bg-white">
      <section className="mx-auto flex max-w-5xl flex-col gap-6 rounded-3xl border-0 bg-white p-6 shadow-none backdrop-blur-none md:p-8">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-heading text-3xl text-steel-900">Set Task</h1>
            <p className="mt-1 text-sm text-steel-700">{selectedProject.name}: define ordered run steps for operator retrieval actions.</p>
          </div>
          <div className="flex gap-2">
            <Link to={`/projects/${projectId}`} className="rounded-xl border border-steel-300 px-4 py-2 text-sm text-steel-700 hover:bg-steel-50">Back to Workspace</Link>
            <button type="button" onClick={() => clearTaskPlan(projectId)} className="rounded-xl border border-red-300 px-4 py-2 text-sm text-red-700 hover:bg-red-50">Clear All Steps</button>
          </div>
        </header>

        <section className="rounded-2xl border border-steel-100 bg-white p-5 shadow-panel">
          <h2 className="font-heading text-xl text-steel-900">Add Step</h2>
          <div className="mt-4 grid gap-3 md:grid-cols-3">
            <label className="text-xs text-steel-700">Operator<select value={selectedOperatorId} onChange={(event) => setSelectedOperatorId(event.target.value)} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm">{operators.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            <label className="text-xs text-steel-700">Cabinet<select value={selectedCabinetId} onChange={(event) => setSelectedCabinetId(event.target.value)} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm">{cabinets.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            <label className="text-xs text-steel-700">Shelf<select value={selectedShelfId} onChange={(event) => setSelectedShelfId(event.target.value)} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm">{shelves.map((item) => <option key={item.id} value={item.id}>Level {item.level}</option>)}</select></label>
            <label className="text-xs text-steel-700">Hardware<select value={selectedHardwareId} onChange={(event) => setSelectedHardwareId(event.target.value)} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm">{hardwareList.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            <label className="text-xs text-steel-700">Drop-off Destination<input value={dropOffDestination} onChange={(event) => setDropOffDestination(event.target.value)} placeholder="Exit Point" className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm" /></label>
          </div>
          <button type="button" onClick={addStep} className="mt-4 rounded-xl bg-steel-700 px-4 py-2 text-sm font-medium text-white hover:bg-steel-800">Add Task Step</button>
        </section>

        <section className="rounded-2xl border border-steel-100 bg-white p-5 shadow-panel">
          <h2 className="font-heading text-xl text-steel-900">Task Plan</h2>
          <div className="mt-4 space-y-3">
            {taskSteps.length === 0 && (
              <p className="rounded-xl border border-dashed border-steel-300 p-4 text-sm text-steel-600">No task steps yet.</p>
            )}

            {taskSteps.length > 0 && (
              <div className="hidden rounded-xl border border-steel-200 bg-steel-50 px-4 py-3 text-xs font-semibold uppercase tracking-[0.08em] text-steel-600 lg:grid lg:grid-cols-[84px_1.1fr_1.3fr_1.3fr_0.9fr_1.2fr_90px] lg:gap-3">
                <span>Step</span>
                <span>Operator</span>
                <span>Required Hardware</span>
                <span>Cabinet Location</span>
                <span>Shelf Level</span>
                <span>Drop-off Destination</span>
                <span>Action</span>
              </div>
            )}

            {taskSteps.map((step) => {
              const operator = operators.find((item) => item.id === step.operatorId);
              const cabinet = cabinets.find((item) => item.id === step.cabinetId);
              const shelf = cabinet?.shelves.find((item) => item.id === step.shelfId);
              const hardware = shelf?.hardware.find((item) => item.id === step.hardwareId);
              const cabinetLocation = cabinet ? `${cabinet.name} (${Math.round(cabinet.x)}, ${Math.round(cabinet.y)})` : "Missing";
              const requiredHardware = hardware?.name ?? "Missing";

              return (
                <article key={step.id} className="rounded-xl border border-steel-100 bg-steel-50 p-4 lg:grid lg:grid-cols-[84px_1.1fr_1.3fr_1.3fr_0.9fr_1.2fr_90px] lg:items-center lg:gap-3">
                  <div className="flex items-center justify-between gap-2 lg:block">
                    <p className="font-semibold text-steel-900">Step {step.sequence}</p>
                    <button type="button" onClick={() => deleteTaskStep(projectId, step.id)} className="rounded-lg border border-red-300 px-3 py-1 text-xs text-red-700 hover:bg-red-50">Delete</button>
                  </div>
                  <p className="mt-2 text-sm text-steel-700 lg:mt-0">{operator?.name ?? "Missing"}</p>
                  <p className="text-sm text-steel-700">{requiredHardware}</p>
                  <p className="text-sm text-steel-700">{cabinetLocation}</p>
                  <p className="text-sm text-steel-700">{shelf ? `Level ${shelf.level}` : "Missing"}</p>
                  <p className="text-sm text-steel-700">{step.dropOffDestination || "Exit Point"}</p>
                  <div className="hidden lg:block" />
                </article>
              );
            })}
          </div>
        </section>
      </section>
    </main>
  );
}
