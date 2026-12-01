"""The puzzle factory: a local, test-gated build pipeline (section doc, "Local build pipeline").

Small specs (one module each) go into a SQLite job queue. One job at a time runs in its own git
worktree outside the repo ("the fence"); a coder (builtin / opencode / aider) edits only the
spec's allow-listed files; the referee runs the spec's tests and contract tests. Pass = done,
fail = retry with the error, capped, then "flagged" for review. Nothing is pushed or merged:
every job leaves a branch `puzzle/<job-id>` for Nic (or Claude) to review.

Stdlib only. See docs/puzzle-factory.md.
"""

__all__ = ["config", "spec", "jobqueue", "gitops", "referee", "coder", "guard", "runner",
           "report", "llm_server", "cli"]
