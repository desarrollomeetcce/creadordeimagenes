import { createHash } from "node:crypto";
import { demand } from "../errors";

export const audienceResultPageSize = 50;
export const maxTargetingCursorLength = 6000;
const prefix = "studio-options:";
const interestPrefix = "studio-interest:";
export type TargetingCursor = {
  source: "default" | "interests";
  after?: string;
  offset: number;
  digest?: string;
};
export function targetingSearchScope(
  account: string,
  kind: string,
  input: { query?: string; country?: string; browse?: string },
) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        account,
        kind,
        input.query?.trim() || "",
        input.country || "",
        input.browse || "",
      ]),
    )
    .digest("hex");
}
export function readTargetingCursor(
  after: string | undefined,
  scope: string,
): TargetingCursor {
  demand(
    !after || after.length <= maxTargetingCursorLength,
    "Cursor no válido.",
  );
  if (after?.startsWith(prefix)) {
    let value: any;
    try {
      const encoded = after.slice(prefix.length);
      if (!/^[A-Za-z0-9_-]+$/.test(encoded)) throw Error();
      value = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    } catch {
      /* validate below without exposing the supplied cursor */
    }
    demand(
      value?.v === 1 &&
        value.scope === scope &&
        ["default", "interests"].includes(value.source) &&
        typeof value.after === "string" &&
        value.after.length <= 4000 &&
        Number.isSafeInteger(value.offset) &&
        value.offset >= audienceResultPageSize &&
        value.offset <= 10000 &&
        value.offset % audienceResultPageSize === 0 &&
        typeof value.digest === "string" &&
        /^[a-f0-9]{64}$/.test(value.digest),
      "La búsqueda cambió. Vuelve a consultar la segmentación.",
      409,
    );
    return {
      source: value.source,
      after: value.after || undefined,
      offset: value.offset,
      digest: value.digest,
    };
  }
  if (after?.startsWith(interestPrefix)) {
    const raw = after.slice(interestPrefix.length);
    demand(raw.length > 0 && raw.length <= 4000, "Cursor no válido.");
    return { source: "interests", after: raw, offset: 0 };
  }
  demand(!after || after.length <= 4000, "Cursor no válido.");
  return { source: "default", after, offset: 0 };
}
export function targetingResultPage(
  found: { data: Record<string, unknown>[]; after?: string },
  scope: string,
  cursor: TargetingCursor,
  source: TargetingCursor["source"],
) {
  const digest = createHash("sha256")
    .update(
      JSON.stringify(
        found.data.map((row) => [
          row.type ?? "",
          String(row.id ?? row.key ?? ""),
        ]),
      ),
    )
    .digest("hex");
  demand(
    !cursor.offset ||
      (cursor.digest === digest && cursor.offset < found.data.length),
    "Las opciones de Meta cambiaron. Vuelve a buscar para consultar la lista completa.",
    409,
  );
  const end = cursor.offset + audienceResultPageSize;
  demand(
    end < found.data.length || !found.after || found.after !== cursor.after,
    "Meta repitió la página de segmentación. Vuelve a buscar para continuar.",
    502,
  );
  const after =
    end < found.data.length
      ? prefix +
        Buffer.from(
          JSON.stringify({
            v: 1,
            scope,
            source,
            after: cursor.after || "",
            offset: end,
            digest,
          }),
        ).toString("base64url")
      : found.after
        ? source === "interests"
          ? interestPrefix + found.after
          : found.after
        : undefined;
  return {
    data: found.data.slice(cursor.offset, end),
    ...(after ? { after } : {}),
  };
}
