import unittest, delegate as d


class T(unittest.TestCase):
    def test_own_backend(self):
        self.assertEqual(d.own_backend({"TERMINUS_AGENTBOOK": "claude/c9"}), ("claude", "c9"))
        self.assertEqual(d.own_backend({"CODEX_THREAD_ID": "t1"}), ("codex", ""))
        self.assertEqual(d.own_backend({}), ("", ""))

    def test_pick_codex_model(self):
        s = ["gpt-reserve", "gpt-6-luna", "gpt-5.6-terra", "gpt-5.6-luna"]
        self.assertEqual(d.pick_codex_model(s, "cheapest"), "gpt-6-luna")
        self.assertEqual(d.pick_codex_model(s, "terra"), "gpt-5.6-terra")
        self.assertEqual(d.pick_codex_model(s, "gpt-5.6-luna"), "gpt-5.6-luna")
        self.assertIsNone(d.pick_codex_model(s, "opus"))
        self.assertIsNone(d.pick_codex_model(["gpt-reserve"], "cheapest"))

    def test_parse_handoff(self):
        out = 'x\n```json\n{"summary":"first"}\n```\n```handoff\n{"summary":"Fixed.","changedFiles":["a.ts"],"checks":["t: pass"],"unresolved":[],"needsReview":false}\n```'
        self.assertEqual(d.parse_handoff(out), {"summary": "Fixed.", "changedFiles": ["a.ts"], "checks": ["t: pass"], "unresolved": [], "needsReview": False})
        bad = d.parse_handoff("did stuff\n```handoff\n{broken\n```")
        self.assertTrue(bad["needsReview"])
        self.assertIn("did stuff", bad["summary"])
        self.assertEqual(d.parse_handoff("")["summary"], "The worker returned no output.")

    def test_needs_review(self):
        h = {"summary": "s", "changedFiles": [], "checks": [], "unresolved": [], "needsReview": False}
        self.assertFalse(d.needs_review("auto", h, True))
        self.assertTrue(d.needs_review("auto", dict(h, needsReview=True), True))
        self.assertTrue(d.needs_review("auto", dict(h, unresolved=["x"]), True))
        self.assertTrue(d.needs_review("auto", h, False))
        self.assertTrue(d.needs_review("always", h, True))
        self.assertFalse(d.needs_review("never", dict(h, needsReview=True), False))

    def test_argv_and_prompt(self):
        spec = {"task": "t", "files": ["a"], "context": "c", "cwd": "/tmp", "backend": "codex", "model": "gpt-6-luna"}
        p = d.prompt_for(spec)
        self.assertIn("```handoff", p); self.assertIn("Relevant files", p); self.assertIn("Brief from the main agent", p)
        a = d.argv_for(spec, "/tmp/o")
        self.assertEqual(a[:4], ["codex", "exec", "--json", "--skip-git-repo-check"]); self.assertIn("--ephemeral", a)
        self.assertEqual(a[-3:], ["-m", "gpt-6-luna", "-"])
        a = d.argv_for(dict(spec, backend="claude", model="haiku"), "/tmp/o")
        self.assertIn("--no-session-persistence", a); self.assertEqual(a[-2:], ["--model", "haiku"])
        self.assertIsNone(d.argv_for(dict(spec, backend="agy"), "/tmp/o"))

    def test_usage(self):
        codex = '{"type":"turn.started"}\n{"type":"turn.completed","usage":{"input_tokens":1000,"cached_input_tokens":800,"output_tokens":50}}'
        self.assertEqual(d.usage_from("codex", codex), "1,050 tokens (800 cached input)")
        cl = '{"result":"ok","total_cost_usd":0.0123,"usage":{"input_tokens":10,"output_tokens":5,"cache_read_input_tokens":100}}'
        self.assertEqual(d.usage_from("claude", cl), "115 tokens, $0.012 API-equivalent")
        self.assertEqual(d.final_text("claude", cl, ""), "ok")
        self.assertEqual(d.usage_from("codex", "garbage"), "")

    def test_ping_markdown(self):
        spec = {"label_model": "gpt-6-luna", "backend": "codex", "label": "fix x"}
        h = {"summary": "Done.", "changedFiles": ["a.ts"], "checks": [], "unresolved": ["edge"], "needsReview": True}
        md = d.ping_markdown(spec, h, True, "", True, "900 tokens", "/x/worker.log")
        self.assertTrue(md.startswith("Done.\n\n### Changed files\n- a.ts\n\n### Unresolved\n- edge\n\n### For the main agent\nReview needed"))
        self.assertIn("Worker: gpt-6-luna (codex) · task: fix x · 900 tokens · log: /x/worker.log", md)
        self.assertTrue(d.ping_markdown(spec, h, False, "timeout", True, "", "l").startswith("The worker failed: timeout."))

    def test_event_parsers_and_trim(self):
        self.assertEqual(d.claude_event_steps('{"type":"assistant","message":{"content":[{"type":"text","text":"thinking"},{"type":"tool_use","name":"Read","input":{"path":"a"}}]}}'),
                         [{"kind":"text","text":"thinking"},{"kind":"tool","title":"Read","body":"{\"path\": \"a\"}","ok":True}])
        self.assertEqual(d.codex_event_steps('{"type":"item.completed","item":{"type":"command_execution","command":"ls","aggregated_output":"a\\nb","status":"completed"}}'),
                         [{"kind":"tool","title":"ls","body":"a\nb","ok":True}])
        self.assertEqual(d.codex_event_steps('{"type":"item.completed","item":{"type":"agent_message","text":"hello"}}'), [{"kind":"text","text":"hello"}])
        t = {"id":"dlg-20260101-010101-0001","steps":[{"kind":"text","text":"x"*50000}]}
        self.assertLessEqual(len(__import__("json").dumps(d.trim_transcript(t), separators=(",", ":")).encode()), 40000)


if __name__ == "__main__":
    unittest.main()


class Perms(unittest.TestCase):
    def test_claude_workers_get_main_permissions(self):
        import os
        spec = {"task": "t", "files": [], "context": "", "cwd": "/tmp", "backend": "claude", "model": "haiku"}
        old = os.environ.pop("TERMINUS_CLAUDE_YOLO", None)
        try:
            self.assertIn("--dangerously-skip-permissions", d.argv_for(spec, "/tmp/o"))
            os.environ["TERMINUS_CLAUDE_YOLO"] = "0"
            a = d.argv_for(spec, "/tmp/o")
            self.assertNotIn("--dangerously-skip-permissions", a)
            self.assertIn("acceptEdits", a)
        finally:
            os.environ.pop("TERMINUS_CLAUDE_YOLO", None)
            if old is not None:
                os.environ["TERMINUS_CLAUDE_YOLO"] = old
