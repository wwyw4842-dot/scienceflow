"""Repository entrypoint hygiene and INTENT.md scope checks."""
from pathlib import Path
import importlib.util
import re
import subprocess
import unittest


ROOT = Path(__file__).resolve().parents[1]


class RepoHygieneTests(unittest.TestCase):
    def test_single_root_agent_entrypoint(self) -> None:
        entries = subprocess.check_output(
            ["git", "ls-files", "-z", "--", "*AGENTS.md", "*CLAUDE.md", "*CLAUDE.local.md"],
            cwd=ROOT,
        ).decode().split("\0")
        names = {"AGENTS.md", "CLAUDE.md", "CLAUDE.local.md"}
        tracked = {p for p in entries if p and Path(p).name in names and not p.startswith("codex/")}   # codex/ 里是别人的源码
        self.assertEqual(tracked, {"AGENTS.md", "CLAUDE.md"})
        self.assertEqual((ROOT / "CLAUDE.md").read_text(encoding="utf-8").strip(), "@AGENTS.md")

    def test_agents_md_stays_concise(self) -> None:
        lines = (ROOT / "AGENTS.md").read_text(encoding="utf-8").splitlines()
        self.assertLessEqual(len(lines), 100, "AGENTS.md must remain a concise <=100-line entrypoint")

    def test_start_defaults_to_codebuddy_and_keeps_env_override(self) -> None:
        text = (ROOT / "start.py").read_text(encoding="utf-8")
        marker = 'env={"SF_AGENT": "codebuddy"'
        self.assertIn(marker, text)
        line = next(line for line in text.splitlines() if marker in line)
        self.assertLess(line.index(marker), line.index("**os.environ"))
        self.assertIn("if acp.is_dir() and (", text)

    def test_install_package_includes_setup_skill(self) -> None:
        spec = importlib.util.spec_from_file_location("sf_packaging_build", ROOT / "packaging/build.py")
        self.assertIsNotNone(spec)
        build = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(build)
        for system in ("mac", "windows"):
            files = build.list_files(system)
            self.assertIn(".claude/skills/scienceflow-setup/SKILL.md", files)
            self.assertIn("README.md", files)
            self.assertNotIn(".claude/rules/intent/ideas.md", files)

    def test_intent_cards_frontmatter_paths_exist_when_present(self) -> None:
        intent_files = [
            p for p in ROOT.rglob("*INTENT.md")
            if ".git" not in p.parts and ".venv" not in p.parts and "codex" != p.relative_to(ROOT).parts[0]
        ]
        for card in intent_files:
            text = card.read_text(encoding="utf-8")
            match = re.match(r"^---\n(.*?)\n---\n", text, re.S)
            if not match:
                continue
            frontmatter = match.group(1)
            paths_match = re.search(r"paths:\s*\[([^\]]+)\]", frontmatter)
            if not paths_match:
                continue
            raw_items = [item.strip().strip('"\'') for item in paths_match.group(1).split(",")]
            for pattern in [i for i in raw_items if i]:
                self.assertTrue(
                    any(ROOT.glob(pattern)),
                    f"{card.relative_to(ROOT)} references unmatched path pattern: {pattern}",
                )


if __name__ == "__main__":
    unittest.main()
