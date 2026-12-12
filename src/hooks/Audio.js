import { useCallback, useEffect, useRef, useState } from "react";
import { logger } from "../libs/log";
import { fetchData } from "../libs/fetch";
import { createAudioSession } from "../libs/audioPlayer";

/**
 * 音频播放自定义 Hook，支持异步获取音频源、播放、暂停及播放状态同步管理。
 * 通过 Web Audio API 内存解码播放，规避严格 CSP 站点的 media-src 拦截。
 *
 * @param {string} src 音频资源 URL
 * @returns
 */
export function useAudio(src) {
  const audioDataRef = useRef(null);
  const sessionRef = useRef(null);
  const [error, setError] = useState(null); // 错误状态
  const [ready, setReady] = useState(false); // 音频是否准备好播放
  const [playing, setPlaying] = useState(false); // 当前是否在播放中
  const [loading, setLoading] = useState(false); // 音频数据是否在加载中

  // 播放音频（在用户点击时懒创建 AudioSession / AudioContext，避免挂载时触发自动播放警告）
  const onPlay = useCallback(async () => {
    if (!audioDataRef.current) return;
    if (!sessionRef.current) {
      const session = createAudioSession(audioDataRef.current, {
        onEnded: () => {
          if (sessionRef.current === session) {
            setPlaying(false);
          }
        },
        onError: (err) => {
          if (sessionRef.current === session) {
            logger.child("audio").error("Playback failed:", err);
            setError(err);
            setPlaying(false);
          }
        },
      });
      sessionRef.current = session;
    }
    const activeSession = sessionRef.current;
    setPlaying(true);
    try {
      await activeSession.play();
    } catch (err) {
      if (sessionRef.current === activeSession) {
        logger.child("audio").error("Playback failed:", err);
        setError(err);
        setPlaying(false);
      }
    }
  }, []);

  // 暂停音频
  const onPause = useCallback(() => {
    sessionRef.current?.pause();
    setPlaying(false);
  }, []);

  // 监听音频源变化，负责异步 fetch 音频数据及资源清理
  useEffect(() => {
    if (!src) return;

    let ignore = false; // 防止组件卸载或 src 改变后异步回调触发状态更新

    audioDataRef.current = null;
    sessionRef.current?.dispose();
    sessionRef.current = null;
    setReady(false);
    setError(null);
    setPlaying(false);
    setLoading(true);

    // 异步加载音频数据（使用经过代理的 fetchData，规避跨域限制）
    const loadAudio = async () => {
      try {
        const data = await fetchData(src, {}, { expect: "audio" });
        if (ignore) return;
        if (!data) {
          throw new Error("Empty audio data");
        }
        audioDataRef.current = data;
        setReady(true);
        setLoading(false);
      } catch (err) {
        if (!ignore) {
          logger.child("audio").error("Audio fetch failed:", err);
          setError(err);
          setLoading(false);
        }
      }
    };

    loadAudio();

    // 清理函数：停止播放并释放音频上下文与降级对象 URL
    return () => {
      ignore = true;
      audioDataRef.current = null;
      sessionRef.current?.dispose();
      sessionRef.current = null;
    };
  }, [src]);

  return {
    loading,
    error,
    ready,
    playing,
    onPlay,
    onPause,
  };
}
