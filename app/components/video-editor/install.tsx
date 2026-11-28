"use client";
import { useEffect, useState } from "react";
type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
};
export function EditorInstall() {
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null),
    [installed, setInstalled] = useState(false),
    [notice, setNotice] = useState("");
  useEffect(() => {
    const listener = (e: Event) => {
        e.preventDefault();
        setPrompt(e as InstallPrompt);
      },
      done = () => {
        setInstalled(true);
        setPrompt(null);
      };
    setInstalled(window.matchMedia("(display-mode: standalone)").matches);
    window.addEventListener("beforeinstallprompt", listener);
    window.addEventListener("appinstalled", done);
    if ("serviceWorker" in navigator)
      void navigator.serviceWorker
        .register("/editor-app/sw.js", { scope: "/editor-app" })
        .catch(() =>
          setNotice(
            "El navegador no habilitó la instalación. Puedes seguir editando en esta ventana.",
          ),
        );
    return () => {
      window.removeEventListener("beforeinstallprompt", listener);
      window.removeEventListener("appinstalled", done);
    };
  }, []);
  return (
    <div className="ve-install-bar">
      <div>
        <strong>
          {installed
            ? "Estudio Video · tu espacio creativo"
            : "Instala Estudio Video en Windows o Mac"}
        </strong>
        <small>
          Aplicación web ligera · usa el motor del navegador · el modelo de voz
          se descarga solo al activar IA.
        </small>
        {notice && <small role="status">{notice}</small>}
      </div>
      <div>
        {!installed && (
          <button
            type="button"
            onClick={async () => {
              if (!prompt) {
                setNotice(
                  "En Chrome o Edge abre el menú ⋮ o ⋯ → Instalar Estudio Video / Instalar esta página como aplicación. En Safari de Mac: Archivo → Añadir al Dock.",
                );
                return;
              }
              try {
                await prompt.prompt();
                const choice = await prompt.userChoice;
                setPrompt(null);
                if (choice.outcome === "dismissed")
                  setNotice(
                    "Instalación cancelada. Puedes seguir usando el editor aquí.",
                  );
              } catch {
                setNotice(
                  "Usa el menú del navegador para instalar la aplicación.",
                );
              }
            }}
          >
            ↓ Instalar en este equipo
          </button>
        )}
      </div>
      <details>
        <summary>¿Cómo funciona la app?</summary>
        <p>
          Abre en su propia ventana y conserva la misma cuenta del navegador. No
          descarga un instalador .exe ni .dmg. Necesita conexión para iniciar
          sesión y para la primera descarga del modelo IA. Tus proyectos
          guardados permanecen en este perfil del navegador. No borres los datos
          del sitio sin exportarlos antes.
        </p>
        <p>
          Para capturar puedes elegir pantalla, ventana o pestaña; las opciones
          y el audio dependen del navegador. Chrome y Edge ofrecen la mayor
          compatibilidad en Windows y Mac.
        </p>
      </details>
    </div>
  );
}
