import { ownerTodoRoute } from "@/lib/ops/owner-todo-route";

/** Tick an owner to-do; the Taskmaster then tests the job again. */
export const POST = ownerTodoRoute((c, id) => c.completeOwnerTodo(id));
