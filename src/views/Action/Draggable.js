import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useRef,
  useCallback,
} from "react";
import { limitFloat, limitNumber } from "../../libs/utils";
import { isMobile } from "../../libs/mobile";
import { putFab } from "../../libs/storage";
import { debounce } from "../../libs/utils";
import Paper from "@mui/material/Paper";
import { getViewportSize } from "../../libs/viewport";

const FAB_EDGES = ["left", "right", "top", "bottom"];
const FAB_DRAG_THRESHOLD = 4; // CSS pixels

// Find the viewport edge nearest to the current position.
export const getNearestEdge = ({
  x: left,
  y: top,
  width,
  height,
  windowWidth,
  windowHeight,
}) => {
  const right = windowWidth - left - width;
  const bottom = windowHeight - top - height;
  const min = Math.min(left, top, right, bottom);
  switch (min) {
    case right:
      return "right";
    case left:
      return "left";
    case bottom:
      return "bottom";
    default:
      return "top";
  }
};

// Position the control on one edge while keeping the cross-axis fully visible.
export const getEdgePosition = ({
  x: left,
  y: top,
  width,
  height,
  windowWidth,
  windowHeight,
  revealed,
  edge,
}) => {
  // Normalize non-finite values before calculating viewport bounds.
  const safeCoord = (value, fallback) =>
    typeof value === "number" && Number.isFinite(value) ? value : fallback;
  width = safeCoord(width, 1);
  height = safeCoord(height, 1);
  windowWidth = safeCoord(windowWidth, 1);
  windowHeight = safeCoord(windowHeight, 1);
  left = safeCoord(left, 0);
  top = safeCoord(top, 0);
  const maxLeft = Math.max(0, windowWidth - width);
  const maxTop = Math.max(0, windowHeight - height);

  switch (edge) {
    case "right":
      left = revealed ? windowWidth - width : windowWidth - width / 2;
      top = limitFloat(top, 0, maxTop);
      break;
    case "left":
      left = revealed ? 0 : -width / 2;
      top = limitFloat(top, 0, maxTop);
      break;
    case "bottom":
      left = limitFloat(left, 0, maxLeft);
      top = revealed ? windowHeight - height : windowHeight - height / 2;
      break;
    default:
      left = limitFloat(left, 0, maxLeft);
      top = revealed ? 0 : -height / 2;
  }

  return { x: left, y: top };
};

// Optionally wrap the draggable content in a Material UI Paper surface.
function DraggableWrapper({ children, usePaper, ...props }) {
  if (usePaper) {
    return (
      <Paper {...props} elevation={4}>
        {children}
      </Paper>
    );
  }
  return <div {...props}>{children}</div>;
}

/**
 * Support pointer and touch dragging with edge snapping and hover reveal.
 */
export default function Draggable({
  windowSize: { w: windowWidth, h: windowHeight },
  width,
  height,
  left,
  top,
  edge: savedEdge,
  show = true,
  snapEdge,
  halfHide = true,
  idleOpacity = 1,
  onStart,
  onMove,
  onDeactivate,
  onPositionTransitionEnd,
  onPositionChange,
  handler, // The drag handle.
  children, // The main content.
  usePaper,
  // The transformed wrapper is the containing block for fixed descendants.
  // Let it fit the action menu while edge snapping still uses the explicit width.
  fitContent,
  expanded, // Keep the anchor revealed while a child overlay is expanded.
}) {
  const [hover, setHover] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);
  const [positionTransitionEnabled, setPositionTransitionEnabled] =
    useState(false);
  const [origin, setOrigin] = useState(null); // Starting position and client coordinates.
  const [edge, setEdge] = useState(
    FAB_EDGES.includes(savedEdge) ? savedEdge : null
  );
  const containerRef = useRef(null);
  const draggedRef = useRef(false);
  const hasPendingDragSaveRef = useRef(false);
  // Set by applyTransform on its first invocation; the transition-gating
  // probe waits for it so the initial paint never animates the transform.
  const hasAppliedPositionRef = useRef(false);
  const wasExpandedRef = useRef(false);
  const hoverFrameRef = useRef(null);
  const active = hover || focusWithin || expanded || Boolean(origin);
  const revealed = !halfHide || active;

  useEffect(() => {
    if (expanded) {
      wasExpandedRef.current = true;
      return;
    }
    // Removing menu items may skip blur and mouseleave events.
    // Read the local root so the same check works inside a shadow DOM.
    const container = containerRef.current;
    const focusedElement = container?.getRootNode().activeElement;
    setFocusWithin(
      Boolean(focusedElement && container.contains(focusedElement))
    );
    // Avoid reading hover before the initial edge position has been applied.
    if (wasExpandedRef.current) {
      wasExpandedRef.current = false;
      // Hover hit testing can lag behind a removed menu until the next paint.
      hoverFrameRef.current = requestAnimationFrame(() => {
        hoverFrameRef.current = requestAnimationFrame(() => {
          hoverFrameRef.current = null;
          setHover(Boolean(container?.matches(":hover")));
        });
      });
      return () => {
        if (hoverFrameRef.current !== null) {
          cancelAnimationFrame(hoverFrameRef.current);
          hoverFrameRef.current = null;
        }
      };
    }
  }, [expanded]);

  // Store proportional positions so they scale with viewport changes.
  // Edge snapping normalizes invalid coordinates from zero-sized viewports.
  const latestPosition = useRef({
    x: (left ?? (windowWidth - width) / 2) / Math.max(1, windowWidth),
    y: (top ?? (windowHeight - height) / 2) / Math.max(1, windowHeight),
  });
  const latestEdge = useRef(edge);
  const [position, setPosition] = useState(latestPosition.current);
  // Debounce storage updates for the latest drag position.
  const setFabPosition = useMemo(() => debounce(putFab, 500), []);

  useEffect(() => {
    if (!snapEdge) return;

    const container = containerRef.current;
    const ownerDocument = container.ownerDocument;
    const ownerWindow = ownerDocument.defaultView;
    // Switching tabs can skip mouseleave and retain the focused element.
    // Clear transient interaction state before the page becomes active again.
    const deactivate = () => {
      // Queued menu-close probes must not restore hover after reactivation.
      wasExpandedRef.current = false;
      if (hoverFrameRef.current !== null) {
        cancelAnimationFrame(hoverFrameRef.current);
        hoverFrameRef.current = null;
      }
      setHover(false);
      setFocusWithin(false);
      setOrigin(null);
      // An interrupted drag still leaves the control where the user moved it.
      if (draggedRef.current) hasPendingDragSaveRef.current = true;
      draggedRef.current = false;
      const activeElement = container.getRootNode().activeElement;
      if (container.contains(activeElement)) activeElement.blur?.();
      onDeactivate?.();
    };
    const handleVisibilityChange = () => {
      if (ownerDocument.hidden) deactivate();
    };

    ownerWindow.addEventListener("blur", deactivate);
    ownerDocument.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      ownerWindow.removeEventListener("blur", deactivate);
      ownerDocument.removeEventListener(
        "visibilitychange",
        handleVisibilityChange
      );
    };
  }, [onDeactivate, snapEdge]);

  // Apply the current position directly to the container.
  const applyTransform = useCallback((x, y) => {
    if (containerRef.current) {
      // Marked inside the same branch as the transform write: on mount the
      // container always exists, so the probe sees the flag as soon as the
      // first real position has landed.
      hasAppliedPositionRef.current = true;
      containerRef.current.style.transform = `translate(${x}px, ${y}px)`;
    }
  }, []);

  // Non-snapping panels need an initial transform too. With no saved position,
  // center using the rendered dimensions rather than the estimated panel height.
  useLayoutEffect(() => {
    if (snapEdge || origin) return;
    const rect = containerRef.current.getBoundingClientRect();
    const panelWidth = rect.width || width;
    const panelHeight = rect.height || height;
    const firstPosition = !hasAppliedPositionRef.current;
    const x = limitFloat(
      firstPosition && left === undefined
        ? (windowWidth - panelWidth) / 2
        : position.x * windowWidth,
      0,
      Math.max(0, windowWidth - panelWidth)
    );
    const y = limitFloat(
      firstPosition && top === undefined
        ? (windowHeight - panelHeight) / 2
        : position.y * windowHeight,
      0,
      Math.max(0, windowHeight - panelHeight)
    );
    applyTransform(x, y);
    const nextPosition = {
      x: x / Math.max(1, windowWidth),
      y: y / Math.max(1, windowHeight),
    };
    latestPosition.current = nextPosition;
    onPositionChange?.(nextPosition);
    if (nextPosition.x !== position.x || nextPosition.y !== position.y) {
      setPosition(nextPosition);
    }
  }, [
    applyTransform,
    height,
    left,
    onPositionChange,
    origin,
    position.x,
    position.y,
    snapEdge,
    top,
    width,
    windowHeight,
    windowWidth,
  ]);

  // Keep event handlers synchronized with the latest position.
  useEffect(() => {
    latestPosition.current = position;
  }, [position]);

  useEffect(() => {
    latestEdge.current = edge;
  }, [edge]);

  // Preserve proportional positions and the locked edge on viewport resize.
  useEffect(() => {
    const onResize = () => {
      if (!containerRef.current) return;
      const { x: px, y: py } = latestPosition.current;
      const { w: newWindowWidth, h: newWindowHeight } = getViewportSize();
      const currentPosition = {
        x: px * newWindowWidth,
        y: py * newWindowHeight,
      };

      if (snapEdge && latestEdge.current) {
        const edgePosition = getEdgePosition({
          ...currentPosition,
          width,
          height,
          windowWidth: newWindowWidth,
          windowHeight: newWindowHeight,
          revealed,
          edge: latestEdge.current,
        });
        applyTransform(edgePosition.x, edgePosition.y);
        return;
      }

      applyTransform(currentPosition.x, currentPosition.y);
    };

    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [applyTransform, height, revealed, snapEdge, width]);

  // Snap to the locked edge and persist the resulting position.
  // Runs as a layout effect (not a passive effect): on mount this is the only
  // path that writes the initial transform, so it must finish synchronously
  // before the browser paints the first frame. A passive useEffect runs after
  // the first paint, which lets the fixed top:0/left:0 container flash at the
  // viewport origin before its saved position lands (#1116, PR #1117 review).
  useLayoutEffect(() => {
    if (!snapEdge || !!origin) {
      return;
    }

    const currentPosition = {
      x: position.x * windowWidth,
      y: position.y * windowHeight,
    };

    const activeEdge =
      edge ||
      getNearestEdge({
        ...currentPosition,
        width,
        height,
        windowWidth,
        windowHeight,
      });
    if (!edge) {
      setEdge(activeEdge);
      latestEdge.current = activeEdge;
    }

    const edgePosition = getEdgePosition({
      ...currentPosition,
      width,
      height,
      windowWidth,
      windowHeight,
      revealed,
      edge: activeEdge,
    });

    applyTransform(edgePosition.x, edgePosition.y);

    // A page can start without a layout size. Nothing can be derived from it.
    if (!windowWidth || !windowHeight) return;

    // Only a drag changes the chosen position. What was merely fitted to this
    // window is neither kept nor saved, so a larger window can restore it.
    if (hasPendingDragSaveRef.current) {
      hasPendingDragSaveRef.current = false;
      setPosition({
        x: edgePosition.x / windowWidth,
        y: edgePosition.y / windowHeight,
      });
      // Keep the viewport with the coordinates, so that a window of another
      // size can restore the same relative position.
      setFabPosition({
        ...edgePosition,
        edge: activeEdge,
        viewportWidth: windowWidth,
        viewportHeight: windowHeight,
      });
    }
  }, [
    edge,
    origin,
    revealed,
    width,
    height,
    windowWidth,
    windowHeight,
    snapEdge,
    setFabPosition,
    position.x,
    position.y,
    applyTransform,
  ]);

  // Enable the transform transition only after the first positional transform
  // has been applied, so the initial paint lands on the saved position without
  // flying in from the viewport origin. The probe polls once per animation
  // frame; the frame cap keeps the reveal animation available even when
  // requestAnimationFrame is throttled. Cleanup cancels any pending frame.
  useEffect(() => {
    let frame = 0;
    let rafId;
    const enableWhenPositioned = () => {
      if (hasAppliedPositionRef.current || frame >= 10) {
        setPositionTransitionEnabled(true);
        return;
      }
      frame += 1;
      rafId = requestAnimationFrame(enableWhenPositioned);
    };
    rafId = requestAnimationFrame(enableWhenPositioned);
    return () => cancelAnimationFrame(rafId);
  }, []);

  // Begin dragging and capture the initial coordinates.
  const handlePointerDown = (e) => {
    if (
      usePaper &&
      e.target.closest?.("button, a, input, select, textarea, [role='button']")
    ) {
      return;
    }
    // Only panel controls skip dragging: the FAB handle is itself a button.
    // Capture pointer movement even after the pointer leaves the handle.
    !isMobile && e.target.setPointerCapture(e.pointerId);
    onStart && onStart();
    draggedRef.current = false;
    const rect = containerRef.current?.getBoundingClientRect();
    const currentX = rect ? rect.left : position.x * windowWidth;
    const currentY = rect ? rect.top : position.y * windowHeight;
    const { clientX, clientY } = isMobile ? e.targetTouches[0] : e;
    setOrigin({ x: currentX, y: currentY, clientX, clientY });
  };

  // Move the container by the current pointer or touch displacement.
  const handlePointerMove = (e) => {
    if (!origin) return;
    const { clientX, clientY } = isMobile ? e.targetTouches[0] : e;
    const dx = clientX - origin.clientX;
    const dy = clientY - origin.clientY;
    // Ignore click jitter only until a FAB drag starts. Returning near the
    // press point must still move the button and suppress the release click.
    if (
      snapEdge &&
      !draggedRef.current &&
      Math.hypot(dx, dy) < FAB_DRAG_THRESHOLD
    ) {
      return;
    }
    onMove && onMove();
    draggedRef.current = true;
    let x = origin.x + dx;
    let y = origin.y + dy;

    // Keep the dragged control within the reachable viewport bounds.
    const rect = containerRef.current.getBoundingClientRect();
    x = limitNumber(
      x,
      snapEdge ? -width / 2 : 0,
      snapEdge ? windowWidth - width / 2 : Math.max(0, windowWidth - rect.width)
    );
    y = limitNumber(
      y,
      0,
      snapEdge
        ? windowHeight - height / 2
        : Math.max(0, windowHeight - rect.height)
    );

    applyTransform(x, y);
    const relativePosition = {
      x: x / windowWidth,
      y: y / windowHeight,
    };
    setPosition(relativePosition);
    latestPosition.current = relativePosition;
  };

  // Finish dragging without forwarding the event to underlying elements.
  const handlePointerUp = (e) => {
    e.stopPropagation();
    if (snapEdge && draggedRef.current) {
      draggedRef.current = false;
      hasPendingDragSaveRef.current = true;
      const currentPosition = {
        x: latestPosition.current.x * windowWidth,
        y: latestPosition.current.y * windowHeight,
      };
      const nextEdge = getNearestEdge({
        ...currentPosition,
        width,
        height,
        windowWidth,
        windowHeight,
      });
      setEdge(nextEdge);
      latestEdge.current = nextEdge;
    }
    setOrigin(null);
  };

  const handleClick = (e) => {
    e.stopPropagation();
  };

  const handleMouseEnter = (e) => {
    e.stopPropagation();
    setHover(true);
  };

  const handleMouseLeave = (e) => {
    e.stopPropagation();
    setHover(false);
  };

  const handleFocusCapture = () => {
    setFocusWithin(true);
  };

  const handleBlurCapture = (e) => {
    if (!e.currentTarget.contains(e.relatedTarget)) {
      setFocusWithin(false);
    }
  };

  // Restore FAB opacity during interaction; panels still soften while dragging.
  const opacity = useMemo(() => {
    if (snapEdge) {
      return active ? 1 : idleOpacity;
    }
    return origin ? 0.8 : 1;
  }, [active, idleOpacity, origin, snapEdge]);

  const transition =
    positionTransitionEnabled && !origin
      ? "opacity 160ms ease, transform 180ms cubic-bezier(.2, 0, 0, 1)"
      : "opacity 160ms ease";

  // Cancellation must end a drag because browsers do not emit a later up event.
  const touchProps = isMobile
    ? {
        onTouchStart: handlePointerDown,
        onTouchMove: handlePointerMove,
        onTouchEnd: handlePointerUp,
        onTouchCancel: handlePointerUp,
      }
    : {
        onPointerDown: handlePointerDown,
        onPointerMove: handlePointerMove,
        onPointerUp: handlePointerUp,
        onPointerCancel: handlePointerUp,
      };

  return (
    <div
      ref={containerRef}
      style={{
        width: fitContent ? undefined : width,
        opacity,
        transition,
        position: "fixed",
        top: 0,
        left: 0,
        zIndex: 2147483647,
        display: show ? "block" : "none",
        willChange: "transform, opacity",
      }}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onFocusCapture={handleFocusCapture}
      onBlurCapture={handleBlurCapture}
      onClick={handleClick}
      onTransitionEnd={(event) => {
        if (
          event.target === event.currentTarget &&
          event.propertyName === "transform"
        ) {
          onPositionTransitionEnd?.();
        }
      }}
    >
      <DraggableWrapper usePaper={usePaper}>
        <div
          style={{
            touchAction: "none", // Prevent scrolling gestures while dragging.
          }}
          {...touchProps}
        >
          {handler}
        </div>
        <div>{children}</div>
      </DraggableWrapper>
    </div>
  );
}
