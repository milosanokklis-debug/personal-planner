import { TasksSkeleton } from "@/components/life/tasks-view";

export default function TasksLoading() {
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 p-4 md:p-6">
      <TasksSkeleton />
    </main>
  );
}
