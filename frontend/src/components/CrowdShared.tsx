import { useEffect, useState } from 'react';
import { ApiError } from '../api/client';

/** Formats an unknown error into a display string that always includes the server error code. */
export function formatErrorText(error: unknown): string {
  if (error instanceof ApiError) {
    return `${error.code}: ${error.message}`;
  }
  return error instanceof Error ? error.message : String(error);
}

/** Accessible alert toast surfacing API error codes and messages. */
export function ErrorToast({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <div className="crowd-toast" role="alert">
      {formatErrorText(error)}
    </div>
  );
}

/** Hook for tab-scoped data fetching and optional polling while mounted. */
export function usePanelData<T>(load: () => Promise<T>, interval = 0) {
  const [snapshot, setSnapshot] = useState<{
    load: typeof load;
    data?: T;
    error?: unknown;
  }>();

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function run() {
      if (typeof document !== 'undefined' && document.hidden && interval > 0) {
        timer = setTimeout(() => {
          void run();
        }, interval);
        return;
      }
      try {
        const data = await load();
        if (active) setSnapshot({ load, data });
      } catch (error) {
        if (active) setSnapshot({ load, error });
      } finally {
        if (active && interval > 0) {
          timer = setTimeout(() => {
            void run();
          }, interval);
        }
      }
    }

    void run();
    return () => {
      active = false;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [load, interval]);

  return snapshot?.load === load ? snapshot : {};
}
