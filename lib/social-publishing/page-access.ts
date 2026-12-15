/** Official Page.Tasks content/admin capabilities, including New Pages Experience.
 * Advertising, messaging and unknown tasks never confer publishing permission.
 * https://github.com/facebook/facebook-python-business-sdk/blob/main/facebook_business/adobjects/page.py
 */
const contentTasks = new Set([
  "CREATE_CONTENT",
  "MANAGE",
  "PROFILE_PLUS_CREATE_CONTENT",
  "PROFILE_PLUS_FULL_CONTROL",
  "PROFILE_PLUS_MANAGE",
]);
export function pagePublishingIssue(page: {
  tasks?: unknown;
  access_token?: unknown;
}): "CONTENT_PERMISSION" | "PAGE_CREDENTIAL" | null {
  if (
    !Array.isArray(page.tasks) ||
    !page.tasks.some((t) => typeof t === "string" && contentTasks.has(t))
  )
    return "CONTENT_PERMISSION";
  return typeof page.access_token === "string" && page.access_token.trim()
    ? null
    : "PAGE_CREDENTIAL";
}
