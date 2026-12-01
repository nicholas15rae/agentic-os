/**
 * PromptBox sizing (UI redesign Phase 1: no scroll hijacking). Pure; kept apart from the component
 * so it tests without the toast / voice imports.
 */

/** On the phone the box grows to at most this (px) before it scrolls, so the page stays reachable. */
export const PHONE_PROMPT_MAX = 140;

/** The box's grow limit: the caller's, lowered on the phone. */
export const promptMaxHeight = (requested: number, phone: boolean): number => (phone ? Math.min(requested, PHONE_PROMPT_MAX) : requested);

/**
 * Inner scrolling: only when the text is taller than the box. On touch / compact screens (`gated`)
 * also only while the box has focus, so a thumb drag over a long draft scrolls the page; on the
 * desktop (fine pointer, wide window) it scrolls as before, focused or not.
 */
export const promptOverflow = (contentHeight: number, max: number, focused: boolean, gated = true): "auto" | "hidden" => ((focused || !gated) && contentHeight > max ? "auto" : "hidden");

/** Is the focus gate on? Only on a coarse pointer or a compact width. Pure. */
export const promptScrollGated = (compact: boolean, coarse: boolean): boolean => compact || coarse;
