import IconButton from "@mui/material/IconButton";
import { FavoriteBorderIcon, FavoriteIcon } from "../../components/icons";
import { useCallback, useEffect, useRef, useState } from "react";
import { useFavWords } from "../../hooks/FavWords";
import { logger } from "../../libs/log";
import { useSetting } from "../../hooks/Setting";
import { EVENT_FAVORITE_WORD_CHANGE } from "../../config";

function hasFavoriteSource(source) {
  return Boolean(
    (typeof source?.sentence === "string" && source.sentence.trim()) ||
      (typeof source?.url === "string" && source.url.trim())
  );
}

function dispatchFavoriteWordChange(word, isFavorite) {
  document.dispatchEvent(
    new CustomEvent(EVENT_FAVORITE_WORD_CHANGE, {
      detail: { word, isFavorite },
    })
  );
}

function AutoFavWordEffect({ word, source = null }) {
  const { favWords, mergeWords, isLoading } = useFavWords();
  const pending = useRef(false);
  const autoAttempt = useRef(null);
  const hasSource = hasFavoriteSource(source);

  useEffect(() => {
    if (
      !isLoading &&
      !pending.current &&
      word &&
      !favWords[word] &&
      autoAttempt.current !== word
    ) {
      // 自动收藏采用增量写入且同一词仅尝试一次，避免取消收藏后被立即重新收藏或失败后死循环重试。
      autoAttempt.current = word;
      pending.current = true;
      (async () => {
        try {
          const receipt = await (hasSource
            ? mergeWords([word], { source })
            : mergeWords([word]));
          dispatchFavoriteWordChange(word, Boolean(receipt.value[word]));
        } catch (err) {
          logger.child("fav-btn").info("set fav", err);
        } finally {
          pending.current = false;
        }
      })();
    }
  }, [favWords, hasSource, isLoading, mergeWords, source, word]);

  return null;
}

/**
 * 独立的无渲染自动收藏组件。
 * 仅在划词翻译框启用 autoFavWord 时挂载内部存储订阅，避免在未开启或非划词场景产生额外开销。
 */
export function AutoFavWord({ word, source = null }) {
  const { context, setting } = useSetting();
  const shouldAutoCollect = Boolean(
    context === "tranbox" && setting?.tranboxSetting?.autoFavWord && word
  );

  if (!shouldAutoCollect) {
    return null;
  }

  return <AutoFavWordEffect word={word} source={source} />;
}

/**
 * Favorite word button with a heart icon.
 *
 * @param {Object} props
 * @param {string} props.word - Word to add to or remove from favorites.
 * @param {string} props.title - Hover tooltip text.
 * @param {{sentence?: string, url?: string}|null} props.source - Optional webpage source metadata.
 * @param {boolean} [props.autoCollect=true] - Whether this button triggers automatic collection on mount.
 */
export default function FavBtn({
  word,
  title,
  source = null,
  autoCollect = true,
}) {
  // Read favorite words and the toggle action from useFavWords.
  const { favWords, toggleFav, mergeWords, isLoading } = useFavWords();
  const { context, setting } = useSetting();
  const [loading, setLoading] = useState(false);
  const pending = useRef(false);
  const autoAttempt = useRef(null);
  const isFavorite = Boolean(favWords[word]);
  const shouldAutoCollect =
    autoCollect &&
    context === "tranbox" &&
    setting?.tranboxSetting?.autoFavWord;
  const hasSource = hasFavoriteSource(source);

  // Toggle the favorite state on click.
  const saveFavorite = useCallback(
    async (collectOnly = false) => {
      if (isLoading || pending.current) return;
      pending.current = true;
      try {
        setLoading(true);
        const receipt = await (collectOnly
          ? hasSource
            ? mergeWords([word], { source })
            : mergeWords([word])
          : hasSource
            ? toggleFav(word, null, "", "", [], source)
            : toggleFav(word));
        dispatchFavoriteWordChange(word, Boolean(receipt.value[word]));
      } catch (err) {
        logger.child("fav-btn").info("set fav", err);
      } finally {
        pending.current = false;
        setLoading(false);
      }
    },
    [hasSource, mergeWords, source, toggleFav, word, isLoading]
  );

  useEffect(() => {
    if (!shouldAutoCollect) autoAttempt.current = null;
    if (
      !isLoading &&
      !loading &&
      !pending.current &&
      shouldAutoCollect &&
      word &&
      !favWords[word] &&
      autoAttempt.current !== word
    ) {
      // Automatic collection is additive and a failed attempt requires an explicit retry.
      autoAttempt.current = word;
      void saveFavorite(true);
    }
  }, [shouldAutoCollect, favWords, saveFavorite, word, isLoading, loading]);

  return (
    <IconButton
      disabled={loading || isLoading}
      size="small"
      onClick={() => saveFavorite()}
      title={title}
      aria-label={title}
      aria-pressed={isFavorite}
    >
      {/* Use a filled heart for favorite words and an outline otherwise. */}
      {isFavorite ? (
        <FavoriteIcon fontSize="inherit" />
      ) : (
        <FavoriteBorderIcon fontSize="inherit" />
      )}
    </IconButton>
  );
}
