/** Read only the small EBML header area; never inspect compressed media payloads. */
function element(bytes: Uint8Array, at: number) {
  let idLength = 1;
  while (idLength <= 4 && !(bytes[at] & (1 << (8 - idLength)))) idLength++;
  if (idLength > 4 || at + idLength >= bytes.length) return null;
  let id = 0;
  for (let i = 0; i < idLength; i++) id = id * 256 + bytes[at + i];
  const sizeAt = at + idLength;
  let sizeLength = 1;
  while (sizeLength <= 8 && !(bytes[sizeAt] & (1 << (8 - sizeLength))))
    sizeLength++;
  if (sizeLength > 8 || sizeAt + sizeLength > bytes.length) return null;
  const firstMask = (1 << (8 - sizeLength)) - 1;
  let size = bytes[sizeAt] & firstMask;
  let unknown = size === firstMask;
  for (let i = 1; i < sizeLength; i++) {
    size = size * 256 + bytes[sizeAt + i];
    unknown &&= bytes[sizeAt + i] === 255;
  }
  if (!unknown && !Number.isSafeInteger(size)) return null;
  return {
    id,
    size,
    unknown,
    sizeAt,
    sizeLength,
    content: sizeAt + sizeLength,
  };
}
export function firstWebmCluster(bytes: Uint8Array) {
  let at = 0;
  for (let i = 0; i < 64 && at < bytes.length; i++) {
    const e = element(bytes, at);
    if (!e) return null;
    if (e.id === 0x18538067) {
      at = e.content;
      break;
    }
    if (e.unknown) return null;
    at = e.content + e.size;
  }
  for (let i = 0; i < 64 && at < bytes.length; i++) {
    const e = element(bytes, at);
    if (!e) return null;
    if (e.id === 0x1f43b675) return e;
    if (e.unknown) return null;
    at = e.content + e.size;
  }
  return null;
}
/** Some duration fixers flatten an unknown-sized Cluster into a finite binary section.
 * Preserve the recorder's original unknown boundary so subsequent clusters remain siblings.
 * Header-only reads and Blob slices preserve all audio/video bytes without re-encoding.
 */
export async function preserveWebmCluster(original: Blob, fixed: Blob) {
  const before = firstWebmCluster(
    new Uint8Array(await original.slice(0, 65536).arrayBuffer()),
  );
  if (!before?.unknown) return fixed;
  const after = firstWebmCluster(
    new Uint8Array(await fixed.slice(0, 65536).arrayBuffer()),
  );
  if (!after || after.unknown) return fixed;
  const marker = new Uint8Array(after.sizeLength).fill(255);
  marker[0] = (1 << (9 - after.sizeLength)) - 1;
  return new Blob(
    [fixed.slice(0, after.sizeAt), marker, fixed.slice(after.content)],
    { type: fixed.type },
  );
}
