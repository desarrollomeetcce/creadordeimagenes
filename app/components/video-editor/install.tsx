"use client";
import { useEffect, useRef, useState } from "react";
import { StudioIcon } from "./icons";
type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
};
type Platform = "desktop" | "android" | "ios";
const instructions: Record<Platform, string> = {
  desktop:
    "En Chrome o Edge, abre el menú ⋮ o ⋯ y elige «Instalar Pulpo Studio» o «Instalar esta página como aplicación». En Safari de Mac: Archivo → Añadir al Dock.",
  android:
    "En Chrome, abre el menú ⋮ y elige «Instalar aplicación» o «Añadir a pantalla de inicio». Confirma para colocar el icono de Pulpo Studio en tu celular.",
  ios: "Abre esta página en Safari. Pulsa Compartir (el cuadrado con la flecha hacia arriba), elige «Añadir a pantalla de inicio» y confirma «Añadir».",
};
export function EditorInstall() {
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null),
    [installed, setInstalled] = useState(false),
    [platform, setPlatform] = useState<Platform>("desktop"),
    [notice, setNotice] = useState(""),
    [installing, setInstalling] = useState(false),
    [help, setHelp] = useState(false);
  const pending = useRef(false);
  useEffect(() => {
    const mode = window.matchMedia("(display-mode: standalone)");
    const refresh = () =>
      setInstalled(
        mode.matches ||
          (navigator as Navigator & { standalone?: boolean }).standalone ===
            true,
      );
    const request = (e: Event) => {
      e.preventDefault();
      setPrompt(e as InstallPrompt);
    };
    const done = () => {
      setInstalled(true);
      setPrompt(null);
    };
    const agent = navigator.userAgent;
    setPlatform(
      /iPad|iPhone|iPod/.test(agent) ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
        ? "ios"
        : /Android/.test(agent)
          ? "android"
          : "desktop",
    );
    refresh();
    mode.addEventListener("change", refresh);
    window.addEventListener("beforeinstallprompt", request);
    window.addEventListener("appinstalled", done);
    if ("serviceWorker" in navigator)
      void navigator.serviceWorker
        .register("/editor-app/sw.js", { scope: "/editor-app" })
        .catch(() =>
          setNotice(
            "La instalación automática no está disponible en este navegador. Puedes instalarla desde el menú o seguir editando aquí.",
          ),
        );
    return () => {
      mode.removeEventListener("change", refresh);
      window.removeEventListener("beforeinstallprompt", request);
      window.removeEventListener("appinstalled", done);
    };
  }, []);
  async function install() {
    if (pending.current) return;
    if (!prompt || platform === "ios") {
      setHelp(true);
      setNotice(instructions[platform]);
      return;
    }
    pending.current = true;
    setInstalling(true);
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      setPrompt(null);
      if (choice.outcome === "dismissed")
        setNotice(
          "Puedes seguir creando aquí e instalar Pulpo Studio cuando quieras.",
        );
    } catch {
      setHelp(true);
      setNotice(instructions[platform]);
    } finally {
      pending.current = false;
      setInstalling(false);
    }
  }
  if (installed)
    return (
      <span className="sr-only">
        Pulpo Studio abierto como aplicación instalada.
      </span>
    );
  return (
    <section className="ve-install-bar" aria-label="Instalar Pulpo Studio">
      <div className="ve-install-identity">
        <img src="/editor-app/icon.svg" alt="" width="43" height="43" />
        <div>
          <strong>Pulpo Studio. Siempre contigo.</strong>
          <small>
            Tu editor para computadora y celular. Ligero, con su propio icono.
          </small>
        </div>
      </div>
      <button
        type="button"
        disabled={installing}
        onClick={() => void install()}
      >
        <StudioIcon name="download" size={18} />
        {installing ? "Abriendo instalación…" : "Instalar Pulpo Studio"}
      </button>
      {notice && (
        <p className="ve-install-notice" role="status">
          {notice}
        </p>
      )}
      <details open={help} onToggle={(e) => setHelp(e.currentTarget.open)}>
        <summary>Cómo instalar en Windows, Mac, Android o iPhone</summary>
        <div className="ve-install-platforms">
          <span>Windows · Mac</span>
          <span>Android</span>
          <span>iPhone · iPad</span>
        </div>
        <p>{instructions[platform]}</p>
        <p>
          Es una aplicación web instalable, con su propia ventana. Necesita
          internet para iniciar sesión y para descargar el modelo de voz la
          primera vez. Guarda tus proyectos antes de salir: sus archivos
          permanecen en este perfil del navegador.
        </p>
        <p>
          En algunos celulares, la app instalada utiliza un almacenamiento
          separado del navegador. Instálala primero y luego importa tus
          archivos. Los proyectos no se sincronizan entre dispositivos.
        </p>
        <p>
          En celulares puedes importar, editar y exportar medios compatibles.
          Para grabar la pantalla, utiliza el grabador del teléfono y luego
          importa el video. La selección de pantalla o ventana desde la app
          requiere un navegador de computadora compatible.
        </p>
      </details>
    </section>
  );
}
