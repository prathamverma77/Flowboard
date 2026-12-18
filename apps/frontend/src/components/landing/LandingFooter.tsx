import { Kanban } from "lucide-react";

export default function LandingFooter() {
  return (
    <footer className="border-t border-slate-200 bg-slate-50 py-8">
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-4 text-xs text-slate-500 sm:flex-row sm:px-6">
        <div className="flex items-center gap-2 font-semibold text-slate-700">
          <span className="flex h-6 w-6 items-center justify-center rounded-md bg-indigo-600 text-white">
            <Kanban className="h-3.5 w-3.5" />
          </span>
          FlowBoard
        </div>

        <p>
          Built by{" "}
          <a
            href="https://pratham-portfolio-sooty.vercel.app/"
            target="_blank"
            rel="noreferrer"
            className="font-medium text-indigo-600 hover:text-indigo-700"
          >
            Pratham Verma
          </a>
        </p>
      </div>
    </footer>
  );
}
