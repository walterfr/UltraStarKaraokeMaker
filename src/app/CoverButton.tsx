import { useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../i18n";
import CoverDialog, { type AppliedCover } from "./CoverDialog";

// "Get cover" button and its dialog, shared by the queue, the review screen
// and the package panel.
export default function CoverButton({
  dir,
  artist,
  title,
  className = "secondary",
  disabled,
  onOpen,
  onApplied,
}: {
  dir: string;
  artist: string;
  title: string;
  className?: string;
  disabled?: boolean;
  onOpen?: () => void;
  onApplied?: (cover: AppliedCover) => void;
}) {
  const { t } = useI18n();
  const [isOpen, setIsOpen] = useState(false);

  function show() {
    onOpen?.();
    setIsOpen(true);
  }

  return (
    <>
      <button className={className} title={t("coverHint")} disabled={disabled} onClick={show}>
        {t("coverButton")}
      </button>
      {isOpen && createPortal(
        <CoverDialog dir={dir} artist={artist} title={title} onApplied={onApplied} onClose={() => setIsOpen(false)} />,
        document.body,
      )}
    </>
  );
}
