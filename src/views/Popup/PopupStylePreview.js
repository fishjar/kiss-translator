import { ClassNames } from "@emotion/react";
import { PREVIEW_ANIMATION_STYLES } from "../../libs/previewKeyframes";

export default function PopupStylePreview({ styleSlug, previewCode, label }) {
  return (
    <ClassNames>
      {({ css }) => (
        <span
          className={
            previewCode
              ? css(previewCode, PREVIEW_ANIMATION_STYLES[styleSlug])
              : undefined
          }
        >
          {label}
        </span>
      )}
    </ClassNames>
  );
}
