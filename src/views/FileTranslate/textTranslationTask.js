export function startTextTranslationTask(taskIdRef, controllerRef) {
  controllerRef.current?.abort();
  const controller = new AbortController();
  controllerRef.current = controller;
  const taskId = ++taskIdRef.current;

  // Cancellation keeps ownership for the last buffered progress and cleanup.
  // Replacing the file or releasing the controller also invalidates late callbacks.
  const isCurrent = () =>
    taskIdRef.current === taskId && controllerRef.current === controller;

  return {
    signal: controller.signal,
    isCurrent,
    canUpdate: () => isCurrent() && !controller.signal.aborted,
    release() {
      if (controllerRef.current === controller) controllerRef.current = null;
    },
  };
}
