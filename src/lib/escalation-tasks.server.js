// Reading the current state of escalated tasks, by id, for history and analytics. Server only.

/** The workspace's tasks with these ids, a batch at a time. A task that can't be found was deleted. */
export async function loadTasks(entities, tenantId, ids) {
  const tasks = new Map();
  const unique = [...new Set(ids)];
  for (let i = 0; i < unique.length; i += 25) {
    const found = await Promise.all(unique.slice(i, i + 25).map((t) => entities.Task.get(t).catch(() => null)));
    for (const t of found) if (t && t.tenant_id === tenantId) tasks.set(t.id, t);
  }
  return tasks;
}
