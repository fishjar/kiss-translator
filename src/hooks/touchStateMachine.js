import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  EVENT_KISS_INNER,
  MSG_TOUCH_TRANSLATE_MODE_SET,
  MSG_TOUCH_TRANSLATE_STATE,
} from "../config";
import { sendTabMsg } from "../libs/msg";
import { useMouseHoverSetting } from "./MouseHover";

const TRANSPORT_TIMEOUT_MS = 30000;

export const normalizeDirection = (mode, direction) =>
  mode === "swipe" && (direction === "left" || direction === "right")
    ? direction
    : null;

export function isValidTouchReply(action, args, result) {
  const value = result?.touchTranslate;
  if (!value || typeof value.mode !== "string") return false;
  if (action !== MSG_TOUCH_TRANSLATE_MODE_SET) return true;
  if (value.mode !== args?.mode) return false;
  if (args?.direction && value.direction !== args.direction) return false;
  return true;
}

const toState = (value) => ({
  mode: value.mode,
  direction: normalizeDirection(value.mode, value.direction),
  supported: Boolean(value.supported),
  blocked: Boolean(value.blocked),
});

export function useTouchState(processActions, { enabled = true } = {}) {
  const [state, setState] = useState(null);
  const [failed, setFailed] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const mountedRef = useRef(true);
  const generationRef = useRef(0);
  const failedTargetRef = useRef(null);
  const queryRef = useRef(null);
  const commitRef = useRef(null);
  const queuedRefreshRef = useRef(false);
  const { updateMouseHoverSetting } = useMouseHoverSetting();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const callTransport = useCallback(
    async (action, args) => {
      let timer;
      const timeout = new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), TRANSPORT_TIMEOUT_MS);
      });
      try {
        const task = Promise.resolve(
          processActions
            ? processActions({ action, args })
            : sendTabMsg(action, args, { frameId: 0 })
        );
        const raw = await Promise.race([task, timeout]);
        return isValidTouchReply(action, args, raw)
          ? { ok: true, value: raw }
          : { ok: false, value: null };
      } catch {
        return { ok: false, value: null };
      } finally {
        clearTimeout(timer);
      }
    },
    [processActions]
  );

  const adopt = useCallback((candidate) => {
    if (!candidate || !mountedRef.current) return;
    setState(candidate);
  }, []);

  const runQuery = useCallback(
    (generation) => {
      if (
        !enabled ||
        !mountedRef.current ||
        generation !== generationRef.current
      )
        return Promise.resolve(null);
      if (commitRef.current || queryRef.current) {
        queuedRefreshRef.current = true;
        return Promise.resolve(null);
      }
      const entry = (queryRef.current = { generation, cancelled: false });
      entry.promise = callTransport(MSG_TOUCH_TRANSLATE_STATE)
        .then((response) => {
          if (
            entry.cancelled ||
            generation !== generationRef.current ||
            !response.ok
          )
            return null;
          const value = response.value.touchTranslate;
          adopt(toState(value));
          const target = failedTargetRef.current;
          if (
            target &&
            target.mode === value.mode &&
            (target.direction ?? null) ===
              normalizeDirection(value.mode, value.direction)
          ) {
            failedTargetRef.current = null;
            setFailed(false);
          }
          return value;
        })
        .finally(() => {
          if (queryRef.current === entry) queryRef.current = null;
          if (entry.cancelled || generation !== generationRef.current) return;
          if (queuedRefreshRef.current && !commitRef.current) {
            queuedRefreshRef.current = false;
            runQuery(generation);
          }
        });
      return entry.promise;
    },
    [adopt, callTransport, enabled]
  );

  const refresh = useCallback(
    () => runQuery(generationRef.current),
    [runQuery]
  );

  useEffect(() => {
    generationRef.current += 1;
    const generation = generationRef.current;
    if (queryRef.current) queryRef.current.cancelled = true;
    if (commitRef.current) commitRef.current.cancelled = true;
    queryRef.current = null;
    commitRef.current = null;
    queuedRefreshRef.current = false;
    setPending(false);
    if (!enabled) return undefined;
    runQuery(generation);
    const onHint = (event) => {
      if (event.detail?.action === MSG_TOUCH_TRANSLATE_STATE)
        runQuery(generation);
    };
    document.addEventListener(EVENT_KISS_INNER, onHint);
    return () => document.removeEventListener(EVENT_KISS_INNER, onHint);
  }, [enabled, runQuery]);

  const change = useCallback(
    async (mode, direction) => {
      if (!enabled || !mountedRef.current) return;
      const generation = generationRef.current;
      if (commitRef.current) return;
      const inFlightQuery = queryRef.current;
      if (inFlightQuery) inFlightQuery.cancelled = true;
      queryRef.current = null;
      const commit = { generation, cancelled: false };
      commitRef.current = commit;
      setPending(true);
      setSaveFailed(false);
      const confirmed = await callTransport(MSG_TOUCH_TRANSLATE_MODE_SET, {
        mode,
        ...(direction ? { direction } : {}),
      });
      const current =
        !commit.cancelled &&
        mountedRef.current &&
        generation === generationRef.current;
      const value =
        confirmed.ok && confirmed.value?.touchTranslate
          ? confirmed.value.touchTranslate
          : null;
      let shouldPersist = false;
      if (current) {
        if (value) {
          adopt(toState(value));
          shouldPersist =
            value.mode === mode &&
            normalizeDirection(value.mode, value.direction) ===
              normalizeDirection(mode, direction);
        }
        if (!value || !shouldPersist) {
          failedTargetRef.current = {
            mode,
            direction: normalizeDirection(mode, direction),
          };
          setFailed(true);
        } else {
          failedTargetRef.current = null;
          setFailed(false);
        }
      }
      if (commitRef.current === commit) commitRef.current = null;
      if (current && shouldPersist) {
        let timer;
        try {
          await Promise.race([
            updateMouseHoverSetting({
              touchMode: mode,
              ...(direction ? { touchDirection: direction } : {}),
            }),
            new Promise((_, timeout) => {
              timer = setTimeout(timeout, TRANSPORT_TIMEOUT_MS);
            }),
          ]).finally(() => clearTimeout(timer));
        } catch {
          if (mountedRef.current && generation === generationRef.current)
            setSaveFailed(true);
        }
      }
      if (mountedRef.current && generation === generationRef.current) {
        setPending(false);
        if (queuedRefreshRef.current) {
          queuedRefreshRef.current = false;
          runQuery(generation);
        }
      }
    },
    [adopt, callTransport, enabled, runQuery, updateMouseHoverSetting]
  );

  return useMemo(
    () => ({ state, failed, saveFailed, pending, change, refresh }),
    [state, failed, saveFailed, pending, change, refresh]
  );
}
