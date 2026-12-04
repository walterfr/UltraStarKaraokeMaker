import { useEffect } from "react";
import { getCurrentWindow, PhysicalPosition, PhysicalSize } from "@tauri-apps/api/window";
import { WINDOW_KEY } from "./storage";

// Janela do Tauri (null no navegador do `npm run dev`).
export const appWindow = "__TAURI_INTERNALS__" in window ? getCurrentWindow() : null;

// Restaura tamanho/posição salvos na abertura e grava as mudanças (com debounce).
export function useWindowState() {
  useEffect(() => {
    (async () => {
      try {
        if (!appWindow) return;
        const w = JSON.parse(localStorage.getItem(WINDOW_KEY) ?? "null");
        if (w && w.width > 400 && w.height > 300) {
          await appWindow.setSize(new PhysicalSize(w.width, w.height));
          if (typeof w.x === "number" && typeof w.y === "number" && w.x > -50 && w.y > -50) {
            await appWindow.setPosition(new PhysicalPosition(w.x, w.y));
          }
        }
      } catch {
        /* estado de janela corrompido - ignora e usa o padrão */
      }
    })();

    if (!appWindow) return;
    let timer: ReturnType<typeof setTimeout>;
    const persistWindow = async () => {
      try {
        const size = await appWindow.outerSize();
        const pos = await appWindow.outerPosition();
        localStorage.setItem(
          WINDOW_KEY,
          JSON.stringify({ width: size.width, height: size.height, x: pos.x, y: pos.y })
        );
      } catch {
        /* janela pode estar fechando */
      }
    };
    const debounced = () => {
      clearTimeout(timer);
      timer = setTimeout(persistWindow, 400);
    };
    const unlistenResize = appWindow.onResized(debounced);
    const unlistenMove = appWindow.onMoved(debounced);
    return () => {
      clearTimeout(timer);
      unlistenResize.then((f) => f());
      unlistenMove.then((f) => f());
    };
  }, []);
}
