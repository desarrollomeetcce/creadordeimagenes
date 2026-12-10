export const metadata = { title: "Licencias · Pulpo Studio" };
export default function ToolLicenses() {
  return (
    <main style={{ maxWidth: 850, margin: "40px auto", padding: 24 }}>
      <h1>Licencias y motores de Pulpo Studio</h1>
      <p>
        Las herramientas procesan archivos en tu dispositivo. Los motores se
        sirven desde este sitio y se cargan al solicitar una operación.
      </p>
      <h2>Conversión de audio y video</h2>
      <p>
        FFmpeg.wasm, envoltorio @ffmpeg/ffmpeg 0.12.15 (MIT) y núcleo
        @ffmpeg/core 0.12.10, monohilo (GPL-2.0-or-later). La biblioteca y sus
        fuentes se distribuyen con sus licencias originales.
      </p>
      <ul>
        <li>
          <a href="/editor-app/licenses/FFmpeg-GPL-2.txt">Licencia GPL v2</a>
        </li>
        <li>
          <a href="https://github.com/ffmpegwasm/ffmpeg.wasm/tree/v12.15">
            Fuentes y licencia del envoltorio 0.12.15
          </a>
        </li>
        <li>
          <a href="https://github.com/ffmpegwasm/ffmpeg.wasm/tree/v12.15">
            Fuentes, scripts de compilación y bibliotecas del núcleo 0.12.10
          </a>
        </li>
        <li>
          <a href="https://github.com/FFmpeg/FFmpeg">Fuentes de FFmpeg</a>
        </li>
      </ul>
      <h2>Documentos</h2>
      <p>
        PDF.js 5.4.296 (Apache-2.0), pdf-lib 1.17.1 y @pdf-lib/fontkit 1.1.1
        (MIT), Mammoth (BSD-2-Clause) y JSZip (MIT). DejaVu Sans se usa para los
        PDF de texto.
      </p>
      <ul>
        <li>
          <a href="https://github.com/mozilla/pdf.js">PDF.js</a>
        </li>
        <li>
          <a href="https://github.com/Hopding/pdf-lib">pdf-lib</a>
        </li>
        <li>
          <a href="https://github.com/Hopding/fontkit">Fontkit</a>
        </li>
        <li>
          <a href="https://github.com/mwilliamson/mammoth.js">Mammoth</a>
        </li>
        <li>
          <a href="https://github.com/Stuk/jszip">JSZip</a>
        </li>
        <li>
          <a href="/editor-app/licenses/DejaVu-LICENSE.txt">
            Licencia de la fuente DejaVu
          </a>
        </li>
      </ul>
      <p>
        <a href="/editor-app">Volver a Pulpo Studio</a>
      </p>
    </main>
  );
}
