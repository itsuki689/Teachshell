# SPDX-License-Identifier: MPL-2.0
"""Locate optional, read-only Swift reference sources outside the tracked app."""
import os
from pathlib import Path


def core_sources():
    repository = Path(__file__).resolve().parents[2]
    reference = Path(
        os.environ.get("TEACHSHELF_REFERENCE_ROOT") or repository.parent / "Teachshelf"
    ).expanduser().resolve()
    core = reference / "Sources/TeachshelfCore"
    sources = sorted(core.rglob("*.swift"))
    if not sources or not (core / "Models.swift").is_file():
        raise SystemExit(
            f"Swift reference core not found at {core}. "
            "Set TEACHSHELF_REFERENCE_ROOT to a separate Teachshelf checkout. "
            "Normal Teachshell tests and builds do not require it."
        )
    return sources
