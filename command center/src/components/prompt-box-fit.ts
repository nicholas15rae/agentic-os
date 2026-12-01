/**
 * PromptBox sizing (UI redesign Phase 1: no scroll hijacking). Pure; kept apart from the component
 * so it tests without the toast / voice imports.
 */

/** On the phone the box grows to at most this (px) before it scrolls, so the page stays reachable. */
export const PHONE_PROMPT_MAX = 140;

/** The box's grow limit: the caller's, lowered on the phone. */
export const promptMaxHeight = (requested: number, phone: boolean): number => (phone ? Math.min(requested, PHONE_PROMPT_MAX) : requested);

/** Inner scrolling: only when the text is taller than the box AND the box has focus. */
export const promptOverflow = (contentHeight: number, max: number, focused: boolean): "auto" | "hidden" => (focused && contentHeight > max ? "auto" : "hidden");
