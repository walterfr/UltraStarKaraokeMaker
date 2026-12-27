import { useEffect } from "react";
import { useI18n } from "../i18n";
import LogoMark from "./LogoMark";

// Página "Sobre" (overlay): versão, links do projeto e formas de apoio.
export default function AboutDialog({
  appVersion,
  pixCopied,
  onCopyPix,
  onClose,
}: {
  appVersion: string;
  pixCopied: boolean;
  onCopyPix: () => void;
  onClose: () => void;
}) {
  const { t, lang } = useI18n();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="about-overlay" onClick={onClose}>
      <div
        className="about-box"
        role="dialog"
        aria-modal="true"
        aria-label={t("aboutTitle")}
        onClick={(e) => e.stopPropagation()}
      >
        <LogoMark size={56} />
        <h2>{t("aboutTitle")}</h2>
        {appVersion && <p className="about-version">{t("aboutVersion", { v: appVersion })}</p>}
        <p className="about-tagline">{t("aboutTagline")}</p>
        <p className="about-heart">{t("aboutMadeWith")}</p>
        <p className="about-links">
          <a href="https://github.com/walterfr/UltraStarKaraokeMaker" target="_blank" rel="noreferrer">
            GitHub
          </a>
          {" · "}
          <a href="https://www.instagram.com/prof.walterfr" target="_blank" rel="noreferrer">
            @prof.walterfr
          </a>
          {" · "}
          <a href="https://github.com/walterfr/UltraStarKaraokeMaker/issues" target="_blank" rel="noreferrer">
            {t("aboutReport")}
          </a>
        </p>
        <p className="about-support">
          {t("aboutLicense")}{" "}
          <a href="https://creativecommons.org/licenses/by-nc/4.0/" target="_blank" rel="noreferrer">
            CC-BY-NC 4.0
          </a>
        </p>
        <p className="about-support">
          {t("aboutSupport")}{" "}
          <a href="https://github.com/sponsors/walterfr" target="_blank" rel="noreferrer">
            GitHub Sponsors
          </a>
          {" · "}
          <a href="https://ko-fi.com/walterfr" target="_blank" rel="noreferrer">
            Ko-fi
          </a>
          {" · "}
          <a href="https://buymeacoffee.com/walterfr" target="_blank" rel="noreferrer">
            Buy Me a Coffee
          </a>
          {lang !== "en" && (
            <>
              {" · "}
              <button className="link-button" onClick={onCopyPix}>
                {pixCopied ? t("aboutPixCopied") : t("aboutPixCopy")}
              </button>
            </>
          )}
        </p>
        <button className="secondary" onClick={onClose}>
          {t("aboutClose")}
        </button>
      </div>
    </div>
  );
}
