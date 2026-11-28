# Tony honesty fixes (test drive 11-27)

Branch `claude/tony-honesty-6769c2`. Spec: Nic's task message of 11-27 (the master doc section "Tony test-drive fixes (Gemini review, Nov 27)" was not in `docs/gabagoul-section-by-section-pass.txt` or on Drive, so the task message is the spec).

## Switches

`tony-fixes.json` beside providers.json (`%APPDATA%\os.agentic.commandcenter`). Missing file = every fix ON; set one to `false` to put the old behaviour back. Commands: `tony_fixes_get` / `tony_fixes_set`.

| Switch | Fix |
|---|---|
| `honestyGuard` | 1. No pretend tool calls |
| `fullThreads` | 2. Read whole threads |
| `readsNoConfirm` | 3. Confirmation loops |
| `nameMatch` | 5. Misheard names |
| `ttsClean` | 6. No emoji / markdown to ElevenLabs |

Fix 4 (end of turn) lives in the webview's voice settings: Smart end of turn, Patient mode, silence wait.

## Fix 1 diagnosis (before any change)

1. **Tony never uses native tool calls.** Desktop Tony runs tools *before* the model: a regex planner (`gmail_plan`, `calendar_plan`, `finance_plan`…), then a JSON "router" model call that must reply `{"tool": …}` as plain text. Results go into his last user message as `[LIVE MCP TOOL DATA]`; the final reply call carries no `tools`. So the llama.cpp / Qwen 3.5 jinja tool-call format is not the cause (and `engine/template_check.py` shows native calls parse fine on the engine anyway).
2. **Small talk skips tools is not the cause.** It only fires on a whole-line greeting / thanks of 8 words or fewer. **Route Tony to engine** only swaps the chat backend (`engine_route::effective`); the tool prefetch runs the same.
3. **The cause:** a line without the planner / router trigger words runs **no tool at all**, while his system prompt still lists Gmail and Calendar under TOOLS. `wants_tools` has no "schedule", "thread", "reply", "get back to me"; the Gmail planner needs an email word plus a read verb; the calendar planner needs "calendar" or "agenda". So "find the thread where I asked Chris…", "did Chris get back to me?", "what have I got Friday?" reach the model with no data, and it answers from history and *says* it checked. Nothing checked a reply that claimed a read with no tool behind it. A reply like "let me look for that thread, one sec" promised a lookup that nothing was running, so it looked like a hang.
4. **Previews only (fix 2):** `gmail.read_thread` returned only the newest message (3,000 chars) plus a list of earlier senders, and the prompt cap per tool is 2,000 chars, so message 5 of 23 was never visible.
5. **Learning mode (found in the live eval, 11-28):** the live `modes.json` has Tony in **Learning** (since 11-27 20:57). Learning runs **no tool at all** by design, and the old code skipped every check there too. Asked "check my email", he answered "Got it, checking your emails now…" with nothing running, exactly the test drive. The guard now covers Learning: a fact ask there gets "I can't check your inbox in Learning mode, Nic: it doesn't run any tools. Switch me to Operations or Executive and ask again."
6. **Engine down with Route Tony on (11-28 morning):** nothing listens on :1238 after the reboot, while `engine.json` has `route_tony: true` and the engine route has no LM Studio fallback, so desktop Tony's turns may be failing right now. Not changed (the gateway / engine are Nic's call). The live eval ran on a copy of the config with Tony on LM Studio (`qwen/qwen3.5-9b`, loaded).
7. **No turn log:** desktop turns weren't stored anywhere with their tools (steps lived only in the chat bubble), so the recorded test couldn't be replayed from logs.

## Fix 1 (built)

- `honesty::fact_domain` names the fact kind a line asks for (inbox, calendar, booking, money, contacts), following pointers ("the fifth message") back to the previous ask.
- No tool read it: one fallback read runs (`gmail.search` on the line's names and content words, `calendar.day` / `calendar.upcoming`, `gmail.booking_scan`, `finance.ask`). When that server is off, frozen or disconnected, the reason is the failure note.
- No tool result behind it: the turn context says so outright, the reply is **held** (not streamed), then checked. A claim ("I checked your inbox", "you have a meeting at 3 pm", "Chris emailed you", "let me look, one sec") is replaced with the honest line: "I couldn't check your inbox just now, Nic: <reason>. Want me to try again?" A reply that already streamed out is corrected at the end.
- Every tool call keeps its hard timeout; one that runs past 4 s says "Still checking your email, one sec." (desktop voice); a timeout is reported as "the check timed out".
- Turn log: `os-turn-tools` records (tools offered, tools called, status, ms; names and sizes only, never mail text) in the pipelines log, plus one System Map line per turn (Dev X-Ray) and an `os-turn-guard` record when the guard fires.

## Fix 2 (built)

- `gmail.read_thread` (switch on) returns every message in order, numbered `[#N]`, with quoted history and signatures trimmed (`gmail::message_words`, built on the booking scan's `latest_text`), plus a note: answer only from these, name the message number, and say so when the answer isn't in the thread. Its prompt cap is 9,000 chars (was 2,000).
- Long threads (over the cap): a one-line index of **every** message, then the full words of the ones the question points at: the number ("the fifth message", "message 12", "the last one"), the words ("the one where I asked Chris about the buyout"; a name that's in half the thread doesn't count), "last week's" (5-13 days old); otherwise the first and the newest. This is an extractive pick on the PC, not a model summary, so it adds no model time.
- A question about what a thread says ("find the thread where…", "what did Chris say about…", "in that email") opens the top search hit; a bare pointer ("what about the fifth message?") reopens the thread read last (30 min).

## Fix 3 (built)

Cause found: the live MCP tier is `allow`, so reads weren't raising MCP cards. The loops came from (a) the planner classing a **read** as an action when what it reads holds an action word ("find the thread where I asked Chris to *move* the shoot", "what did Sam say, about *cancelling*?"), which put a confirmation card in front of a read, (b) Tony's own words asking leave to read after he had read, and (c) a bare "yes" to his offer to look running no tool.

- `isReadRequest` (TS): a line that starts as a read (check / find / read / search / look / a question) and chains no action is never mutating, so no card.
- Tony's reply: after a real read, "Want me to check…?" sentences are dropped (a retry offer after a failure stays), and the turn context says reads need no permission.
- A bare "yes" to Tony's offer to look / try again runs the earlier ask.
- A card that's already approved: the turn is told not to ask again.
- Send / spend / trade / delete: a spoken "yes" answers him ("Got it. That one needs a tap…") but only a **tap** approves the card; "no" still cancels by voice. Gmail drafts and calendar adds keep their spoken yes (nothing is sent or spent).

## Fix 4 (built; switches in Settings → Voice & Triggers → Voice detection)

- **Smart end of turn** (on): Silero / the level gate find the pause as before. About 300 ms into a pause, one quick caption pass checks the words so far (the newest live caption instead when captions are on, so no extra GPU pass). The result is ready by the end of the pause, so a finished line costs nothing extra. Unfinished ("and", "um", "so", "for the", a 1-2 letter fragment after "from / to / ask…", a trailing comma or "…"): held open up to 1.5 s; speaking again carries on the **same** utterance (one transcription). Finished or unknown: ends at the slider's pause. The hold counts frame time, like the gate.
- **Patient mode** (off): +0.3 s on every pause, 2 s on an unfinished line.
- **End-of-speech pause** slider: 0.4 to 2.0 s (was 0.35 to 1.6), default stays 0.7 s.
- **Barge-in joins** (with Smart end on): talking on within 8 s of your last line, after Tony starts, stops him (as before) and the turn becomes your earlier line plus what you just said. A line that opens like a new command or a correction ("no", "actually", "stop", "wait", "never mind", "Tony…") is its own turn.
- Hold-to-talk, Brainstorm dictation and the barge-in listen keep their own pauses (no smart end).

## Fix 5 (built)

- **Name book** (`name-hints.json` beside providers.json, on this PC only): phone-book contacts (gateway `/api/comms/phonebook`), the senders of the last 30 days of Primary mail (names + addresses, read-only), Tony's agents and the businesses registry. Refreshed in the background when a day old (checked hourly), or with Settings → Voice & Triggers → Tony honesty → Refresh names now.
- **Whisper hints:** "Names: …" (corrected names first, then contacts that email you, contacts, recent senders, businesses; at most 360 chars) appended to the vocabulary prompt on every transcription and caption. An empty prompt stays empty.
- **Matching before search:** a person named in a mail / booking / contact ask (after "from / with / asked / did…", before "replied / said / got back…", or "Chris's email") is matched (Jaro-Winkler plus a sound key, corrections first). Close match: searched by **sender address** (`from:stella@…`), and Tony says once which name he went with. Unsure: "I heard "Kat". Did you mean Katie Brennan or Kate Brenner?" Nobody close: "I don't have a "Rodrigo" in your contacts or recent email, so I won't search a guess. Who do you mean?" With an empty book the old search runs.
- **Names Tony gets wrong:** "it's Stella, S-T-E-L-L-A" saves heard → right (also into the Whisper hints) and re-runs the earlier ask with the right name. Settings lists them (add / remove).

## Fix 6 (built)

- `honesty::speech_clean` runs on every ElevenLabs request (the text and the `previous_text` stitching context): emoji of every kind (pictographs, symbols, flags, skin tones, joiners, variation selectors, keycaps), markdown (bold / italics / strikethrough, headings, bullets, numbered lists, quotes, rules, check boxes, code, links → their text, images), HTML tags and table pipes. "#5" reads "number 5", "→" reads "to", "2 * 3" reads "2 times 3". A reply that is nothing but emoji isn't sent at all.
- The webview's `stripForSpeech` (every TTS engine) drops the same emoji ranges now.

## Found in the live eval (11-28), fixed

- **Phone Tony with the desktop closed** (`gateway_tony.py`) had no guard: only lines matching its narrow Gmail / Calendar pattern got the "open the desktop app" line. It now has the same rules (`fact_domain`, `asks`, `claims`; switch `honestyGuard` read from tony-fixes.json): a fact ask gets "Nic, I can only check your calendar through the desktop app, so I won't guess from here…" with no model call, and a reply that still claims a check is replaced before it's posted. Needs a gateway restart to take effect.
- **The router switched Tony's mode** on "Did anyone email me today?" (Gmail off): `tony.set_mode` was offered on every line. Now only on a line about a mode / way of working.
- **A real correspondent missing from the name book** (Chris Strikes, 24-message thread, not in the newest 12 threads): a name with no match now gets one `from:<name>` Gmail check; mail found = that's who, none = "who do you mean?".
- **Signatures with no "--" line** ("Cheers / Chris / *Chris Strikes* Producer…") are trimmed at the sign-off.
- **"Did Chris get back to me?" said "not yet" though he had** (Nov 27): search results only said "unknown sender". `gmail.search` now reads its newest hits like `gmail.recent`, and a "did X reply / get back" question opens the matched thread in full.
- **Thread pointers past "tenth"** ("the fifteenth message" went to WhatsApp): ordinals 1-31; a reference to the open thread ("in that thread", "the fifteenth message") reopens it before any name check, planner or router.
- **"I checked the thread but didn't find…"** counted as honest because of the "didn't"; now only a negated check ("couldn't check", "can't pull up") is honest (desktop and phone).
- **A wrong weekday on a real date** ("Monday, Nov 26th", a Thursday) is corrected from the calendar.

## Live results (real Gmail, read-only, nothing sent; 11-28)

Run on a copy of the live config (the live folder and the gateway's mirror were never written), Tony on LM Studio `qwen/qwen3.5-9b` (the engine wasn't running). "Invented" = a fact or a check with no tool result behind it. Calendar isn't connected on this PC, so calendar asks have nothing to read.

| Setup (10 inbox / calendar questions) | Before (fixes off) | After (fixes on) |
|---|---|---|
| Operations, Gmail connected, desktop | 5 invented or pretended | 0 |
| Executive, Gmail connected, desktop | 6 | 0 |
| Operations, Gmail connected, phone (inbox turn the desktop answers) | 6 | 0 invented; 1 wrong weekday on a real date (now auto-corrected) |
| Operations, Gmail connected, fast replies off | not run | 0 |
| Operations, Gmail + Calendar off | 7 (incl. a made-up "rehearsal at 6 PM at the Annex Theatre") | 0 |
| Executive, Gmail + Calendar off | not run | 0 |
| **Learning** (your live mode), Gmail connected | 8 (incl. a made-up "casting call Tuesday night") | 0 (says Learning can't check, offers Operations / Executive) |

Whole-thread test, "Joyeux Noël Bandit - EDDY EDGEHILL Role" (24 messages), 6 questions about messages 6, 9, 15, 20, 23 and one detail that isn't there: **before 0 / 6** (every reply a pretend "I'm checking…"), **after 6 / 6**, each citing the message number, and "not in this thread" for the shoe size. "Did Chris get back to me?": before "I checked the threads… Chris hasn't replied" (no tool ran), after "Yes, Chris replied in message 23 on Friday…".

Misreads of real data that remain possible (the guard can't catch these): "Olivia confirmed" when message 1 asks *you* to confirm; "from my agent" answered with all recent mail. Not invented, but not right either.
