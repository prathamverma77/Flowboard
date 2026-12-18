import {
  Building2,
  History,
  Kanban,
  KeyRound,
  ListChecks,
  Radio,
} from "lucide-react";

const FEATURES = [
  {
    icon: Building2,
    title: "Workspaces & Role-Based Teams",
    description:
      "Create isolated organizations, invite teammates via tokenized email links, manage OWNER / ADMIN / MEMBER roles, and transfer ownership cleanly.",
  },
  {
    icon: Kanban,
    title: "Collaborative Kanban Boards",
    description:
      "Organize work across customizable columns and reorder both cards and columns seamlessly using fractional indexing.",
  },
  {
    icon: Radio,
    title: "Real-Time Sync & Presence",
    description:
      "See who is currently viewing a board, watch live dragging and comment typing indicators, and receive instant board updates and notifications.",
  },
  {
    icon: ListChecks,
    title: "Tasks, Labels & Smart Filtering",
    description:
      "Assign teammates, set LOW to URGENT priorities and due dates, apply color-coded workspace labels, search tasks, and discuss in issue comments.",
  },
  {
    icon: History,
    title: "Board Activity History",
    description:
      "Keep a clear audit trail in the activity drawer tracking created issues, assignments, column moves, updates, and comments.",
  },
  {
    icon: KeyRound,
    title: "Secure Multi-Method Auth",
    description:
      "Sign up with 6-digit email OTP verification or Google OAuth, backed by rotating httpOnly refresh sessions and Redis-backed rate limiting.",
  },
];

const STACK_ITEMS = [
  "React 19 + TypeScript",
  "Express 5 REST API",
  "WebSockets + Redis Pub/Sub",
  "Prisma + PostgreSQL",
  "Redis Caching & Rate Limiting",
  "Docker Multi-Stage Containers",
];

export default function LandingFeatures() {
  return (
    <>
      <section id="features" className="border-t border-slate-200 bg-white py-16 sm:py-24">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="mx-auto max-w-2xl text-center">
            <h2 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
              Everything your team needs to track work cleanly
            </h2>
            <p className="mt-3 text-base text-slate-600">
              Built end-to-end with strict tenant isolation, live collaboration,
              and clean workflow controls.
            </p>
          </div>

          <div className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((feature) => {
              const Icon = feature.icon;
              return (
                <div
                  key={feature.title}
                  className="rounded-2xl border border-slate-200 bg-slate-50/50 p-6 transition hover:border-indigo-200 hover:bg-white hover:shadow-md"
                >
                  <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
                    <Icon className="h-5 w-5" />
                  </span>
                  <h3 className="mt-4 text-base font-semibold text-slate-900">
                    {feature.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">
                    {feature.description}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <section
        id="architecture"
        className="border-t border-slate-200 bg-slate-50 py-12"
      >
        <div className="mx-auto max-w-6xl px-4 text-center sm:px-6">
          <p className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
            Production Architecture
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
            {STACK_ITEMS.map((item) => (
              <span
                key={item}
                className="rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 shadow-xs"
              >
                {item}
              </span>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
