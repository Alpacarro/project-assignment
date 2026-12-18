import { Link } from "react-router-dom";

export function HomePage() {
  return (
    <main className="relative min-h-screen overflow-hidden p-6 md:p-10 bg-[#e9e9e6]">
      <section className="relative mx-auto flex max-w-5xl flex-col gap-6 rounded-3xl border-2 border-sdv-darkwood bg-sdv-lightwood p-6 md:p-10 panel-grid" style={{boxShadow: '6px 6px 0 rgba(0, 0, 0, 0.3)'}}>
        <header className="motion-rise">
          <h1 className="mt-4 font-pixel text-3xl font-semibold text-sdv-darkgrass md:text-4xl">
            Hardware Inventory Simulation System
          </h1>
          <p className="mt-4 max-w-2xl text-sm text-sdv-darkwood md:text-base font-body">
            Simulate storage and retrieval workflows in mobile-cabinet hardware rooms. Start with project
            management or build reusable templates.
          </p>
        </header>

        <div className="grid gap-5 md:grid-cols-2">
          <Link
            to="/projects"
            className="group rounded-3xl p-8 text-sdv-darkgrass shadow-md transition duration-100 hover:translate-y-[-2px]"
            style={{
              border: '2px solid #2b2b2b',
              backgroundColor: '#e4b83e',
              boxShadow: '4px 4px 0 rgba(0, 0, 0, 0.3)'
            }}
          >
            <h2 className="font-pixel text-xl" style={{fontFamily: "'Press Start 2P', cursive", fontSize: '16px'}}>My Projects</h2>
          </Link>

          <Link
            to="/elements"
            className="group rounded-3xl p-8 text-sdv-darkgrass shadow-md transition duration-100 hover:translate-y-[-2px]"
            style={{
              border: '2px solid #2b2b2b',
              backgroundColor: '#e4b83e',
              boxShadow: '4px 4px 0 rgba(0, 0, 0, 0.3)'
            }}
          >
            <h2 className="font-pixel text-xl" style={{fontFamily: "'Press Start 2P', cursive", fontSize: '16px'}}>Library</h2>
          </Link>
        </div>
      </section>
    </main>
  );
}
