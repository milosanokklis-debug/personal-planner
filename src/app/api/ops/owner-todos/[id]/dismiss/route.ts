import { ownerTodoRoute } from "@/lib/ops/owner-todo-route";

/** Drop an owner to-do; the job's result becomes `cannot_verify`. */
export const POST = ownerTodoRoute((c, id) => c.dismissOwnerTodo(id));
