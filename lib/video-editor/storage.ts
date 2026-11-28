import type { EditorProject } from "./model";
function database() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("estudio-video-v1", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("projects");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(
        new Error("El navegador no permite guardar el proyecto localmente."),
      );
  });
}
export async function saveProject(userId: string, project: EditorProject) {
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("projects", "readwrite");
      tx.objectStore("projects").put(project, userId);
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(
          new Error(
            "No hay espacio disponible para guardar el proyecto. Exporta el video antes de salir.",
          ),
        );
      tx.onabort = () => reject(new Error("No se pudo guardar el proyecto."));
    });
  } finally {
    db.close();
  }
}
export async function loadProject(
  userId: string,
): Promise<EditorProject | null> {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const req = db
        .transaction("projects")
        .objectStore("projects")
        .get(userId);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () =>
        reject(new Error("No se pudo abrir el proyecto guardado."));
    });
  } finally {
    db.close();
  }
}
export async function deleteProject(userId: string) {
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("projects", "readwrite");
      tx.objectStore("projects").delete(userId);
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () =>
        reject(new Error("No se pudo eliminar la copia local."));
    });
  } finally {
    db.close();
  }
}
