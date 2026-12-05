/** What a form server action hands back to <ActionForm>: a message and, optionally, where to go next. */
export type ActionResult = { ok?: string; error?: string; to?: string };
