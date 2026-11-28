import { EditorInstall } from "../../components/video-editor/install";
import { StudioIcon } from "../../components/video-editor/icons";
export default function InstallStudio() {
  return (
    <main className="ve-app-page ve-download-page">
      <nav className="ve-download-nav" aria-label="Pulpo Studio">
        <a href="/" className="ve-brand">
          <img src="/editor-app/icon.svg" alt="" width="44" height="44" />
          <strong>
            Pulpo <span>Studio</span>
          </strong>
        </a>
        <a className="ve-open-editor" href="/editor-app">
          Abrir el editor <StudioIcon name="right" size={16} />
        </a>
      </nav>
      <section className="ve-download-hero">
        <div>
          <span className="ve-kicker">HECHO PARA TUS IDEAS</span>
          <h1>
            Un estudio.
            <br />
            <span>Todas tus pantallas.</span>
          </h1>
          <p>
            Tus videos, tu voz, tu manera de crear. Edita en computadora o
            celular y lleva Pulpo Studio contigo.
          </p>
          <div className="ve-download-chips">
            <span>
              <StudioIcon name="check" size={14} />
              Windows y Mac
            </span>
            <span>
              <StudioIcon name="check" size={14} />
              Android y iPhone
            </span>
          </div>
        </div>
        <img
          className="ve-download-mascot"
          src="/editor-app/icon.svg"
          alt="El pulpito de Pulpo Studio"
          width="210"
          height="210"
        />
      </section>
      <EditorInstall />
      <section
        className="ve-download-features"
        aria-label="Lo que puedes hacer"
      >
        <article>
          <span>
            <StudioIcon name="scissors" size={25} />
          </span>
          <h2>Tu historia, a tu ritmo</h2>
          <p>
            Recorta, ordena y da estilo a videos e imágenes. Exporta tu montaje
            o cada clip por separado.
          </p>
        </article>
        <article>
          <span>
            <StudioIcon name="sparkle" size={25} />
          </span>
          <h2>Un impulso de IA</h2>
          <p>
            Genera subtítulos con un modelo de voz local y revisa cortes
            sugeridos por la transcripción.
          </p>
        </article>
        <article>
          <span>
            <StudioIcon name="screen" size={25} />
          </span>
          <h2>Captura justo lo que importa</h2>
          <p>
            En computadora, elige pantalla, ventana o una parte. En celular,
            importa una grabación hecha con tu teléfono.
          </p>
        </article>
      </section>
      <footer className="ve-download-footer">
        Instalación desde el navegador, con su propio icono y ventana. Los
        proyectos se guardan en este equipo; no se sincronizan entre
        dispositivos.
      </footer>
    </main>
  );
}
