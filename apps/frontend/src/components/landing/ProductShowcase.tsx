import {
  Calendar,
  History,
  Kanban,
  MessageSquare,
  Wifi,
} from "lucide-react";

interface PreviewIssue {
  title: string;
  priority: "URGENT" | "HIGH" | "MEDIUM" | "LOW";
  priorityClass: string;
  label?: { name: string; colorClass: string };
  comments: number;
  due?: string;
  initials: string;
  draggingBy?: string;
}

const PREVIEW_COLUMNS: Array<{
  title: string;
  issues: PreviewIssue[];
}> = [
  {
    title: "To Do",
    issues: [
      {
        title: "Configure workspace role permissions",
        priority: "HIGH",
        priorityClass: "bg-amber-100 text-amber-800",
        label: {
          name: "Security",
          colorClass: "bg-indigo-50 text-indigo-700 border-indigo-200",
        },
        comments: 3,
        due: "Dec 20",
        initials: "PV",
      },
      {
        title: "Invite engineering teammates via email link",
        priority: "MEDIUM",
        priorityClass: "bg-sky-100 text-sky-700",
        label: {
          name: "Team",
          colorClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
        },
        comments: 1,
        initials: "AK",
      },
    ],
  },
  {
    title: "In Progress",
    issues: [
      {
        title: "Broadcast cross-column card moves over WebSockets",
        priority: "URGENT",
        priorityClass: "bg-rose-100 text-rose-700",
        label: {
          name: "Realtime",
          colorClass: "bg-violet-50 text-violet-700 border-violet-200",
        },
        comments: 5,
        due: "Today",
        initials: "SR",
        draggingBy: "Sam",
      },
      {
        title: "Filter board issues by label and assignee",
        priority: "LOW",
        priorityClass: "bg-slate-100 text-slate-600",
        comments: 2,
        initials: "PV",
      },
    ],
  },
  {
    title: "Done",
    issues: [
      {
        title: "Verify signup OTP & rotate refresh session",
        priority: "HIGH",
        priorityClass: "bg-amber-100 text-amber-800",
        label: {
          name: "Auth",
          colorClass: "bg-amber-50 text-amber-700 border-amber-200",
        },
        comments: 4,
        initials: "AK",
      },
    ],
  },
];

export default function ProductShowcase() {
  return (
    <section id="preview" className="pb-16 sm:pb-24">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
          {/* Mock App Header Bar matching FlowBoard's actual BoardPage */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
            <div className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-600 text-white">
                <Kanban className="h-3.5 w-3.5" />
              </span>
              <span className="text-sm font-bold text-slate-900">
                Product Launch
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700">
                <Wifi className="h-3 w-3" />
                connected
              </span>
            </div>

            <div className="flex items-center gap-3">
              {/* Online Presence Avatars */}
              <div className="flex -space-x-1.5">
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-indigo-600 text-[10px] font-semibold text-white ring-2 ring-white">
                  PV
                </span>
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-emerald-600 text-[10px] font-semibold text-white ring-2 ring-white">
                  SR
                </span>
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-amber-600 text-[10px] font-semibold text-white ring-2 ring-white">
                  AK
                </span>
              </div>

              <span className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600">
                <History className="h-3.5 w-3.5" />
                Activity
              </span>
            </div>
          </div>

          {/* Board Columns */}
          <div className="grid gap-4 bg-slate-100/80 p-4 sm:grid-cols-3 sm:p-6">
            {PREVIEW_COLUMNS.map((col) => (
              <div
                key={col.title}
                className="flex flex-col rounded-2xl border border-slate-200/80 bg-slate-200/60 p-3"
              >
                <div className="mb-3 flex items-center justify-between px-1">
                  <span className="text-xs font-semibold text-slate-800">
                    {col.title}
                  </span>
                  <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-500">
                    {col.issues.length}
                  </span>
                </div>

                <div className="space-y-2.5">
                  {col.issues.map((issue) => (
                    <div
                      key={issue.title}
                      className={`rounded-xl border bg-white p-3 shadow-sm ${
                        issue.draggingBy
                          ? "border-indigo-400 ring-2 ring-indigo-200"
                          : "border-slate-200"
                      }`}
                    >
                      {issue.draggingBy && (
                        <p className="mb-1.5 text-[10px] font-semibold text-indigo-600">
                          {issue.draggingBy} is moving this card...
                        </p>
                      )}

                      <p className="text-xs font-semibold leading-snug text-slate-900">
                        {issue.title}
                      </p>

                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${issue.priorityClass}`}
                        >
                          {issue.priority}
                        </span>
                        {issue.label && (
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${issue.label.colorClass}`}
                          >
                            {issue.label.name}
                          </span>
                        )}
                      </div>

                      <div className="mt-3 flex items-center justify-between text-[11px] text-slate-400">
                        <div className="flex items-center gap-2.5">
                          {issue.due && (
                            <span className="inline-flex items-center gap-1">
                              <Calendar className="h-3 w-3" />
                              {issue.due}
                            </span>
                          )}
                          <span className="inline-flex items-center gap-1">
                            <MessageSquare className="h-3 w-3" />
                            {issue.comments}
                          </span>
                        </div>
                        <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-slate-800 text-[9px] font-semibold text-white">
                          {issue.initials}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
