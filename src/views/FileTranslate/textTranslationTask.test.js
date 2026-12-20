import { startTextTranslationTask } from "./textTranslationTask";

test("cancellation stops new writes but keeps ownership until cleanup", () => {
  const controller = { current: null };
  const task = startTextTranslationTask({ current: 0 }, controller);
  expect(task.canUpdate()).toBe(true);

  controller.current.abort();
  expect(task.canUpdate()).toBe(false);
  expect(task.isCurrent()).toBe(true);

  task.release();
  expect(task.isCurrent()).toBe(false);
  expect(controller.current).toBeNull();
});

test("changing the task ID invalidates writes and cleanup even before abort", () => {
  const taskId = { current: 0 };
  const task = startTextTranslationTask(taskId, { current: null });
  taskId.current++;
  expect(task.signal.aborted).toBe(false);
  expect(task.canUpdate()).toBe(false);
  expect(task.isCurrent()).toBe(false);
});

test("a replaced task cannot release the next controller", () => {
  const taskId = { current: 0 };
  const controller = { current: null };
  const old = startTextTranslationTask(taskId, controller);
  const next = startTextTranslationTask(taskId, controller);

  expect(old.signal.aborted).toBe(true);
  expect(old.isCurrent()).toBe(false);
  old.release();
  expect(next.canUpdate()).toBe(true);
  expect(controller.current.signal).toBe(next.signal);
});
