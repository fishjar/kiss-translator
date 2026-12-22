import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { fetchModelCatalog } from "../../libs/modelList";

const IDLE = {
  models: [],
  thinkingCapabilities: {},
  status: "idle",
  error: "",
};

export default function useModelCatalog({
  apiSlug,
  apiType,
  modelListUrl,
  key,
  httpTimeout,
}) {
  const [state, setState] = useState(IDLE);
  const requestRef = useRef(null);

  useLayoutEffect(() => {
    setState(IDLE);
    return () => {
      requestRef.current = null;
    };
  }, [apiSlug, apiType, modelListUrl, key]);

  const load = useCallback(async () => {
    if (!modelListUrl?.trim() || !key?.trim() || requestRef.current) return;

    // Claim the request before React renders. A new request must have its own
    // identity even if the user switches away and back to the same credentials.
    const request = {};
    requestRef.current = request;
    setState({ ...IDLE, status: "loading" });
    try {
      const { models, thinkingCapabilities } = await fetchModelCatalog({
        apiType,
        modelListUrl,
        key,
        httpTimeout,
      });
      if (requestRef.current !== request) return;
      request.thinkingCapabilities = thinkingCapabilities;
      setState({
        models,
        thinkingCapabilities,
        status: models.length ? "success" : "empty",
        error: "",
      });
    } catch (error) {
      if (requestRef.current !== request) return;
      requestRef.current = null;
      setState({
        ...IDLE,
        status: "error",
        error: error?.message || String(error),
      });
    }
  }, [apiType, modelListUrl, key, httpTimeout]);

  // Change and save handlers can run before the catalog update is rendered.
  const getThinkingMetadata = (model) =>
    requestRef.current?.thinkingCapabilities?.[model];

  const clearError = () => {
    if (state.status === "error") setState(IDLE);
  };

  return { ...state, load, getThinkingMetadata, clearError };
}
