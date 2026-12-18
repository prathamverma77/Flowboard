import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";

export default function LandingCTA({
  isAuthenticated,
}: {
  isAuthenticated: boolean;
}) {
  return (
    <section className="border-t border-slate-200 bg-white py-16 sm:py-20">
      <div className="mx-auto max-w-4xl px-4 sm:px-6">
        <div className="rounded-2xl bg-slate-900 px-6 py-12 text-center shadow-xl sm:px-12">
          <h2 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
            {isAuthenticated
              ? "Ready to jump back into your boards?"
              : "Start organizing your team's workflow today"}
          </h2>
          <p className="mx-auto mt-3 max-w-xl text-sm leading-relaxed text-slate-300 sm:text-base">
            {isAuthenticated
              ? "Your organizations, boards, and live updates are waiting right where you left them."
              : "Create an account in seconds, set up your organization workspace, and collaborate live with your team."}
          </p>

          <div className="mt-7 flex flex-col items-center justify-center gap-3 sm:flex-row">
            {isAuthenticated ? (
              <Link
                to="/orgs"
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-500 px-6 py-3 text-sm font-semibold text-white transition hover:bg-indigo-400 sm:w-auto"
              >
                Open Workspaces
                <ArrowRight className="h-4 w-4" />
              </Link>
            ) : (
              <>
                <Link
                  to="/signup"
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-500 px-6 py-3 text-sm font-semibold text-white transition hover:bg-indigo-400 sm:w-auto"
                >
                  Get Started Free
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  to="/signin"
                  className="inline-flex w-full items-center justify-center rounded-xl border border-slate-700 px-6 py-3 text-sm font-semibold text-slate-200 transition hover:bg-slate-800 sm:w-auto"
                >
                  Sign In
                </Link>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
