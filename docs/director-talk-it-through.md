# Director: "Talk it through" brief assistant (QUEUED 12-01)

Status: **Queued.** Starts after the current work, and only once the Director first-screen bug fix
(urgent pass 12-01) is tested end to end. Gemini for now, local model later.

**Rule (AGENTS.md "Director Suite Rule"):** the Director Suite stays self-contained so it can ship inside a
standalone Scene Reader later. The brief assistant (Gemini / Local), the Director's model, storage and media
are reached only through the small adapter layer Gabagoul provides; no hard-coded Gabagoul paths and no
direct calls to Tony, the gateway or Mortadella inside the Director code.

## Nic's spec (12-01)

1. Add a "Talk it through" button on the Director's first screen. It opens a chat panel with a mic and a text box.
2. Nic describes what he wants in plain speech ("a 30-second TikTok about my new pendant, moody, close-ups").
   Gemini (API key in Settings) asks at most 2–3 short questions if something important is missing:
   platform, length, tone, shots, captions.
3. When it's clear, it shows a one-screen brief: format and aspect ratio, length, tone, shot list,
   captions yes/no, music or style notes. Nic can edit it, then tap "Send to Director".
4. The Director gets that brief as a structured plan and fills the shot list from it. The local model only
   executes the plan; it doesn't have to guess what Nic meant.
5. Keep the brief model behind one setting ("Brief assistant: Gemini / Local") so it can switch to a local
   model later without changing the screen.
6. Show a clear notice that the chat goes to Google. Send only Nic's words and the brief, never media
   files, unless he attaches one on purpose.
7. If Gemini is offline or fails, fall back to the current typed flow with a plain message.

Test: talk through a self-tape audition and a TikTok, edit the brief, send it, and check the shot list
appears and Nic can carry on to recording. Commit, update STATUS.md and the plan doc. No rebuild until
the end of the queue.
