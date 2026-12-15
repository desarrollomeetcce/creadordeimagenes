import { boundedResponse } from "../meta-ads/provider";
/** A500-page directory includes large page credentials; preserve strict limits for other operations. */
export async function readSocialGraphResponse(
  response: Response,
  method: "GET" | "POST",
  edge: string,
) {
  const directory =
    method === "GET" && ["me/accounts", "me/assigned_pages"].includes(edge);
  return JSON.parse(
    await boundedResponse(response, directory ? 2_000_000 : 500_000),
  );
}
