"use client";
import { useState } from "react";

export function PublicationFacebookHandoff({
  pages,
  posts,
}: {
  pages: { id: string; name: string }[];
  posts: {
    id: string;
    caption: string;
    resources: { id: string; name: string }[];
  }[];
}) {
  const [message, setMessage] = useState("");
  return (
    <details className="social-facebook-handoff">
      <summary>Preparar para terminar en Facebook</summary>
      <p>
        El botón nativo de WhatsApp aún no está confirmado al publicar desde
        Pulpo. Puedes preparar tus recursos y completar la publicación en el
        editor oficial de Facebook.
      </p>
      <ol>
        <li>Descarga las imágenes y copia el mensaje de cada publicación.</li>
        <li>
          Abre la página y cambia a su perfil. Pulsa «Crear publicación» y añade
          las imágenes y el texto.
        </li>
        <li>
          Si Facebook ofrece «Recibir mensajes de WhatsApp», selecciónalo.
          Revisa la vista previa antes de publicar allí.
        </li>
      </ol>
      <p>
        Estos controles no publican ni programan. Si un recurso ya fue
        publicado, abre ese post para revisar sus opciones de edición y evita
        crear un duplicado. Pulpo no confirmará automáticamente lo publicado
        desde Facebook.
      </p>
      <div className="social-row">
        {pages
          .filter((p) => /^\d{1,40}$/.test(p.id))
          .map((p) => (
            <a
              key={p.id}
              href={`https://www.facebook.com/${p.id}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              Abrir {p.name} en Facebook ↗
            </a>
          ))}
      </div>
      {!pages.length && (
        <small>Selecciona la página en el paso 1 para abrir su perfil.</small>
      )}
      {posts.map((post, i) => (
        <article key={post.id} className="social-handoff-post">
          <strong>
            Publicación {i + 1} · {post.resources.length} recursos
          </strong>
          <textarea
            aria-label={`Texto preparado de publicación ${i + 1}`}
            readOnly
            value={post.caption}
            rows={3}
          />
          <button
            type="button"
            disabled={!post.caption}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(post.caption);
                setMessage(`Texto de publicación ${i + 1} copiado.`);
              } catch {
                setMessage(
                  "No se pudo copiar. Selecciona el texto preparado y cópialo manualmente.",
                );
              }
            }}
          >
            Copiar texto de publicación {i + 1}
          </button>
          <div className="social-row">
            {post.resources.map((r) => (
              <a
                key={r.id}
                href={`/api/variations/${encodeURIComponent(r.id)}?download=true`}
                download
              >
                Descargar {r.name}
              </a>
            ))}
          </div>
        </article>
      ))}
      {!posts.length && (
        <small>Incluye al menos un recurso para preparar su publicación.</small>
      )}
      {message && <p role="status">{message}</p>}
    </details>
  );
}
