import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { useI18n, type StrKey } from "../i18n";
import { loadGame, saveGame } from "./storage";

type T = (key: StrKey) => string;

/** Asks for the game's program; null when the user gives up. */
export async function pickGame(t: T): Promise<string | null> {
  const exe = await open({ multiple: false, title: t("usPickTitle") });
  return typeof exe === "string" ? exe : null;
}

// "Test in UltraStar" button, shared by the queue and the review screen: the
// user's own game opens straight in this song and closes at the end.
export default function UltraStarButton({
  dir,
  className = "secondary",
  disabled,
  beforeStart,
  onError,
}: {
  dir: string;
  className?: string;
  disabled?: boolean;
  /** Returns false to give up (e.g. unsaved changes the user wants to keep unsaved). */
  beforeStart?: () => Promise<boolean>;
  onError: (msg: string | null) => void;
}) {
  const { t, lang } = useI18n();
  const [starting, setStarting] = useState(false);

  async function start() {
    onError(null);
    setStarting(true);
    try {
      if (beforeStart && !(await beforeStart())) return;
      const exe = loadGame() || (await invoke<string | null>("find_ultrastar")) || (await pickGame(t));
      if (!exe) return;
      await invoke("test_song", { exe, dir, lang });
      saveGame(exe); // only a program that did start is remembered
    } catch (e) {
      onError(typeof e === "string" ? e : t("unknownError"));
    } finally {
      setStarting(false);
    }
  }

  return (
    <button className={className} title={t("usTestHint")} disabled={disabled || starting} onClick={() => void start()}>
      {t("usTest")}
    </button>
  );
}
